package com.stellatalk.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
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
        final long run;
        synchronized (ProactiveInboxPlugin.LOCK) {
            run = ++generation;
            ProactiveInboxPlugin.recordStatus(this, "lastPollAt", "STARTED");
        }
        worker.execute(() -> {
            boolean retry = false;
            try { poll(run); }
            catch (Exception ignored) {
                retry = true;
            }
            boolean result = retry;
            main.post(() -> { if (generation == run) jobFinished(parameters, result); });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        synchronized (ProactiveInboxPlugin.LOCK) {
            generation++;
            ProactiveInboxPlugin.recordStatus(this, null, "SYSTEM_STOPPED");
        }
        return true;
    }
    @Override public void onDestroy() {
        synchronized (ProactiveInboxPlugin.LOCK) { generation++; }
        worker.shutdownNow();
        super.onDestroy();
    }

    private JSONArray fetch(String api, String path, String token, long run,
        int maxEntries, ProactiveInboxResponseReader.Retain retain) throws Exception {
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
            try (InputStream input = connection.getInputStream()) {
                return ProactiveInboxResponseReader.read(input, maxEntries, retain, () -> generation != run);
            }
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
        final Set<String> previouslySeen;
        synchronized (ProactiveInboxPlugin.LOCK) {
            SharedPreferences preferences = ProactiveInboxPlugin.preferences(this);
            if (!preferences.getBoolean("enabled", false) || ProactiveInboxPlugin.foreground || generation != run) {
                ProactiveInboxPlugin.recordStatus(this, null, ProactiveInboxPlugin.foreground ? "FOREGROUND" : "INACTIVE");
                return;
            }
            account = preferences.getString("userId", "");
            api = preferences.getString("api", "");
            hash = preferences.getString("tokenHash", "");
            revision = preferences.getLong("revision", -1);
            token = SecureCredentialsPlugin.readValue(this, ProactiveInboxPlugin.TOKEN_REF);
            if (token == null || !hash.equals(ProactiveInboxPlugin.digest(token))) {
                ProactiveInboxPlugin.recordStatus(this, "lastErrorAt", "SESSION_UNAVAILABLE");
                return;
            }
            previouslySeen = ProactiveInboxPlugin.seen(preferences);
        }
        try {
            retrieve(run, revision, account, api, hash, token, previouslySeen);
        } catch (Exception error) {
            synchronized (ProactiveInboxPlugin.LOCK) {
                // Cancellation, logout and account/session changes own the newer status.
                // A late failed request must not replace SYSTEM_STOPPED or a new SCHEDULED.
                if (current(revision, account, hash, run)) {
                    try {
                        String activeToken = SecureCredentialsPlugin.readValue(this, ProactiveInboxPlugin.TOKEN_REF);
                        if (activeToken != null && hash.equals(ProactiveInboxPlugin.digest(activeToken)))
                            ProactiveInboxPlugin.recordStatus(this, "lastErrorAt", "REQUEST_FAILED");
                    } catch (Exception ignored) { /* Session storage is no longer available. */ }
                }
            }
            throw error;
        }
    }

    private void retrieve(long run, long revision, String account, String api, String hash, String token,
        Set<String> previouslySeen) throws Exception {
        final long receivedAt = System.currentTimeMillis();
        JSONArray inbox = fetch(api, "/me/proactive/inbox", token, run, 100, message -> {
            // Discard definitely ineligible history before retaining its potentially large avatar.
            if (!message.isNull("readAt") || previouslySeen.contains(message.optString("id"))) return false;
            long createdAt = message.optLong("createdAt", 0);
            return createdAt <= 0 || receivedAt - createdAt < 86400000L;
        });
        JSONArray policies = inbox == null ? null : fetch(api, "/me/proactive", token, run, 20, null);
        if (inbox == null || policies == null) {
            synchronized (ProactiveInboxPlugin.LOCK) {
                if (current(revision, account, hash, run)) {
                    // A newly persisted token can precede its configure() bridge update.
                    // An old token's refusal must not revoke the newer session in that window.
                    String activeToken = SecureCredentialsPlugin.readValue(this, ProactiveInboxPlugin.TOKEN_REF);
                    if (activeToken != null && hash.equals(ProactiveInboxPlugin.digest(activeToken))) {
                        ProactiveInboxPlugin.clear(this);
                        ProactiveInboxPlugin.recordStatus(this, "lastErrorAt", "SESSION_REJECTED");
                    }
                }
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
            int deliveryFailures = 0;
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
                } else deliveryFailures++;
            }
            ProactiveInboxPlugin.storeSeen(preferences, seen);
            preferences.edit().putStringSet("notified", notifications).commit();
            ProactiveInboxPlugin.recordStatus(this, "lastSuccessAt", "SYNCED");
            if (delivered > 0) ProactiveInboxPlugin.recordStatus(this, "lastNotificationAt", "NOTIFIED");
            if (deliveryFailures > 0) ProactiveInboxPlugin.recordStatus(this, "lastNotificationErrorAt",
                delivered > 0 ? "PARTIALLY_NOTIFIED" : "NOTIFICATION_FAILED");
        }
    }
}
