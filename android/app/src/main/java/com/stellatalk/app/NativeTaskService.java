package com.stellatalk.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/** Short-lived, serial AI worker. No persistent idle service or fake scheduled-message notification. */
public class NativeTaskService extends Service {
    private static final String CHANNEL_ID = "stellatalk-native-task-execution-v1";
    private static final int NOTIFICATION_ID = 1398030898;
    static final long MAX_EXECUTION_MS = 8 * 60 * 1000;
    private static volatile boolean running;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicInteger pending = new AtomicInteger();
    private volatile boolean stopping;
    private boolean foreground;
    private boolean recovered;
    private PowerManager.WakeLock wakeLock;

    static boolean isRunning() { return running; }

    private final Runnable deadline = () -> stopWorker("EXECUTION_TIMEOUT", true);

    @Override public void onCreate() {
        super.onCreate();
        running = true;
    }

    private void enterForeground() {
        if (foreground) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager != null
            && manager.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID,
                "定时消息生成", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("仅在系统到期执行 AI 定时消息期间显示，完成后自动移除");
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_stellatalk)
            .setContentTitle("正在生成定时消息")
            .setContentText("完成后将发送聊天消息通知")
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setSilent(true).setOnlyAlertOnce(true).setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
        if (Build.VERSION.SDK_INT >= 34)
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTIFICATION_ID, notification);
        foreground = true;
        PowerManager managerPower = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (managerPower == null) throw new IllegalStateException("power manager unavailable");
        wakeLock = managerPower.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StellaTalk:NativeTask");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(MAX_EXECUTION_MS);
        main.postDelayed(deadline, MAX_EXECUTION_MS);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !NativeTaskSchedulerPlugin.ACTION_DUE.equals(intent.getAction()) || stopping) {
            if (pending.get() == 0) stopSelf();
            return START_NOT_STICKY;
        }
        try {
            // Promote immediately, before storage or network work, as required by Android.
            enterForeground();
            if (!NativeTaskSchedulerPlugin.exactAlarmAllowed(this)
                || !NativeTaskSchedulerPlugin.notificationAllowed(this)) {
                stopWorker("PERMISSION_REQUIRED", false);
                return START_NOT_STICKY;
            }
            String id = intent.getStringExtra(NativeTaskSchedulerPlugin.EXTRA_TASK_ID);
            long occurrence = intent.getLongExtra(NativeTaskSchedulerPlugin.EXTRA_OCCURRENCE, -1);
            if (id == null || occurrence < 0) {
                if (pending.get() == 0) stopWorker(null, false);
                return START_NOT_STICKY;
            }
            // Queueing behind another AI request is not a missed system alarm.
            long deliveredAt = intent.getLongExtra(NativeTaskSchedulerPlugin.EXTRA_DELIVERED_AT,
                System.currentTimeMillis());
            pending.incrementAndGet();
            worker.execute(() -> {
                try { execute(id, occurrence, deliveredAt); }
                finally {
                    main.post(() -> {
                        if (pending.decrementAndGet() == 0 && !stopping) stopWorker(null, false);
                    });
                }
            });
        } catch (RuntimeException ignored) { stopWorker("TASK_START_FAILED", true); }
        return START_NOT_STICKY;
    }

    private void execute(String id, long occurrence, long deliveredAt) {
        String runId = UUID.randomUUID().toString();
        JSONObject snapshot = null;
        try {
            synchronized (NativeTaskSchedulerPlugin.LOCK) {
                if (stopping) return;
                // The first worker of a new process recovers old, unknown attempts without sending again.
                if (!recovered) { NativeTaskStore.recoverInterrupted(this); recovered = true; }
                JSONArray tasks = NativeTaskStore.getTasks(this);
                JSONObject currentSchedule = null;
                for (int index = 0; index < tasks.length(); index++) {
                    JSONObject task = tasks.optJSONObject(index);
                    JSONObject candidate = task == null ? null : task.optJSONObject("schedule");
                    if (candidate != null && id.equals(candidate.optString("id"))) { currentSchedule = candidate; break; }
                }
                // A cancelled or superseded alarm cannot claim a newer configuration or cursor.
                if (currentSchedule == null || !currentSchedule.optBoolean("enabled")
                    || currentSchedule.optLong("nextRunAt") != occurrence) return;
                if (deliveredAt - occurrence > 60000
                    && "latest".equals(currentSchedule.optString("missedPolicy")))
                    occurrence = NativeTaskStore.latestOccurrence(currentSchedule, deliveredAt);
                snapshot = NativeTaskStore.claim(this, id, occurrence, runId, deliveredAt);
                // Register before the provider request: START_NOT_STICKY workers can disappear
                // without onDestroy, so their consumed alarm needs an independent recovery wakeup.
                if (snapshot != null) {
                    NativeTaskSchedulerPlugin.recordStage(this, "lastStartedAt");
                    try { NativeTaskSchedulerPlugin.scheduleRecovery(this); }
                    catch (Exception ignored) { NativeTaskSchedulerPlugin.recordError(this, "RECOVERY_SCHEDULE_FAILED"); }
                }
            }
            if (snapshot == null || stopping) return;
            JSONObject schedule = snapshot.getJSONObject("schedule");
            long now = System.currentTimeMillis();
            JSONObject result;
            if (deliveredAt - occurrence > 60000 && "skip".equals(schedule.optString("missedPolicy")))
                result = skipped(snapshot, runId, occurrence, now);
            else result = NativeTaskRunner.run(this, snapshot, runId);
            result.put("nextRunAt", "once".equals(schedule.optString("scheduleType"))
                ? schedule.optLong("nextRunAt") : NativeTaskStore.nextOccurrence(schedule, System.currentTimeMillis()));
            result.put("enabled", !"once".equals(schedule.optString("scheduleType")));
            boolean accepted;
            synchronized (NativeTaskSchedulerPlugin.LOCK) {
                if (stopping) return;
                accepted = NativeTaskStore.finish(this, runId, result);
                if (accepted) {
                    NativeTaskSchedulerPlugin.recordStage(this, "lastCompletedAt");
                    JSONObject run = result.optJSONObject("run");
                    if (run != null && !"success".equals(run.optString("status")))
                        NativeTaskSchedulerPlugin.recordError(this, run.optString("errorCode", "TASK_EXECUTION_FAILED"));
                }
                // A completed pause/delete sync cannot race a late notification from its old worker.
                if (accepted && !stopping && schedule.optBoolean("notificationEnabled")) notifyResult(snapshot, result);
                // A future alarm registration failure must never hide an already-completed reply.
                try { NativeTaskSchedulerPlugin.reschedule(this); }
                catch (Exception ignored) { NativeTaskSchedulerPlugin.recordError(this, "RESCHEDULE_FAILED"); }
            }
        } catch (Exception ignored) {
            NativeTaskSchedulerPlugin.recordError(this, "TASK_EXECUTION_FAILED");
            // A request may already have reached the provider. Never automatically resend an unknown attempt.
            try {
                synchronized (NativeTaskSchedulerPlugin.LOCK) {
                    if (!stopping) {
                        NativeTaskStore.recoverInterrupted(this);
                        NativeTaskSchedulerPlugin.reschedule(this);
                    }
                }
            } catch (Exception ignoredRecovery) {}
        }
    }

    private static JSONObject skipped(JSONObject snapshot, String runId, long occurrence, long now)
        throws Exception {
        JSONObject schedule = snapshot.getJSONObject("schedule");
        JSONObject conversation = snapshot.getJSONObject("conversation");
        JSONObject run = new JSONObject().put("id", runId).put("scheduleId", schedule.getString("id"))
            .put("scheduledFor", occurrence).put("status", "skipped").put("startedAt", now)
            .put("finishedAt", now).put("leaseExpiresAt", 0).put("errorCode", "MISSED")
            .put("errorMessage", "系统未在计划时间唤醒，已按设置跳过。")
            .put("conversationId", conversation.getString("id"));
        return new JSONObject().put("id", runId).put("scheduleId", schedule.getString("id"))
            .put("scheduleUpdatedAt", schedule.optLong("updatedAt")).put("scheduledFor", occurrence)
            .put("conversation", conversation).put("messages", new JSONArray()).put("run", run);
    }

    private void notifyResult(JSONObject snapshot, JSONObject result) {
        JSONArray messages = result.optJSONArray("notificationMessages");
        JSONArray personas = snapshot.optJSONArray("personas");
        JSONObject conversation = result.optJSONObject("conversation");
        int replyCount = 0;
        if (messages != null && conversation != null) for (int index = 0; index < messages.length(); index++) {
            JSONObject message = messages.optJSONObject(index);
            if (message == null || !"assistant".equals(message.optString("senderType"))
                || !"sent".equals(message.optString("status"))) continue;
            String body = message.optString("content").trim();
            if (body.isEmpty()) continue;
            String name = "樱绊";
            String avatar = "✦";
            if (personas != null) {
                for (int personIndex = 0; personIndex < personas.length(); personIndex++) {
                    JSONObject person = personas.optJSONObject(personIndex);
                    if (person != null && person.optString("id").equals(message.optString("senderPersonaId"))) {
                        name = person.optString("name", name);
                        avatar = person.optString("avatar", avatar);
                        break;
                    }
                }
            }
            String group = "group".equals(conversation.optString("kind"))
                ? conversation.optString("title") : "";
            int notificationId = (result.optString("id") + ":" + message.optString("id")).hashCode() & 0x7fffffff;
            if (notificationId == 0) notificationId = 1;
            replyCount++;
            final int messageNotificationId = notificationId;
            final String senderName = name, senderAvatar = avatar;
            recordDelivery(() -> TaskNotificationsPlugin.postMessage(this, messageNotificationId, senderName,
                body, senderAvatar, group, conversation.optString("id")));
        }
        JSONObject run = result.optJSONObject("run");
        if (run != null && !"success".equals(run.optString("status"))) {
            String taskName = snapshot.optJSONObject("schedule").optString("name", "定时任务");
            String title = "skipped".equals(run.optString("status")) ? "定时任务已跳过" : "定时任务执行失败";
            String detail = run.optString("errorMessage", "请打开任务运行记录查看详情。");
            if (replyCount > 0) detail = "部分 AI 已回复。" + detail;
            int notificationId = (result.optString("id") + ":status").hashCode() & 0x7fffffff;
            final int statusNotificationId = notificationId == 0 ? 1 : notificationId;
            final String statusDetail = taskName + "：" + detail;
            recordDelivery(() -> TaskNotificationsPlugin.postTaskStatus(this, statusNotificationId,
                title, statusDetail, conversation == null ? "" : conversation.optString("id")));
        }
    }

    private interface Delivery { boolean post(); }

    private void recordDelivery(Delivery delivery) {
        if (stopping || Thread.currentThread().isInterrupted() || TaskNotificationsPlugin.isApplicationVisible()) return;
        boolean posted = delivery.post();
        // Retry only notification delivery, never the AI request. Keep notification-only text
        // in memory, including when chat history is disabled; do not persist a second outbox.
        if (!posted && !stopping && !TaskNotificationsPlugin.isApplicationVisible() && TaskNotificationsPlugin.canPostMessages(this)) posted = delivery.post();
        if (!posted && TaskNotificationsPlugin.isApplicationVisible()) return;
        if (posted) NativeTaskSchedulerPlugin.recordStage(this, "lastNotificationAt");
        else NativeTaskSchedulerPlugin.recordError(this, "NOTIFICATION_DELIVERY_FAILED");
    }

    private void stopWorker(String error, boolean interrupt) {
        if (stopping) return;
        stopping = true;
        if (error != null) NativeTaskSchedulerPlugin.recordError(this, error);
        main.removeCallbacks(deadline);
        if (interrupt) { NativeTaskRunner.cancelAll(); worker.shutdownNow(); }
        else worker.shutdown();
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); }
        catch (Exception ignored) {}
        wakeLock = null;
        if (foreground) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
            foreground = false;
        }
        running = false;
        stopSelf();
    }

    @Override public void onDestroy() {
        stopWorker("WORKER_DESTROYED", true);
        NativeTaskRunner.cancelAll();
        worker.shutdownNow();
        running = false;
        // Recovery is local bookkeeping only: it must never restart a request from an unknown attempt.
        try {
            synchronized (NativeTaskSchedulerPlugin.LOCK) {
                NativeTaskStore.recoverInterrupted(this);
                // Alarms already delivered for queued (unclaimed) tasks need a new system wakeup.
                NativeTaskSchedulerPlugin.reschedule(this);
            }
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override public void onTimeout(int startId) { stopWorker("SYSTEM_TIMEOUT", true); }
    @Override public void onTimeout(int startId, int type) { stopWorker("SYSTEM_TIMEOUT", true); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
