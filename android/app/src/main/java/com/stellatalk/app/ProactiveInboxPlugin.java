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
@CapacitorPlugin(name = "ProactiveInbox")
public class ProactiveInboxPlugin extends Plugin {
    static final Object LOCK = new Object();
    static final String PREFERENCES = "stellatalk_proactive_inbox_v1";
    static final String TOKEN_REF = "account:session:token:v1";
    static final int JOB_ID = 1904407;
    static volatile boolean foreground;
    private static final long POLL_MS = 15 * 60 * 1000L;

    static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    static String digest(String value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        StringBuilder encoded = new StringBuilder();
        for (byte valueByte : digest) encoded.append(String.format(java.util.Locale.ROOT, "%02x", valueByte & 255));
        return encoded.toString();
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
                JobScheduler scheduler = (JobScheduler) getContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
                if (scheduler == null) throw new Exception("scheduler unavailable");
                boolean scheduled = false;
                for (JobInfo pending : scheduler.getAllPendingJobs()) if (pending.getId() == JOB_ID) { scheduled = true; break; }
                if (!same || !scheduled) {
                    JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(getContext(), ProactiveInboxJobService.class))
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
                        .setPeriodic(POLL_MS).setBackoffCriteria(60_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build();
                    if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) throw new Exception("schedule failed");
                }
            }
            call.resolve();
        } catch (Exception ignored) { call.reject("后台主动消息同步未就绪，请重新登录或稍后重试。"); }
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
            synchronized (LOCK) {
                SharedPreferences preferences = preferences(getContext());
                if (userId == null || !userId.equals(preferences.getString("userId", null))) { call.resolve(); return; }
                Set<String> values = seen(preferences);
                if (ids != null) for (int index = Math.max(0, ids.length() - 500); index < ids.length(); index++) {
                    String id = ids.optString(index);
                    if (!id.isEmpty() && id.length() <= 300) values.add(id);
                }
                storeSeen(preferences, values);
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
