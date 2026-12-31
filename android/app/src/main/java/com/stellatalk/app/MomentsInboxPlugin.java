package com.stellatalk.app;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;

/** Best-effort background inbox retrieval. This is not a real-time push transport. */
@CapacitorPlugin(name = "MomentsInbox")
public class MomentsInboxPlugin extends Plugin {
    static final Object LOCK = new Object();
    static final String PREFERENCES = "stellatalk_moments_inbox_v1";
    static final String STATUS_PREFERENCES = "stellatalk_moments_inbox_status_v1";
    static final String TOKEN_REF = "account:session:token:v1";
    static final int JOB_ID = 1904408;
    static volatile boolean foreground;
    private static final long POLL_MS = 15 * 60 * 1000L;

    static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    /** Re-register the durable poll after a process, package, or device restart. */
    static void ensureScheduled(Context context) {
        ensureScheduled(context, false);
    }

    private static void ensureScheduled(Context context, boolean replace) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            SharedPreferences stored = preferences(app);
            if (!stored.getBoolean("enabled", false)) return;
            String api = stored.getString("api", "");
            String account = stored.getString("userId", "");
            String tokenHash = stored.getString("tokenHash", "");
            if (api.isEmpty() || account.isEmpty() || tokenHash.isEmpty())
                throw new IllegalStateException("configuration unavailable");
            JobScheduler scheduler = (JobScheduler) app.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) throw new IllegalStateException("scheduler unavailable");
            for (JobInfo pending : scheduler.getAllPendingJobs()) {
                if (!replace && pending.getId() == JOB_ID) return;
            }
            JobInfo job = new JobInfo.Builder(JOB_ID,
                    new ComponentName(app, MomentsInboxJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setPeriodic(POLL_MS)
                .setBackoffCriteria(60_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .build();
            if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS)
                throw new IllegalStateException("schedule failed");
            recordStatus(app, "lastScheduledAt", "SCHEDULED");
        }
    }

    /** Only codes, counts and timestamps; never credentials, identifiers or message bodies. */
    static void recordStatus(Context context, String stage, String outcome) {
        SharedPreferences.Editor editor = context.getApplicationContext()
            .getSharedPreferences(STATUS_PREFERENCES, Context.MODE_PRIVATE).edit();
        if (stage != null) editor.putLong(stage, System.currentTimeMillis());
        if (outcome != null) editor.putString("lastOutcome", outcome);
        editor.apply();
    }

    private void restore() {
        try {
            ensureScheduled(getContext());
            recordStatus(getContext(), "lastRestoreAt", null);
        } catch (RuntimeException ignored) {
            recordStatus(getContext(), "lastErrorAt", "RESTORE_FAILED");
        }
    }

    @Override public void load() {
        super.load();
        restore();
    }

    @Override protected void handleOnStart() {
        super.handleOnStart();
        restore();
    }

    @Override protected void handleOnStop() {
        // Check again at the actual native transition. A frozen WebView cannot repair a lost job.
        restore();
        super.handleOnStop();
    }

    @PluginMethod public void getStatus(PluginCall call) {
        synchronized (LOCK) {
            Context context = getContext();
            SharedPreferences stored = preferences(context);
            SharedPreferences diagnostics = context.getSharedPreferences(STATUS_PREFERENCES, Context.MODE_PRIVATE);
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            boolean registered = false;
            if (scheduler != null) for (JobInfo job : scheduler.getAllPendingJobs())
                if (job.getId() == JOB_ID) { registered = true; break; }
            JSObject result = new JSObject();
            result.put("supported", true);
            result.put("enabled", stored.getBoolean("enabled", false));
            result.put("registered", registered);
            result.put("schedulerAvailable", scheduler != null);
            result.put("notificationAllowed", TaskNotificationsPlugin.canPostMessages(context));
            result.put("pollIntervalMs", POLL_MS);
            result.put("transport", "periodicInbox");
            for (String stage : new String[] { "lastRestoreAt", "lastScheduledAt", "lastPollAt", "lastSuccessAt",
                "lastNotificationAt", "lastNotificationErrorAt", "lastErrorAt" }) {
                long timestamp = diagnostics.getLong(stage, 0);
                if (timestamp > 0) result.put(stage, timestamp);
            }
            String outcome = diagnostics.getString("lastOutcome", null);
            if (outcome != null) result.put("lastOutcome", outcome);
            call.resolve(result);
        }
    }

    static String digest(String value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        StringBuilder encoded = new StringBuilder();
        for (byte valueByte : digest) encoded.append(String.format(java.util.Locale.ROOT, "%02x", valueByte & 255));
        return encoded.toString();
    }

    /** Match the frontend notification key so foreground/background deliveries share one card. */
    static int notificationId(String account, String postId) {
        String key = "moments:" + account + ":" + postId;
        int hash = 0x811c9dc5;
        for (int index = 0; index < key.length(); index++)
            hash = (hash ^ key.charAt(index)) * 16777619;
        int id = hash & 0x7fffffff;
        return id == 0 ? 1 : id;
    }

    /** Frontend and JobService share one atomic delivery cursor during lifecycle transitions. */
    static boolean postOnce(Context context, String account, String postId, String name, String content,
        String avatar) {
        synchronized (LOCK) {
            try {
                SharedPreferences stored = preferences(context);
                if (account == null || account.isEmpty() || postId == null || postId.isEmpty()
                    || postId.length() > 300 || !stored.getBoolean("enabled", false)
                    || !account.equals(stored.getString("userId", null))) return false;
                // Native calls can be queued across logout/token rotation before JS receives its result.
                String token = SecureCredentialsPlugin.readValue(context, TOKEN_REF);
                if (token == null || !digest(token).equals(stored.getString("tokenHash", null))) return false;
                Set<String> delivered = seen(stored);
                if (delivered.contains(postId)) return true;
                int id = notificationId(account, postId);
                if (!TaskNotificationsPlugin.postMoment(context, id, name, content, avatar, postId)) return false;
                delivered.add(postId);
                storeSeen(stored, delivered);
                Set<String> notified = new LinkedHashSet<>(stored.getStringSet("notified", new LinkedHashSet<>()));
                notified.add(Integer.toString(id));
                ArrayList<String> bounded = new ArrayList<>(notified);
                stored.edit().putStringSet("notified", new LinkedHashSet<>(
                    bounded.subList(Math.max(0, bounded.size() - 500), bounded.size()))).commit();
                return true;
            } catch (Exception ignored) { return false; }
        }
    }

    private static String endpoint(Context context, String value) throws Exception {
        if (value == null || value.length() > 2000) throw new Exception("invalid endpoint");
        URI endpoint = new URI(value.replaceAll("/+$", ""));
        boolean debug = (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        boolean loopback = "localhost".equals(endpoint.getHost()) || "127.0.0.1".equals(endpoint.getHost())
            || "[::1]".equals(endpoint.getHost()) || "::1".equals(endpoint.getHost());
        if (endpoint.getHost() == null || endpoint.getUserInfo() != null || endpoint.getQuery() != null
            || endpoint.getFragment() != null || !("https".equals(endpoint.getScheme())
                || (debug && loopback && "http".equals(endpoint.getScheme())))) throw new Exception("invalid endpoint");
        return endpoint.toASCIIString();
    }

    private static void cancelDelivered(Context context, SharedPreferences preferences) {
        for (String id : preferences.getStringSet("notified", new LinkedHashSet<>())) {
            try { NotificationManagerCompat.from(context).cancel(Integer.parseInt(id)); }
            catch (RuntimeException ignored) {}
        }
    }

    static void clear(Context context) {
        synchronized (LOCK) {
            SharedPreferences preferences = preferences(context);
            long revision = preferences.getLong("revision", 0) + 1;
            cancelDelivered(context, preferences);
            preferences.edit().clear().putLong("revision", revision).commit();
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler != null) scheduler.cancel(JOB_ID);
            recordStatus(context, null, "DISABLED");
        }
    }

    @PluginMethod public void configure(PluginCall call) {
        try {
            if (!Boolean.TRUE.equals(call.getBoolean("enabled"))) { clear(getContext()); call.resolve(); return; }
            String userId = call.getString("userId");
            String token = call.getString("accessToken");
            String api = endpoint(getContext(), call.getString("apiBaseUrl"));
            if (userId == null || userId.isEmpty() || userId.length() > 300 || token == null
                || token.isEmpty() || token.length() > 16384 || token.matches("(?s).*[\\r\\n\\x00].*"))
                throw new Exception("invalid session");
            // Reuse the existing Keystore record; never store a second plaintext token.
            if (!token.equals(SecureCredentialsPlugin.readValue(getContext(), TOKEN_REF)))
                throw new Exception("session not persisted");
            String hash = digest(token);
            synchronized (LOCK) {
                if (!token.equals(SecureCredentialsPlugin.readValue(getContext(), TOKEN_REF)))
                    throw new Exception("session changed");
                SharedPreferences preferences = preferences(getContext());
                boolean sameAccount = userId.equals(preferences.getString("userId", null));
                boolean same = sameAccount && api.equals(preferences.getString("api", null))
                    && hash.equals(preferences.getString("tokenHash", null)) && preferences.getBoolean("enabled", false);
                if (!sameAccount) { cancelDelivered(getContext(), preferences); preferences.edit().remove("seen").remove("notified").commit(); }
                if (!same && !preferences.edit().putString("api", api).putString("userId", userId)
                    .putString("tokenHash", hash).putBoolean("enabled", true)
                    .putLong("revision", preferences.getLong("revision", 0) + 1).commit())
                    throw new Exception("persist failed");
                ensureScheduled(getContext(), !same);
            }
            call.resolve();
        } catch (Exception ignored) {
            recordStatus(getContext(), "lastErrorAt", "CONFIGURE_FAILED");
            call.reject("后台动态同步未就绪，请重新登录或稍后重试。");
        }
    }

    @PluginMethod public void clear(PluginCall call) {
        clear(getContext());
        call.resolve();
    }

    static Set<String> seen(SharedPreferences preferences) {
        Set<String> values = new LinkedHashSet<>();
        try {
            JSONArray stored = new JSONArray(preferences.getString("seen", "[]"));
            for (int index = 0; index < stored.length(); index++) values.add(stored.getString(index));
        } catch (Exception ignored) {}
        return values;
    }

    static void storeSeen(SharedPreferences preferences, Set<String> values) {
        ArrayList<String> bounded = new ArrayList<>(values);
        int from = Math.max(0, bounded.size() - 500);
        preferences.edit().putString("seen", new JSONArray(bounded.subList(from, bounded.size())).toString()).commit();
    }

    @PluginMethod public void markSeen(PluginCall call) {
        try {
            String userId = call.getString("userId");
            JSArray ids = call.getArray("ids");
            JSArray notificationIds = call.getArray("notificationIds");
            synchronized (LOCK) {
                SharedPreferences preferences = preferences(getContext());
                if (userId == null || !userId.equals(preferences.getString("userId", null))) { call.resolve(); return; }
                Set<String> values = seen(preferences);
                if (ids != null) for (int index = Math.max(0, ids.length() - 500); index < ids.length(); index++) {
                    String id = ids.optString(index);
                    if (!id.isEmpty() && id.length() <= 300) values.add(id);
                }
                storeSeen(preferences, values);
                if (notificationIds != null) {
                    Set<String> notified = new LinkedHashSet<>(preferences.getStringSet("notified", new LinkedHashSet<>()));
                    for (int index = Math.max(0, notificationIds.length() - 500); index < notificationIds.length(); index++) {
                        long id = notificationIds.optLong(index, 0);
                        if (id > 0 && id <= Integer.MAX_VALUE) notified.add(Long.toString(id));
                    }
                    ArrayList<String> bounded = new ArrayList<>(notified);
                    preferences.edit().putStringSet("notified", new LinkedHashSet<>(
                        bounded.subList(Math.max(0, bounded.size() - 500), bounded.size()))).commit();
                }
            }
            call.resolve();
        } catch (Exception ignored) { call.reject("消息提醒状态未能保存。"); }
    }

    @PluginMethod public void getSeen(PluginCall call) {
        synchronized (LOCK) {
            String userId = call.getString("userId");
            SharedPreferences preferences = preferences(getContext());
            JSObject result = new JSObject();
            result.put("ids", new JSArray(userId != null && userId.equals(preferences.getString("userId", null))
                ? new ArrayList<>(seen(preferences)) : new ArrayList<>()));
            call.resolve(result);
        }
    }
}
