package com.stellatalk.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** Polls only the durable server inbox; never rolls dice or calls an AI provider on-device. */
public class ProactiveInboxJobService extends JobService {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile long generation;

    @Override public boolean onStartJob(JobParameters parameters) {
        long run = ++generation;
        worker.execute(() -> {
            boolean retry = false;
            try { poll(run); }
            catch (Exception ignored) { retry = true; }
            boolean result = retry;
            main.post(() -> { if (generation == run) jobFinished(parameters, result); });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) { generation++; return true; }
    @Override public void onDestroy() { generation++; worker.shutdownNow(); super.onDestroy(); }

    private JSONArray fetch(String api, String path, String token, long run) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(api + path).openConnection();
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
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] chunk = new byte[8192];
                int count;
                while ((count = input.read(chunk)) != -1) {
                    if (generation != run || body.size() + count > 5 * 1024 * 1024) throw new Exception("response unavailable");
                    body.write(chunk, 0, count);
                }
            }
            return new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8)).getJSONArray("data");
        } finally { connection.disconnect(); }
    }

    private boolean current(long revision, String account, String hash, long run) {
        if (generation != run || ProactiveInboxPlugin.foreground) return false;
        SharedPreferences preferences = ProactiveInboxPlugin.preferences(this);
        return preferences.getBoolean("enabled", false) && revision == preferences.getLong("revision", -1)
            && account.equals(preferences.getString("userId", null)) && hash.equals(preferences.getString("tokenHash", null));
    }

    private static int minutes(String value) throws Exception {
        if (value == null || !value.matches("\\d{2}:\\d{2}")) throw new Exception("invalid quiet hours");
        int hours = Integer.parseInt(value.substring(0, 2)), minutes = Integer.parseInt(value.substring(3));
        if (hours > 23 || minutes > 59) throw new Exception("invalid quiet hours");
        return hours * 60 + minutes;
    }

    private static boolean canAlert(JSONObject policy, long now) {
        try {
            if (policy == null || !policy.getBoolean("enabled") || !policy.optBoolean("notificationsEnabled", true)) return false;
            int start = minutes(policy.getString("quietStart")), end = minutes(policy.getString("quietEnd"));
            if (start == end) return true;
            String zoneId = policy.getString("timezone");
            boolean supported = false;
            for (String id : TimeZone.getAvailableIDs()) if (id.equals(zoneId)) { supported = true; break; }
            if (!supported) return false;
            Calendar local = Calendar.getInstance(TimeZone.getTimeZone(zoneId));
            local.setTimeInMillis(now);
            int minute = local.get(Calendar.HOUR_OF_DAY) * 60 + local.get(Calendar.MINUTE);
            boolean quiet = start < end ? minute >= start && minute < end : minute >= start || minute < end;
            return !quiet;
        } catch (Exception ignored) { return false; }
    }

    private void poll(long run) throws Exception {
        final String account, api, hash, token;
        final long revision;
        synchronized (ProactiveInboxPlugin.LOCK) {
            SharedPreferences preferences = ProactiveInboxPlugin.preferences(this);
            if (!preferences.getBoolean("enabled", false) || ProactiveInboxPlugin.foreground || generation != run) return;
            account = preferences.getString("userId", "");
            api = preferences.getString("api", "");
            hash = preferences.getString("tokenHash", "");
            revision = preferences.getLong("revision", -1);
            token = SecureCredentialsPlugin.readValue(this, ProactiveInboxPlugin.TOKEN_REF);
            if (token == null || !hash.equals(ProactiveInboxPlugin.digest(token))) return;
        }
        JSONArray inbox = fetch(api, "/me/proactive/inbox", token, run);
        JSONArray policies = inbox == null ? null : fetch(api, "/me/proactive", token, run);
        if (inbox == null || policies == null) {
            synchronized (ProactiveInboxPlugin.LOCK) {
                if (current(revision, account, hash, run)) ProactiveInboxPlugin.clear(this);
            }
            return;
        }
        Map<String, JSONObject> policyByConversation = new LinkedHashMap<>();
        for (int index = 0; index < policies.length(); index++) {
            JSONObject policy = policies.optJSONObject(index);
            if (policy != null) policyByConversation.put(policy.optString("conversationId"), policy);
        }
        synchronized (ProactiveInboxPlugin.LOCK) {
            if (!current(revision, account, hash, run)) return;
            // An account switch may update the credential independently of the bridge call.
            String currentToken = SecureCredentialsPlugin.readValue(this, ProactiveInboxPlugin.TOKEN_REF);
            if (currentToken == null || !hash.equals(ProactiveInboxPlugin.digest(currentToken))) return;
            SharedPreferences preferences = ProactiveInboxPlugin.preferences(this);
            Set<String> seen = ProactiveInboxPlugin.seen(preferences);
            Map<String, JSONObject> newest = new LinkedHashMap<>();
            Map<String, Set<String>> bundled = new LinkedHashMap<>();
            long now = System.currentTimeMillis();
            for (int index = 0; index < inbox.length(); index++) {
                JSONObject message = inbox.optJSONObject(index);
                if (message == null) continue;
                String id = message.optString("id"), conversation = message.optString("conversationId");
                if (id.isEmpty() || id.length() > 300 || conversation.isEmpty() || conversation.length() > 300) continue;
                if (seen.contains(id)) continue;
                if (!message.isNull("readAt") || !message.optBoolean("notificationsEnabled", false)
                    || !canAlert(policyByConversation.get(conversation), now)
                    || message.optLong("createdAt") <= 0 || now - message.optLong("createdAt") >= 86400000L) {
                    seen.add(id);
                    continue;
                }
                bundled.computeIfAbsent(conversation, ignored -> new LinkedHashSet<>()).add(id);
                JSONObject previous = newest.get(conversation);
                if (previous == null || previous.optLong("createdAt") <= message.optLong("createdAt")) newest.put(conversation, message);
            }
            Set<String> notifications = new LinkedHashSet<>(preferences.getStringSet("notified", new LinkedHashSet<>()));
            int delivered = 0;
            for (JSONObject message : newest.values()) {
                if (delivered >= 3 || !current(revision, account, hash, run)) break;
                // One tray card per conversation instead of one card per sentence/message.
                int notificationId = ProactiveInboxPlugin.notificationId(account, message.getString("conversationId"));
                if (TaskNotificationsPlugin.postMessage(this, notificationId, message.optString("senderName"),
                    message.optString("content"), message.optString("avatar"), "", message.getString("conversationId"))) {
                    // A blocked/failed system delivery remains pending for a later poll.
                    // Mark the whole merged conversation only after its tray card exists.
                    seen.addAll(bundled.get(message.getString("conversationId")));
                    notifications.add(Integer.toString(notificationId));
                    delivered++;
                }
            }
            ProactiveInboxPlugin.storeSeen(preferences, seen);
            preferences.edit().putStringSet("notified", notifications).commit();
        }
    }
}
