package com.stellatalk.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Durable Android alarms. No WebView, heartbeat or Activity is needed to deliver an alarm. */
@CapacitorPlugin(name = "NativeTasks")
public class NativeTaskSchedulerPlugin extends Plugin {
    static final Object LOCK = new Object();
    static final String ACTION_DUE = "com.stellatalk.app.NATIVE_TASK_DUE";
    static final String ACTION_RECOVER = "com.stellatalk.app.NATIVE_TASK_RECOVER";
    static final String ACTION_SHOW_TASKS = "com.stellatalk.app.SHOW_SCHEDULED_TASKS";
    static final String EXTRA_TASK_ID = "taskId";
    static final String EXTRA_OCCURRENCE = "occurrence";
    static final String EXTRA_DELIVERED_AT = "deliveredAt";
    private static final String STATUS_PREFERENCES = "stellatalk_native_task_status";
    private final ExecutorService operations = Executors.newSingleThreadExecutor();
    private volatile boolean disposed;

    @Override public void load() {
        operations.execute(() -> {
            try {
                synchronized (LOCK) {
                    JSONArray legacy = NativeTaskStore.discardLegacy(getContext());
                    if (legacy != null) cancelAlarms(getContext(), legacy);
                    if (!NativeTaskService.isRunning()) NativeTaskStore.recoverInterrupted(getContext());
                    reschedule(getContext());
                }
            } catch (Exception ignored) { recordError(getContext(), "RESTORE_FAILED"); }
        });
    }

    static boolean exactAlarmAllowed(Context context) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return manager != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            || manager.canScheduleExactAlarms());
    }

    static boolean notificationAllowed(Context context) {
        return TaskNotificationsPlugin.canPostMessages(context);
    }

    static void recordError(Context context, String code) {
        context.getApplicationContext().getSharedPreferences(STATUS_PREFERENCES, Context.MODE_PRIVATE)
            .edit().putString("lastError", code).putLong("lastErrorAt", System.currentTimeMillis()).apply();
    }

    static void recordStage(Context context, String stage) {
        context.getApplicationContext().getSharedPreferences(STATUS_PREFERENCES, Context.MODE_PRIVATE)
            .edit().putLong(stage, System.currentTimeMillis()).apply();
    }

    private static PendingIntent alarmIntent(Context context, String id, long occurrence, int flags) {
        Intent intent = new Intent(context, NativeTaskAlarmReceiver.class).setAction(ACTION_DUE)
            .setData(new Uri.Builder().scheme("stellatalk").authority("native-task")
                .appendPath(id).appendPath(Long.toString(occurrence)).build())
            .putExtra(EXTRA_TASK_ID, id).putExtra(EXTRA_OCCURRENCE, occurrence);
        return PendingIntent.getBroadcast(context, 0, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Android's next-alarm UI opens the task list only when the user taps it. */
    private static PendingIntent showTasksIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class).setAction(ACTION_SHOW_TASKS)
            .setData(Uri.parse("stellatalk://native-tasks"))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void cancelAlarms(Context context, JSONArray tasks) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        for (int index = 0; index < tasks.length(); index++) {
            JSONObject snapshot = tasks.optJSONObject(index);
            JSONObject schedule = snapshot == null ? null : snapshot.optJSONObject("schedule");
            if (schedule == null) continue;
            PendingIntent pending = alarmIntent(context, schedule.optString("id"),
                schedule.optLong("nextRunAt"), PendingIntent.FLAG_NO_CREATE);
            if (pending != null) { manager.cancel(pending); pending.cancel(); }
        }
    }

    /** Independent system wakeup; survives process eviction after a task alarm has been consumed. */
    static void scheduleRecovery(Context context) throws Exception {
        long recoveryAt = NativeTaskStore.recoveryAt(context, NativeTaskService.MAX_EXECUTION_MS + 60000);
        if (recoveryAt == 0) {
            // An alarm can be delivered before the serial worker has claimed its snapshot.
            // Keep that dispatch protected when another queued task finishes or the bridge syncs.
            JSONArray tasks = NativeTaskStore.getTasks(context);
            long now = System.currentTimeMillis();
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject task = tasks.optJSONObject(i);
                JSONObject schedule = task == null ? null : task.optJSONObject("schedule");
                if (schedule != null && schedule.optBoolean("enabled") && schedule.optLong("nextRunAt") <= now) {
                    recoveryAt = now + NativeTaskService.MAX_EXECUTION_MS + 60000;
                    break;
                }
            }
        }
        armRecovery(context, recoveryAt);
    }

    /** The receiver calls this before starting a Service, with no disk or network work. */
    static void armRecovery(Context context, long recoveryAt) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) throw new IllegalStateException("alarm manager unavailable");
        Intent intent = new Intent(context, NativeTaskAlarmReceiver.class).setAction(ACTION_RECOVER);
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE | (recoveryAt > 0 ? PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_NO_CREATE));
        if (recoveryAt == 0) {
            if (pending != null) { manager.cancel(pending); pending.cancel(); }
        } else {
            long when = Math.max(System.currentTimeMillis() + 60000, recoveryAt);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pending);
            else manager.setExact(AlarmManager.RTC_WAKEUP, when, pending);
        }
    }

    /** Caller holds LOCK so configuration, claims and alarm cursors are never interleaved. */
    static void reschedule(Context context) throws Exception {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) throw new IllegalStateException("alarm manager unavailable");
        Set<String> runningTasks = NativeTaskStore.runningTaskIds(context);
        if (!exactAlarmAllowed(context) || !notificationAllowed(context)) {
            cancelAlarms(context, NativeTaskStore.getTasks(context));
            // Cancellation does not need exact-alarm permission. A cleared/paused configuration
            // must not leave a recovery alarm behind after permission revocation.
            if (runningTasks.isEmpty()) armRecovery(context, 0);
            return;
        }
        JSONArray tasks = NativeTaskStore.getTasks(context);
        for (int index = 0; index < tasks.length(); index++) {
            JSONObject snapshot = tasks.optJSONObject(index);
            JSONObject schedule = snapshot == null ? null : snapshot.optJSONObject("schedule");
            if (schedule == null || !schedule.optBoolean("enabled")) continue;
            String id = schedule.optString("id");
            long occurrence = schedule.optLong("nextRunAt", -1);
            if (id.isEmpty() || occurrence < 0) continue;
            if (runningTasks.contains(id)) {
                // A claimed occurrence is covered by the recovery watchdog. Do not publish
                // another "next alarm" for work that is already generating a reply.
                PendingIntent duplicate = alarmIntent(context, id, occurrence, PendingIntent.FLAG_NO_CREATE);
                if (duplicate != null) { manager.cancel(duplicate); duplicate.cancel(); }
                continue;
            }
            PendingIntent pending = alarmIntent(context, id, occurrence, PendingIntent.FLAG_UPDATE_CURRENT);
            long when = Math.max(System.currentTimeMillis() + 1000, occurrence);
            if (schedule.optBoolean("notificationEnabled"))
                // User-requested reminders must remain punctual while the device is locked.
                // Unlike an idle background alarm, Android exposes this in its next-alarm UI.
                manager.setAlarmClock(new AlarmManager.AlarmClockInfo(when, showTasksIntent(context)), pending);
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                // Preserve legacy tasks explicitly configured without a visible reminder.
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pending);
            else manager.setExact(AlarmManager.RTC_WAKEUP, when, pending);
        }
        scheduleRecovery(context);
    }

    private JSObject status(Context context) throws Exception {
        JSObject result = new JSObject();
        result.put("supported", true);
        result.put("exactAlarmAllowed", exactAlarmAllowed(context));
        result.put("notificationAllowed", notificationAllowed(context));
        result.put("headsUpEnabled", TaskNotificationsPlugin.canShowHeadsUp(context));
        result.put("scheduleMode", "alarmClock");
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (power != null) result.put("batteryOptimizationExempt",
            Build.VERSION.SDK_INT < Build.VERSION_CODES.M || power.isIgnoringBatteryOptimizations(context.getPackageName()));
        result.put("running", NativeTaskService.isRunning());
        int enabled = 0;
        JSONArray tasks = NativeTaskStore.getTasks(context);
        for (int index = 0; index < tasks.length(); index++) {
            JSONObject snapshot = tasks.optJSONObject(index);
            JSONObject schedule = snapshot == null ? null : snapshot.optJSONObject("schedule");
            if (schedule != null && schedule.optBoolean("enabled")) enabled++;
        }
        result.put("pendingTasks", enabled);
        String error = context.getSharedPreferences(STATUS_PREFERENCES, Context.MODE_PRIVATE)
            .getString("lastError", null);
        if (error != null) result.put("lastError", error);
        for (String stage : new String[] { "lastAlarmAt", "lastStartedAt", "lastCompletedAt",
            "lastNotificationAt", "lastErrorAt" }) {
            long value = context.getSharedPreferences(STATUS_PREFERENCES, Context.MODE_PRIVATE).getLong(stage, 0);
            if (value > 0) result.put(stage, value);
        }
        return result;
    }

    @PluginMethod public void setAccount(PluginCall call) {
        final String accountId = call.getData().optString("accountId", null);
        operations.execute(() -> {
            if (disposed) { call.reject("应用页面已关闭。", "NATIVE_TASK_BRIDGE_DESTROYED"); return; }
            try {
                synchronized (LOCK) {
                    Context context = getContext().getApplicationContext();
                    JSONArray previous = NativeTaskStore.setAccount(context, accountId);
                    if (previous != null) {
                        // The owner reset is persisted before cancelling alarms. A late worker
                        // can no longer finish, even if its HTTP request was already in flight.
                        cancelAlarms(context, previous);
                        armRecovery(context, 0);
                    }
                    JSObject result = new JSObject();
                    result.put("accountId", accountId);
                    result.put("changed", previous != null);
                    call.resolve(result);
                }
            } catch (Exception ignored) { call.reject("无法确认系统任务所属账号。", "NATIVE_TASK_ACCOUNT"); }
        });
    }

    @PluginMethod public void clearAccount(PluginCall call) {
        final String accountId = call.getData().optString("accountId", null);
        operations.execute(() -> {
            if (disposed) { call.reject("应用页面已关闭。", "NATIVE_TASK_BRIDGE_DESTROYED"); return; }
            try {
                synchronized (LOCK) {
                    Context context = getContext().getApplicationContext();
                    JSONArray previous = NativeTaskStore.clearAccount(context, accountId);
                    if (previous != null) {
                        cancelAlarms(context, previous);
                        armRecovery(context, 0);
                    }
                    JSObject result = new JSObject();
                    result.put("cleared", previous != null);
                    call.resolve(result);
                }
            } catch (Exception ignored) { call.reject("无法清理旧账号系统任务。", "NATIVE_TASK_STORAGE"); }
        });
    }

    @PluginMethod public void sync(PluginCall call) {
        final JSONObject input = call.getData();
        operations.execute(() -> {
            if (disposed) { call.reject("应用页面已关闭。", "NATIVE_TASK_BRIDGE_DESTROYED"); return; }
            try {
                Object revisionValue = input.opt("revision");
                JSONArray tasks = input.optJSONArray("tasks");
                if (!(revisionValue instanceof Number) || tasks == null)
                    throw new IllegalArgumentException("invalid task snapshot");
                long revision = ((Number) revisionValue).longValue();
                double preciseRevision = ((Number) revisionValue).doubleValue();
                if (revision < 0 || preciseRevision != revision || Double.isNaN(preciseRevision)
                    || Double.isInfinite(preciseRevision))
                    throw new IllegalArgumentException("invalid revision");
                boolean hasEnabled = false;
                for (int index = 0; index < tasks.length(); index++) {
                    JSONObject snapshot = tasks.optJSONObject(index);
                    JSONObject schedule = snapshot == null ? null : snapshot.optJSONObject("schedule");
                    if (schedule == null) throw new IllegalArgumentException("missing schedule");
                    if (schedule.optBoolean("enabled")) hasEnabled = true;
                }
                Context context = getContext().getApplicationContext();
                synchronized (LOCK) {
                    NativeTaskStore.assertAccount(context, input.optString("accountId", null));
                    JSONArray previous = NativeTaskStore.getTasks(context);
                    // Native serialization, rather than wall-clock order, owns revisions across restarts.
                    long durableRevision = Math.max(revision, NativeTaskStore.getRevision(context) + 1);
                    NativeTaskStore.sync(context, durableRevision, tasks);
                    cancelAlarms(context, previous);
                    // Persist removals/pauses before rejecting permissions: an old worker must become obsolete.
                    if (hasEnabled && !exactAlarmAllowed(context)) {
                        recordError(context, "EXACT_ALARM_REQUIRED");
                        call.reject("请允许系统的闹钟和提醒权限后重新启用任务。", "EXACT_ALARM_REQUIRED"); return;
                    }
                    if (hasEnabled && !notificationAllowed(context)) {
                        recordError(context, "NOTIFICATION_REQUIRED");
                        call.reject("请允许聊天消息通知后重新启用任务。", "NOTIFICATION_REQUIRED"); return;
                    }
                    reschedule(context);
                    // Syncing configuration is not proof that an alarm or notification worked.
                    // Retain execution/delivery failures until their timestamp can be inspected.
                    call.resolve(status(context));
                }
            } catch (SecurityException ignored) {
                recordError(getContext(), "EXACT_ALARM_REQUIRED");
                call.reject("系统闹钟权限已被关闭，请重新授权。", "EXACT_ALARM_REQUIRED");
            } catch (IllegalArgumentException ignored) {
                call.reject("定时任务配置无效。", "NATIVE_TASK_INVALID");
            } catch (Exception ignored) {
                recordError(getContext(), "SYNC_FAILED");
                call.reject("无法保存或注册系统定时任务。", "NATIVE_TASK_SYNC_FAILED");
            }
        });
    }

    @PluginMethod public void getStatus(PluginCall call) {
        final String accountId = call.getData().optString("accountId", "");
        operations.execute(() -> {
            try {
                synchronized (LOCK) {
                    if (!accountId.isEmpty()) NativeTaskStore.assertAccount(getContext(), accountId);
                    // Permissions may be revoked and restored between JS polls. Re-register durable
                    // alarms even when the JS snapshot fingerprint is unchanged, without asking permission.
                    if (!accountId.isEmpty() && !NativeTaskService.isRunning()) {
                        try { reschedule(getContext()); }
                        catch (Exception ignored) { recordError(getContext(), "RESCHEDULE_FAILED"); }
                    }
                    call.resolve(status(getContext()));
                }
            }
            catch (Exception ignored) { call.reject("无法读取系统定时任务。", "NATIVE_TASK_STORAGE"); }
        });
    }

    @PluginMethod public void drainResults(PluginCall call) {
        final String accountId = call.getData().optString("accountId", null);
        operations.execute(() -> {
            try {
                synchronized (LOCK) {
                    NativeTaskStore.assertAccount(getContext(), accountId);
                    JSObject result = new JSObject();
                    result.put("results", NativeTaskStore.drainResults(getContext()));
                    call.resolve(result);
                }
            } catch (Exception ignored) { call.reject("无法读取定时消息。", "NATIVE_TASK_STORAGE"); }
        });
    }

    @PluginMethod public void ackResults(PluginCall call) {
        final String accountId = call.getData().optString("accountId", null);
        JSONArray ids = call.getData().optJSONArray("ids");
        if (ids == null) { call.reject("确认记录无效。", "NATIVE_TASK_INVALID"); return; }
        operations.execute(() -> {
            try {
                synchronized (LOCK) {
                    NativeTaskStore.assertAccount(getContext(), accountId);
                    NativeTaskStore.ackResults(getContext(), ids);
                }
                call.resolve();
            } catch (Exception ignored) { call.reject("无法确认定时消息。", "NATIVE_TASK_STORAGE"); }
        });
    }

    @PluginMethod public void openAlarmSettings(PluginCall call) {
        if (getActivity() == null) {
            JSObject result = new JSObject();
            result.put("opened", false);
            call.resolve(result);
            return;
        }
        getActivity().runOnUiThread(() -> {
            JSObject result = new JSObject();
            result.put("opened", false);
            if (!disposed && getActivity() != null && !getActivity().isFinishing()) {
                try {
                    Intent settings = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        ? new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + getContext().getPackageName()))
                        : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + getContext().getPackageName()));
                    getActivity().startActivity(settings);
                    result.put("opened", true);
                } catch (Exception ignored) {}
            }
            call.resolve(result);
        });
    }

    @Override protected void handleOnDestroy() {
        disposed = true;
        operations.shutdown();
        // Durable alarms and the independent worker survive closing this bridge.
        super.handleOnDestroy();
    }
}
