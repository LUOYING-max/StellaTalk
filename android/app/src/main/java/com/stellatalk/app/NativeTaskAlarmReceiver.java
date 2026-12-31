package com.stellatalk.app;

import android.app.AlarmManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** System delivery entry point; never launches an Activity or relies on the Capacitor bridge. */
public class NativeTaskAlarmReceiver extends BroadcastReceiver {
    private static final ExecutorService RESTORES = Executors.newSingleThreadExecutor();

    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        Context app = context.getApplicationContext();
        String action = intent.getAction();
        if (NativeTaskSchedulerPlugin.ACTION_DUE.equals(action)) {
            String id = intent.getStringExtra(NativeTaskSchedulerPlugin.EXTRA_TASK_ID);
            long occurrence = intent.getLongExtra(NativeTaskSchedulerPlugin.EXTRA_OCCURRENCE, -1);
            if (id == null || id.isEmpty() || id.length() > 300 || occurrence < 0) return;
            long deliveredAt = System.currentTimeMillis();
            NativeTaskSchedulerPlugin.recordStage(app, "lastAlarmAt");
            if (!NativeTaskSchedulerPlugin.exactAlarmAllowed(app)
                || !NativeTaskSchedulerPlugin.notificationAllowed(app)) {
                NativeTaskSchedulerPlugin.recordError(app, "PERMISSION_REQUIRED");
                return;
            }
            try {
                // The system already consumed the due alarm. Protect even a rejected service
                // start or process death before its first durable claim, without needing a page.
                try {
                    NativeTaskSchedulerPlugin.armRecovery(app,
                        deliveredAt + NativeTaskService.MAX_EXECUTION_MS + 60000);
                } catch (RuntimeException ignored) {
                    // Recovery registration must not suppress the alarm Android already delivered.
                    NativeTaskSchedulerPlugin.recordError(app, "RECOVERY_SCHEDULE_FAILED");
                }
                ContextCompat.startForegroundService(app, new Intent(app, NativeTaskService.class)
                    .setAction(NativeTaskSchedulerPlugin.ACTION_DUE)
                    .putExtra(NativeTaskSchedulerPlugin.EXTRA_TASK_ID, id)
                    .putExtra(NativeTaskSchedulerPlugin.EXTRA_OCCURRENCE, occurrence)
                    .putExtra(NativeTaskSchedulerPlugin.EXTRA_DELIVERED_AT, deliveredAt));
            } catch (RuntimeException ignored) {
                NativeTaskSchedulerPlugin.recordError(app, "TASK_START_FAILED");
            }
            return;
        }
        if (!NativeTaskSchedulerPlugin.ACTION_RECOVER.equals(action)
            && !Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_TIME_CHANGED.equals(action)
            && !Intent.ACTION_TIMEZONE_CHANGED.equals(action)
            && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            && !AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) return;
        PendingResult pending = goAsync();
        RESTORES.execute(() -> {
            try {
                synchronized (NativeTaskSchedulerPlugin.LOCK) {
                    if (!NativeTaskService.isRunning()) NativeTaskStore.recoverInterrupted(app);
                    NativeTaskSchedulerPlugin.reschedule(app);
                }
            } catch (Exception ignored) { NativeTaskSchedulerPlugin.recordError(app, "RESTORE_FAILED"); }
            finally { pending.finish(); }
        });
    }
}
