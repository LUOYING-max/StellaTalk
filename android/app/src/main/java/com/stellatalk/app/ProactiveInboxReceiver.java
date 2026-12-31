package com.stellatalk.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Restores the durable inbox poll without starting the Activity or WebView. */
public class ProactiveInboxReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !supported(intent.getAction())) return;
        try {
            ProactiveInboxPlugin.ensureScheduled(context);
            ProactiveInboxPlugin.recordStatus(context, "lastRestoreAt", null);
        } catch (RuntimeException ignored) {
            ProactiveInboxPlugin.recordStatus(context, "lastErrorAt", "RESTORE_FAILED");
        }
    }

    private static boolean supported(String action) {
        return Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || Intent.ACTION_TIME_CHANGED.equals(action)
            || Intent.ACTION_TIMEZONE_CHANGED.equals(action);
    }
}
