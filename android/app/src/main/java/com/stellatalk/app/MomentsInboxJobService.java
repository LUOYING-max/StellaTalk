package com.stellatalk.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** Best-effort delivery from the durable server outbox; no AI generation occurs on-device. */
public class MomentsInboxJobService extends JobService {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile long generation;

    @Override public boolean onStartJob(JobParameters parameters) {
        final long run;
        synchronized (MomentsInboxPlugin.LOCK) {
            run = ++generation;
            MomentsInboxPlugin.recordStatus(this, "lastPollAt", "STARTED");
        }
        worker.execute(() -> {
            boolean retry = false;
            try { poll(run); }
            catch (Exception ignored) { retry = true; }
            boolean result = retry;
            main.post(() -> { if (generation == run) jobFinished(parameters, result); });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        synchronized (MomentsInboxPlugin.LOCK) {
            generation++;
            MomentsInboxPlugin.recordStatus(this, null, "SYSTEM_STOPPED");
        }
        return true;
    }

    @Override public void onDestroy() {
        synchronized (MomentsInboxPlugin.LOCK) { generation++; }
        worker.shutdownNow();
        super.onDestroy();
    }

    private boolean current(long revision, String account, String hash, long run) {
        if (generation != run || MomentsInboxPlugin.foreground) return false;
        SharedPreferences preferences = MomentsInboxPlugin.preferences(this);
        return preferences.getBoolean("enabled", false) && revision == preferences.getLong("revision", -1)
            && account.equals(preferences.getString("userId", null))
            && hash.equals(preferences.getString("tokenHash", null));
    }

    private boolean currentToken(String hash) throws Exception {
        String token = SecureCredentialsPlugin.readValue(this, MomentsInboxPlugin.TOKEN_REF);
        return token != null && hash.equals(MomentsInboxPlugin.digest(token));
    }

    private JSONArray fetch(String api, String token, long run, Set<String> seen, long now) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(api + "/me/moments/notifications").openConnection();
        try {
            connection.setRequestMethod("GET");
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) return null;
            if (status != 200) throw new Exception("request failed");
            try (InputStream input = connection.getInputStream()) {
                return MomentsInboxResponseReader.read(input, 100, value -> {
                    validate(value);
                    // readAt is a reading receipt, never a device-delivery cursor.
                    return !seen.contains(value.optString("postId"))
                        && now - value.optLong("createdAt") < 86_400_000L;
                }, () -> generation != run);
            }
        } finally { connection.disconnect(); }
    }

    private static String string(JSONObject value, String key, int max) {
        Object field = value.opt(key);
        if (!(field instanceof String) || ((String) field).length() > max)
            throw new IllegalStateException("invalid moment field");
        return (String) field;
    }

    private static String identifier(JSONObject value, String key) {
        String field = string(value, key, 200);
        if (field.isEmpty() || field.equals(".") || field.equals("..")
            || field.matches("(?s).*[\\s\\p{Z}\\p{Cc}\\p{Cf}\\p{Cs}/\\\\%?#].*"))
            throw new IllegalStateException("invalid moment identifier");
        return field;
    }

    private static void timestamp(Object field) {
        if (!(field instanceof Number)) throw new IllegalStateException("invalid moment timestamp");
        Number number = (Number) field;
        if (number.doubleValue() < 0 || number.doubleValue() > 9_007_199_254_740_991d
            || number.doubleValue() != number.longValue())
            throw new IllegalStateException("invalid moment timestamp");
    }

    private static void validate(JSONObject value) {
        if (!identifier(value, "id").equals(identifier(value, "postId")))
            throw new IllegalStateException("invalid moment post");
        identifier(value, "personaId");
        string(value, "senderName", 200);
        string(value, "avatar", 2_800_000);
        string(value, "content", 4000);
        timestamp(value.opt("createdAt"));
        Object read = value.opt("readAt");
        if (read == null) throw new IllegalStateException("missing reading receipt");
        if (read != JSONObject.NULL) timestamp(read);
        if (!Boolean.TRUE.equals(value.opt("notificationsEnabled")))
            throw new IllegalStateException("invalid moment notification policy");
    }

    private void poll(long run) throws Exception {
        final String account, api, hash, token;
        final long revision;
        final Set<String> previous;
        synchronized (MomentsInboxPlugin.LOCK) {
            SharedPreferences preferences = MomentsInboxPlugin.preferences(this);
            if (!preferences.getBoolean("enabled", false) || MomentsInboxPlugin.foreground || generation != run) {
                MomentsInboxPlugin.recordStatus(this, null, MomentsInboxPlugin.foreground ? "FOREGROUND" : "INACTIVE");
                return;
            }
            account = preferences.getString("userId", "");
            api = preferences.getString("api", "");
            hash = preferences.getString("tokenHash", "");
            revision = preferences.getLong("revision", -1);
            token = SecureCredentialsPlugin.readValue(this, MomentsInboxPlugin.TOKEN_REF);
            if (token == null || !hash.equals(MomentsInboxPlugin.digest(token))) {
                MomentsInboxPlugin.recordStatus(this, "lastErrorAt", "SESSION_UNAVAILABLE");
                return;
            }
            previous = MomentsInboxPlugin.seen(preferences);
        }
        try {
            retrieve(run, revision, account, api, hash, token, previous);
        } catch (Exception error) {
            synchronized (MomentsInboxPlugin.LOCK) {
                if (current(revision, account, hash, run) && currentToken(hash))
                    MomentsInboxPlugin.recordStatus(this, "lastErrorAt", "REQUEST_FAILED");
            }
            throw error;
        }
    }

    private void retrieve(long run, long revision, String account, String api, String hash,
        String token, Set<String> previous) throws Exception {
        JSONArray inbox = fetch(api, token, run, previous, System.currentTimeMillis());
        synchronized (MomentsInboxPlugin.LOCK) {
            // Re-check the Keystore token even before a delayed configure() bridge update arrives.
            if (!current(revision, account, hash, run) || !currentToken(hash)) return;
            if (inbox == null) {
                MomentsInboxPlugin.clear(this);
                MomentsInboxPlugin.recordStatus(this, "lastErrorAt", "SESSION_REJECTED");
                return;
            }
            SharedPreferences preferences = MomentsInboxPlugin.preferences(this);
            Set<String> seen = MomentsInboxPlugin.seen(preferences);
            Set<String> notified = new LinkedHashSet<>(preferences.getStringSet("notified", new LinkedHashSet<>()));
            int delivered = 0, failures = 0;
            long now = System.currentTimeMillis();
            for (int index = 0; index < inbox.length(); index++) {
                if (!current(revision, account, hash, run) || !currentToken(hash)) break;
                JSONObject post = inbox.getJSONObject(index);
                String id = post.getString("postId");
                if (seen.contains(id)) continue;
                long createdAt = post.getLong("createdAt");
                if (createdAt <= 0 || now - createdAt >= 86_400_000L || createdAt > now + 300_000L) continue;
                int notificationId = MomentsInboxPlugin.notificationId(account, id);
                if (TaskNotificationsPlugin.postMoment(this, notificationId, post.getString("senderName"),
                    post.getString("content"), post.getString("avatar"), id)) {
                    seen.add(id);
                    notified.add(Integer.toString(notificationId));
                    delivered++;
                    // Persist each success immediately: a later failure must not replay earlier cards.
                    MomentsInboxPlugin.storeSeen(preferences, seen);
                    ArrayList<String> bounded = new ArrayList<>(notified);
                    preferences.edit().putStringSet("notified", new LinkedHashSet<>(
                        bounded.subList(Math.max(0, bounded.size() - 500), bounded.size()))).commit();
                } else failures++;
            }
            MomentsInboxPlugin.recordStatus(this, "lastSuccessAt", "SYNCED");
            if (delivered > 0) MomentsInboxPlugin.recordStatus(this, "lastNotificationAt", "NOTIFIED");
            if (failures > 0) MomentsInboxPlugin.recordStatus(this, "lastNotificationErrorAt",
                delivered > 0 ? "PARTIALLY_NOTIFIED" : "NOTIFICATION_FAILED");
        }
    }
}
