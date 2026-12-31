package com.stellatalk.app;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Set;
import java.util.TimeZone;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Durable native scheduler ownership. No Activity, WebView, or plaintext credentials. */
public final class NativeTaskStore {
    private static final Object LOCK = new Object();
    private static final String ALIAS = "stellatalk.native_tasks.v1";
    private static final byte[] AAD = "stellatalk.native_tasks.v1".getBytes(StandardCharsets.UTF_8);
    private static final int LIMIT = 64 * 1024 * 1024;
    private static final int RESULT_BATCH_LIMIT = 1000;
    private static final int RESULT_RESPONSE_BYTES = 16 * 1024 * 1024;
    private NativeTaskStore() {}

    private static AtomicFile file(Context context) {
        // Android excludes noBackupFilesDir from cloud backup and device transfer.
        return new AtomicFile(new File(context.getNoBackupFilesDir(), "native-tasks-v1.enc"));
    }

    private static SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new Exception("native task encryption key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setUserAuthenticationRequired(false).build());
        return generator.generateKey();
    }

    private static JSONObject empty() throws Exception {
        return new JSONObject().put("version", 1).put("revision", 0).put("accountId", "")
            .put("tasks", new JSONArray()).put("claims", new JSONObject()).put("results", new JSONArray());
    }

    private static JSONObject read(Context context) throws Exception {
        AtomicFile source = file(context);
        if (!source.getBaseFile().exists() && !new File(source.getBaseFile().getPath() + ".bak").exists()) return empty();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (FileInputStream input = source.openRead()) {
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (bytes.size() + count > LIMIT * 2) throw new Exception("native task store too large");
                bytes.write(buffer, 0, count);
            }
        }
        JSONObject envelope = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
        if (envelope.getInt("version") != 1) throw new Exception("native task store version");
        byte[] iv = Base64.decode(envelope.getString("iv"), Base64.NO_WRAP);
        if (iv.length != 12) throw new Exception("native task store iv");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
        cipher.updateAAD(AAD);
        byte[] plain = cipher.doFinal(Base64.decode(envelope.getString("ciphertext"), Base64.NO_WRAP));
        if (plain.length > LIMIT) throw new Exception("native task store too large");
        JSONObject result = new JSONObject(new String(plain, StandardCharsets.UTF_8));
        if (result.getInt("version") != 1) throw new Exception("native task store version");
        return result;
    }

    private static void write(Context context, JSONObject value) throws Exception {
        byte[] plain = value.toString().getBytes(StandardCharsets.UTF_8);
        if (plain.length > LIMIT) throw new Exception("native task store too large");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        cipher.updateAAD(AAD);
        byte[] encrypted = cipher.doFinal(plain);
        JSONObject envelope = new JSONObject().put("version", 1)
            .put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP));
        AtomicFile target = file(context);
        FileOutputStream output = null;
        try {
            output = target.startWrite();
            output.write(envelope.toString().getBytes(StandardCharsets.UTF_8));
            target.finishWrite(output);
        } catch (Exception error) {
            if (output != null) target.failWrite(output);
            throw error;
        }
    }

    private static JSONObject cloneObject(JSONObject value) throws Exception { return new JSONObject(value.toString()); }
    private static JSONArray cloneArray(JSONArray value) throws Exception { return new JSONArray(value.toString()); }

    private static boolean bound(JSONObject state) { return !state.optString("accountId").isEmpty(); }

    private static void validateAccount(String accountId) {
        if (accountId == null || accountId.isEmpty() || accountId.length() > 200
            || accountId.codePoints().anyMatch(c -> Character.isWhitespace(c) || Character.isISOControl(c)))
            throw new IllegalArgumentException("invalid native task account");
    }

    /** The durable owner is checked on every bridge operation, not just in JS. */
    public static void assertAccount(Context context, String accountId) throws Exception {
        validateAccount(accountId);
        synchronized (LOCK) {
            if (!accountId.equals(read(context).optString("accountId")))
                throw new IllegalStateException("native task account changed");
        }
    }

    /** Null means same owner: preserve its offline replies, claims and execution cursors. */
    public static JSONArray setAccount(Context context, String accountId) throws Exception {
        validateAccount(accountId);
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (accountId.equals(state.optString("accountId"))) return null;
            JSONArray previous = cloneArray(state.getJSONArray("tasks"));
            write(context, empty().put("accountId", accountId).put("revision", state.optLong("revision") + 1));
            return previous;
        }
    }

    /** Old versions did not store an owner. Never infer one from task IDs. */
    public static JSONArray discardLegacy(Context context) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (state.has("accountId")) return null;
            JSONArray previous = cloneArray(state.getJSONArray("tasks"));
            write(context, empty().put("revision", state.optLong("revision") + 1));
            return previous;
        }
    }

    /** Logout/data replacement atomically revokes workers and clears the entire outbox. */
    public static JSONArray clearAccount(Context context, String expectedAccountId) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (bound(state) && !state.optString("accountId").equals(expectedAccountId)) return null;
            JSONArray previous = cloneArray(state.getJSONArray("tasks"));
            write(context, empty().put("revision", state.optLong("revision") + 1));
            return previous;
        }
    }
    private static JSONObject find(JSONArray tasks, String id) {
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject task = tasks.optJSONObject(i);
            if (task != null && task.optJSONObject("schedule") != null
                && id.equals(task.optJSONObject("schedule").optString("id"))) return task;
        }
        return null;
    }

    private static void validate(JSONObject task) throws Exception {
        if (task.toString().getBytes(StandardCharsets.UTF_8).length > 10 * 1024 * 1024)
            throw new Exception("native task snapshot too large");
        JSONObject schedule = task.getJSONObject("schedule");
        if (schedule.getString("id").isEmpty() || schedule.getString("id").length() > 200
            || schedule.getLong("nextRunAt") <= 0 || schedule.getLong("updatedAt") <= 0)
            throw new Exception("invalid native schedule");
        if (!task.has("conversation") || task.getJSONObject("conversation").getString("id").isEmpty())
            throw new Exception("missing conversation");
        JSONArray connections = task.getJSONArray("connections");
        if (connections.length() > 100 || task.getJSONArray("personas").length() > 100
            || task.getJSONArray("messages").length() > 200) throw new Exception("native task too large");
        for (int i = 0; i < connections.length(); i++) {
            JSONObject connection = connections.getJSONObject(i);
            if (connection.has("apiKey") || connection.has("key") || connection.has("authorization")
                || connection.has("accessToken") || connection.has("password"))
                throw new Exception("credentials must remain in secure storage");
            if (connection.optString("apiKeyRef").length() > 200) throw new Exception("invalid credential reference");
        }
    }

    public static void sync(Context context, long revision, JSONArray snapshots) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (!bound(state)) throw new IllegalStateException("native task account required");
            if (revision <= state.optLong("revision")) return;
            if (snapshots.length() > 500) throw new Exception("too many native tasks");
            JSONArray tasks = cloneArray(snapshots);
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject task = tasks.getJSONObject(i);
                validate(task);
                JSONObject schedule = task.getJSONObject("schedule");
                if (!seen.add(schedule.getString("id"))) throw new Exception("duplicate native task");
                JSONObject old = find(state.getJSONArray("tasks"), schedule.getString("id"));
                if (old != null) {
                    JSONObject prior = old.getJSONObject("schedule");
                    if (prior.optLong("updatedAt") == schedule.optLong("updatedAt")
                        && prior.optLong("nextRunAt") >= schedule.optLong("nextRunAt")) {
                        schedule.put("nextRunAt", prior.getLong("nextRunAt"));
                        // A completed one-shot must never be revived by a stale JS snapshot.
                        if (!prior.optBoolean("enabled")) schedule.put("enabled", false);
                    }
                }
            }
            JSONObject claims = state.getJSONObject("claims");
            JSONArray names = claims.names();
            if (names != null) for (int i = 0; i < names.length(); i++) {
                JSONObject claim = claims.getJSONObject(names.getString(i));
                if (!"running".equals(claim.optString("status"))) continue;
                JSONObject current = find(tasks, claim.optString("taskId"));
                if (current == null || !current.getJSONObject("schedule").optBoolean("enabled")
                    || current.getJSONObject("schedule").optLong("updatedAt") != claim.optLong("scheduleUpdatedAt"))
                    claim.put("status", "obsolete").put("finishedAt", System.currentTimeMillis());
            }
            state.put("revision", revision).put("tasks", tasks);
            write(context, state);
        }
    }

    public static JSONArray getTasks(Context context) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            return bound(state) ? cloneArray(state.getJSONArray("tasks")) : new JSONArray();
        }
    }
    public static long getRevision(Context context) throws Exception {
        synchronized (LOCK) { return read(context).optLong("revision"); }
    }

    /** Only the current configuration's in-flight tasks may suppress a due alarm. */
    public static Set<String> runningTaskIds(Context context) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (!bound(state)) return new HashSet<>();
            JSONObject claims = state.getJSONObject("claims");
            JSONArray names = claims.names();
            Set<String> running = new HashSet<>();
            if (names != null) for (int i = 0; i < names.length(); i++) {
                JSONObject claim = claims.getJSONObject(names.getString(i));
                if (!"running".equals(claim.optString("status"))) continue;
                JSONObject task = find(state.getJSONArray("tasks"), claim.optString("taskId"));
                JSONObject schedule = task == null ? null : task.optJSONObject("schedule");
                if (schedule != null && schedule.optBoolean("enabled")
                    && schedule.optLong("updatedAt") == claim.optLong("scheduleUpdatedAt"))
                    running.add(schedule.getString("id"));
            }
            return running;
        }
    }

    /** A consumed alarm must not strand later occurrences if Android kills the worker process. */
    public static long recoveryAt(Context context, long executionLimitMs) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (!bound(state)) return 0;
            JSONObject claims = state.getJSONObject("claims");
            JSONArray names = claims.names();
            long earliest = Long.MAX_VALUE;
            if (names != null) for (int i = 0; i < names.length(); i++) {
                JSONObject claim = claims.getJSONObject(names.getString(i));
                if ("running".equals(claim.optString("status")))
                    earliest = Math.min(earliest, claim.getLong("startedAt") + executionLimitMs);
            }
            return earliest == Long.MAX_VALUE ? 0 : earliest;
        }
    }

    /** Claim is persisted before the first HTTP request. Duplicate occurrences never retry. */
    public static JSONObject claim(Context context, String taskId, long occurrence, String runId) throws Exception {
        return claim(context, taskId, occurrence, runId, System.currentTimeMillis());
    }

    /** Use the alarm receipt time for missed-policy selection, even after a serial queue wait. */
    public static JSONObject claim(Context context, String taskId, long occurrence, String runId, long deliveredAt) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (!bound(state)) return null;
            JSONObject task = find(state.getJSONArray("tasks"), taskId);
            if (task == null || state.getJSONArray("results").length() >= 5000) return null;
            JSONObject schedule = task.getJSONObject("schedule");
            long now = System.currentTimeMillis();
            long expected = schedule.optLong("nextRunAt");
            if (!schedule.optBoolean("enabled") || occurrence < expected || occurrence > now) return null;
            if (occurrence != expected && (!"latest".equals(schedule.optString("missedPolicy"))
                || occurrence != latestOccurrence(schedule, Math.min(now, deliveredAt)))) return null;
            JSONObject claims = state.getJSONObject("claims");
            String conversationId = task.getJSONObject("conversation").getString("id");
            JSONArray names = claims.names();
            if (names != null) for (int i = 0; i < names.length(); i++) {
                JSONObject prior = claims.getJSONObject(names.getString(i));
                if (!"obsolete".equals(prior.optString("status")) && taskId.equals(prior.optString("taskId"))
                    && prior.optLong("scheduledFor") == occurrence) return null;
                if ("running".equals(prior.optString("status"))
                    && (taskId.equals(prior.optString("taskId"))
                        || conversationId.equals(prior.optString("conversationId")))) return null;
            }
            JSONObject claim = new JSONObject().put("taskId", taskId).put("scheduledFor", occurrence)
                .put("runId", runId).put("scheduleUpdatedAt", schedule.getLong("updatedAt"))
                .put("conversationId", conversationId).put("conversation", cloneObject(task.getJSONObject("conversation")))
                .put("schedule", cloneObject(schedule)).put("startedAt", System.currentTimeMillis()).put("status", "running");
            claims.put(runId, claim);
            write(context, state);
            return cloneObject(task).put("scheduledFor", occurrence).put("startedAt", claim.getLong("startedAt"));
        }
    }

    private static boolean complete(JSONObject state, String runId, JSONObject result) throws Exception {
        if (!bound(state)) return false;
        JSONObject claims = state.getJSONObject("claims");
        JSONObject claim = claims.optJSONObject(runId);
        if (claim == null || !"running".equals(claim.optString("status"))) return false;
        if (!runId.equals(result.optString("id")) || !claim.getString("taskId").equals(result.optString("scheduleId"))
            || claim.getLong("scheduledFor") != result.optLong("scheduledFor")) throw new Exception("invalid task result");
        JSONObject task = find(state.getJSONArray("tasks"), claim.getString("taskId"));
        if (task == null || !task.getJSONObject("schedule").optBoolean("enabled")
            || task.getJSONObject("schedule").optLong("updatedAt") != claim.getLong("scheduleUpdatedAt")) {
            claim.put("status", "obsolete").put("finishedAt", System.currentTimeMillis());
            return false;
        }
        JSONObject durable = cloneObject(result);
        // A running request may predate a change to the history preference. Apply
        // the current preference at the last durable boundary, without changing
        // the in-memory notification payload that the Service still needs.
        boolean historyEnabled = task.optJSONObject("settings") == null
            || task.getJSONObject("settings").optBoolean("historyEnabled", true);
        if (!historyEnabled) {
            durable.put("messages", new JSONArray());
            JSONObject conversation = durable.optJSONObject("conversation");
            JSONObject currentConversation = task.optJSONObject("conversation");
            if (conversation != null) {
                if (currentConversation != null && currentConversation.has("summary"))
                    conversation.put("summary", currentConversation.opt("summary"));
                else conversation.remove("summary");
            }
        }
        // Notification-only replies must not silently enable history persistence.
        durable.remove("notificationMessages");
        if (task.getJSONObject("schedule").optLong("updatedAt") == claim.getLong("scheduleUpdatedAt")) {
            JSONObject schedule = task.getJSONObject("schedule");
            schedule.put("nextRunAt", result.getLong("nextRunAt")).put("enabled", result.getBoolean("enabled"));
            if (historyEnabled) {
                JSONArray messages = task.getJSONArray("messages");
                JSONArray additions = result.optJSONArray("messages");
                Set<String> known = new HashSet<>();
                for (int i = 0; i < messages.length(); i++) known.add(messages.getJSONObject(i).optString("id"));
                if (additions != null) for (int i = 0; i < additions.length(); i++) {
                    JSONObject message = additions.getJSONObject(i);
                    if (known.add(message.optString("id"))) messages.put(message);
                }
                JSONArray recent = new JSONArray();
                for (int i = Math.max(0, messages.length() - 200); i < messages.length(); i++) recent.put(messages.get(i));
                task.put("messages", recent);
            }
            if (durable.optJSONObject("conversation") != null) task.put("conversation", durable.getJSONObject("conversation"));
        }
        claim.put("status", "finished").put("finishedAt", System.currentTimeMillis());
        state.getJSONArray("results").put(durable);
        return true;
    }

    public static boolean finish(Context context, String runId, JSONObject result) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            boolean accepted = complete(state, runId, result);
            write(context, state);
            return accepted;
        }
    }
    /** Non-destructive, bridge-bounded page; only explicit ACK removes results. */
    public static JSONArray drainResults(Context context) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (!bound(state)) return new JSONArray();
            JSONArray results = state.getJSONArray("results");
            JSONArray batch = new JSONArray();
            int bytes = new JSONObject().put("results", batch).toString().getBytes(StandardCharsets.UTF_8).length;
            for (int i = 0; i < results.length() && batch.length() < RESULT_BATCH_LIMIT; i++) {
                JSONObject result = results.getJSONObject(i);
                int resultBytes = result.toString().getBytes(StandardCharsets.UTF_8).length;
                int separatorBytes = batch.length() == 0 ? 0 : 1;
                if (resultBytes > RESULT_RESPONSE_BYTES - bytes - separatorBytes) {
                    // Retain an oversized entry rather than dropping or partially ACKing it.
                    if (batch.length() == 0) throw new Exception("native task result exceeds bridge limit");
                    break;
                }
                batch.put(result);
                bytes += resultBytes + separatorBytes;
            }
            return cloneArray(batch);
        }
    }
    public static void ackResults(Context context, JSONArray ids) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            Set<String> acknowledged = new HashSet<>();
            for (int i = 0; i < ids.length(); i++) acknowledged.add(ids.getString(i));
            JSONArray retained = new JSONArray();
            JSONArray results = state.getJSONArray("results");
            for (int i = 0; i < results.length(); i++) {
                JSONObject value = results.getJSONObject(i);
                if (!acknowledged.contains(value.optString("id"))) retained.put(value);
            }
            state.put("results", retained);
            // Dedup claims are bounded; current task cursor already prevents old occurrences.
            JSONObject claims = state.getJSONObject("claims");
            for (String id : acknowledged) {
                JSONObject claim = claims.optJSONObject(id);
                if (claim != null && "finished".equals(claim.optString("status"))) claims.remove(id);
            }
            write(context, state);
        }
    }
    public static void clear(Context context) throws Exception {
        synchronized (LOCK) { file(context).delete(); }
    }

    /** Call only once on a cold service process, never while a live worker is running. */
    public static void recoverInterrupted(Context context) throws Exception {
        synchronized (LOCK) {
            JSONObject state = read(context);
            if (!bound(state)) return;
            JSONObject claims = state.getJSONObject("claims");
            JSONArray names = claims.names();
            boolean changed = false;
            if (names != null) for (int i = 0; i < names.length(); i++) {
                String runId = names.getString(i);
                JSONObject claim = claims.getJSONObject(runId);
                if (!"running".equals(claim.optString("status"))) continue;
                long now = System.currentTimeMillis();
                JSONObject schedule = claim.getJSONObject("schedule");
                boolean enabled = !"once".equals(schedule.optString("scheduleType"));
                JSONObject run = new JSONObject().put("id", runId).put("scheduleId", claim.getString("taskId"))
                    .put("scheduledFor", claim.getLong("scheduledFor")).put("startedAt", claim.getLong("startedAt"))
                    .put("finishedAt", now).put("status", "failed").put("leaseExpiresAt", 0)
                    .put("conversationId", claim.getString("conversationId")).put("errorCode", "INTERRUPTED")
                    .put("errorMessage", "系统中断了后台任务，未自动重复发送请求。可手动重试。");
                JSONObject result = new JSONObject().put("id", runId).put("scheduleId", claim.getString("taskId"))
                    .put("scheduleUpdatedAt", claim.getLong("scheduleUpdatedAt")).put("scheduledFor", claim.getLong("scheduledFor"))
                    .put("conversation", claim.getJSONObject("conversation")).put("messages", new JSONArray()).put("run", run)
                    .put("nextRunAt", enabled ? nextOccurrence(schedule, now) : claim.getLong("scheduledFor")).put("enabled", enabled);
                complete(state, runId, result);
                changed = true;
            }
            if (changed) write(context, state);
        }
    }

    private static long wallTime(Calendar civil, TimeZone timezone) throws Exception {
        long target = civil.getTimeInMillis();
        Set<Integer> offsets = new HashSet<>();
        for (long sample = target - 2L * 86400000; sample <= target + 2L * 86400000; sample += 6L * 3600000)
            offsets.add(timezone.getOffset(sample));
        long exact = Long.MAX_VALUE, forward = Long.MAX_VALUE, forwardDelta = Long.MAX_VALUE;
        for (int offset : offsets) {
            long candidate = target - offset;
            long delta = candidate + timezone.getOffset(candidate) - target;
            if (delta == 0) exact = Math.min(exact, candidate);
            else if (delta > 0 && (delta < forwardDelta || (delta == forwardDelta && candidate < forward))) {
                forwardDelta = delta; forward = candidate;
            }
        }
        if (exact != Long.MAX_VALUE) return exact;
        if (forward != Long.MAX_VALUE) return forward;
        throw new Exception("invalid wall-clock schedule");
    }

    /** Same wall-clock semantics as JS: DST gaps move forward, repeated times choose the first. */
    public static long nextOccurrence(JSONObject schedule, long after) throws Exception {
        if ("once".equals(schedule.optString("scheduleType"))) return schedule.getLong("nextRunAt");
        String local = schedule.getString("localTime");
        if (!local.matches("(?:[01]\\d|2[0-3]):[0-5]\\d")) throw new Exception("invalid schedule time");
        String zone = schedule.getString("timezone");
        TimeZone timezone = TimeZone.getTimeZone(zone);
        if ("GMT".equals(timezone.getID()) && !"GMT".equals(zone) && !"UTC".equals(zone))
            throw new Exception("invalid timezone");
        Calendar date = Calendar.getInstance(timezone);
        date.setTimeInMillis(after);
        int year = date.get(Calendar.YEAR), month = date.get(Calendar.MONTH), day = date.get(Calendar.DAY_OF_MONTH);
        JSONArray weekdays = schedule.optJSONArray("weekdays");
        for (int offset = 0; offset <= 15; offset++) {
            Calendar candidate = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
            candidate.clear();
            candidate.set(year, month, day + offset, Integer.parseInt(local.substring(0, 2)), Integer.parseInt(local.substring(3)));
            if ("weekly".equals(schedule.optString("scheduleType"))) {
                boolean selected = false;
                int weekday = candidate.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY;
                if (weekdays != null) for (int i = 0; i < weekdays.length(); i++) if (weekdays.optInt(i, -1) == weekday) selected = true;
                if (!selected) continue;
            }
            long stamp = wallTime(candidate, timezone);
            if (stamp > after) return stamp;
        }
        throw new Exception("invalid recurring schedule");
    }

    public static long latestOccurrence(JSONObject schedule, long now) throws Exception {
        if ("once".equals(schedule.optString("scheduleType"))) return schedule.getLong("nextRunAt");
        long cursor = now - 15L * 24 * 60 * 60 * 1000;
        long latest = schedule.getLong("nextRunAt");
        for (int i = 0; i < 32; i++) {
            long candidate = nextOccurrence(schedule, cursor);
            if (candidate > now) return latest;
            latest = candidate;
            cursor = candidate;
        }
        return latest;
    }
}
