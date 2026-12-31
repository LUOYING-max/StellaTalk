package com.stellatalk.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import java.lang.ref.WeakReference;

/** User-enabled foreground execution support. This is not a headless AI worker. */
public class BackgroundExecutionService extends Service {
    static final String CHANNEL_ID = "stellatalk-background-execution-v1";
    private static final String PREFERENCES = "stellatalk_background_execution";
    private static final String ACTION_START = "com.stellatalk.app.BACKGROUND_START";
    private static final String ACTION_STOP = "com.stellatalk.app.BACKGROUND_STOP";
    private static final String START_TOKEN = "startToken";
    private static final int NOTIFICATION_ID = 1398030897;
    private static final long TICK_MS = 15000;
    private static final long HEARTBEAT_TIMEOUT_MS = 90000;
    private static final long WAKE_LOCK_TIMEOUT_MS = 120000;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static WeakReference<BackgroundExecutionService> instance = new WeakReference<>(null);
    private static WeakReference<BackgroundExecutionPlugin> plugin = new WeakReference<>(null);
    private static volatile boolean running;
    private static volatile boolean starting;
    private static long startToken;
    private static Context queuedStartContext;
    private static long queuedStartToken;

    private PowerManager.WakeLock wakeLock;
    private long heartbeatElapsed;
    private long lastTickAt;
    private long acknowledgedTickAt;
    private boolean stopping;

    private final Runnable heartbeatWatchdog = new Runnable() {
        @Override public void run() {
            if (!running || stopping) return;
            long remaining = HEARTBEAT_TIMEOUT_MS - (SystemClock.elapsedRealtime() - heartbeatElapsed);
            if (remaining <= 0) finish("heartbeat_timeout", false);
            else MAIN.postDelayed(this, remaining);
        }
    };

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    static void attach(BackgroundExecutionPlugin listener) {
        plugin = new WeakReference<>(listener);
    }

    static void detach(BackgroundExecutionPlugin listener, Context context) {
        if (plugin.get() != listener) return;
        plugin.clear();
        stopForLifecycle(context, "bridge_destroyed");
    }

    static boolean isStarting() {
        return starting;
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) throw new IllegalStateException("notification manager unavailable");
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "聊天后台保活", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("用户启用本机 AI 定时会话时持续显示；可随时停止后台运行");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    static boolean notificationsAllowed(Context context) {
        try {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager manager = context.getSystemService(NotificationManager.class);
                NotificationChannel channel = manager == null ? null : manager.getNotificationChannel(CHANNEL_ID);
                return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    static JSObject status(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences stored = preferences(app);
        boolean batteryIgnored = false;
        try {
            PowerManager manager = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            batteryIgnored = manager != null && manager.isIgnoringBatteryOptimizations(app.getPackageName());
        } catch (Exception ignored) {}
        JSObject result = new JSObject();
        result.put("supported", true);
        result.put("enabled", stored.getBoolean("enabled", false));
        result.put("running", running && instance.get() != null);
        result.put("batteryOptimizationsIgnored", batteryIgnored);
        result.put("notificationAllowed", notificationsAllowed(app));
        result.put("lastHeartbeatAt", stored.getLong("lastHeartbeatAt", 0));
        String reason = stored.getString("lastStopReason", null);
        if (reason != null && !reason.isEmpty()) result.put("lastStopReason", reason);
        return result;
    }

    /** Called only after the plugin verifies that its Activity is resumed. */
    static void requestStart(Context context) {
        Context app = context.getApplicationContext();
        ensureChannel(app);
        if (!notificationsAllowed(app)) throw new SecurityException("notification permission required");
        if (running || starting) return;
        starting = true;
        long token = ++startToken;
        BackgroundExecutionService service = instance.get();
        if (service != null && service.stopping) {
            // Let the old Service finish destruction before requesting another instance.
            queuedStartContext = app;
            queuedStartToken = token;
            return;
        }
        launchStart(app, token);
    }

    private static void launchStart(Context app, long token) {
        if (!starting || token != startToken) return;
        Intent intent = new Intent(app, BackgroundExecutionService.class)
            .setAction(ACTION_START).putExtra(START_TOKEN, token);
        try {
            ContextCompat.startForegroundService(app, intent);
        } catch (RuntimeException error) {
            starting = false;
            preferences(app).edit().putString("lastStopReason", "start_failed").apply();
            dispatchState();
            throw error;
        }
    }

    /** Runs on the main thread; stopping the user toggle also clears the preference. */
    static void requestStop(Context context, String reason, boolean clearEnabled) {
        Context app = context.getApplicationContext();
        ++startToken;
        starting = false;
        queuedStartContext = null;
        SharedPreferences.Editor editor = preferences(app).edit().putString("lastStopReason", reason);
        if (clearEnabled) editor.putBoolean("enabled", false);
        editor.apply();
        BackgroundExecutionService service = instance.get();
        if (service != null) service.finish(reason, clearEnabled);
        else {
            running = false;
            app.stopService(new Intent(app, BackgroundExecutionService.class));
            dispatchState();
        }
    }

    static void stopForLifecycle(Context context, String reason) {
        Context app = context.getApplicationContext();
        Runnable stop = () -> {
            if (running || starting || instance.get() != null) requestStop(app, reason, false);
        };
        if (Looper.myLooper() == Looper.getMainLooper()) stop.run();
        else MAIN.post(stop);
    }

    static void acknowledge(Context context, Long timestamp) {
        BackgroundExecutionService service = instance.get();
        if (service == null || !running || service.stopping) return;
        long now = SystemClock.elapsedRealtime();
        if (now - service.heartbeatElapsed >= HEARTBEAT_TIMEOUT_MS) {
            service.finish("heartbeat_timeout", false);
            return;
        }
        long tick = timestamp == null ? service.lastTickAt : timestamp;
        // Do not let duplicate/replayed or future tick acknowledgements keep a dead page alive.
        if (tick <= service.acknowledgedTickAt || tick > service.lastTickAt
            || tick < service.lastTickAt - HEARTBEAT_TIMEOUT_MS) return;
        service.acknowledgedTickAt = tick;
        service.heartbeatElapsed = now;
        MAIN.removeCallbacks(service.heartbeatWatchdog);
        MAIN.postDelayed(service.heartbeatWatchdog, HEARTBEAT_TIMEOUT_MS);
        preferences(context).edit().putLong("lastHeartbeatAt", System.currentTimeMillis()).apply();
        dispatchState();
    }

    private static void dispatchState() {
        BackgroundExecutionPlugin listener = plugin.get();
        if (listener != null) listener.serviceStateChanged();
    }

    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (!running || stopping) return;
            if (plugin.get() == null) { finish("bridge_destroyed", false); return; }
            if (!notificationsAllowed(BackgroundExecutionService.this)) {
                finish("notification_unavailable", false);
                return;
            }
            if (SystemClock.elapsedRealtime() - heartbeatElapsed >= HEARTBEAT_TIMEOUT_MS) {
                finish("heartbeat_timeout", false);
                return;
            }
            try {
                refreshWakeLock();
                // Tokens are monotonic; wall-clock changes must not invalidate later acknowledgements.
                lastTickAt = SystemClock.elapsedRealtime();
                BackgroundExecutionPlugin listener = plugin.get();
                if (listener != null) listener.serviceTick(lastTickAt);
                MAIN.postDelayed(this, TICK_MS);
            } catch (Exception ignored) {
                finish("wake_lock_failed", false);
            }
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        instance = new WeakReference<>(this);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            requestStop(this, "user_stopped", true);
            return START_NOT_STICKY;
        }
        if (intent == null || !ACTION_START.equals(intent.getAction()) || !starting
            || intent.getLongExtra(START_TOKEN, -1) != startToken) {
            // A cancelled start can arrive before a newer valid one. Do not cancel that newer request.
            if (!running && !starting && !stopping) finish("start_cancelled", false);
            return START_NOT_STICKY;
        }
        try {
            BackgroundExecutionPlugin listener = plugin.get();
            if (listener == null) { finish("bridge_destroyed", false); return START_NOT_STICKY; }
            if (!listener.canStartForeground()) { finish("foreground_required", false); return START_NOT_STICKY; }
            ensureChannel(this);
            if (!notificationsAllowed(this)) { finish("notification_unavailable", false); return START_NOT_STICKY; }
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= 34)
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTIFICATION_ID, notification);
            PowerManager manager = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (manager == null) throw new IllegalStateException("power manager unavailable");
            wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StellaTalk:BackgroundExecution");
            wakeLock.setReferenceCounted(false);
            refreshWakeLock();
            stopping = false;
            heartbeatElapsed = SystemClock.elapsedRealtime();
            lastTickAt = 0;
            acknowledgedTickAt = 0;
            running = true;
            starting = false;
            preferences(this).edit().putBoolean("enabled", true).putLong("lastHeartbeatAt", 0)
                .remove("lastStopReason").apply();
            dispatchState();
            MAIN.removeCallbacks(ticker);
            MAIN.removeCallbacks(heartbeatWatchdog);
            MAIN.postDelayed(heartbeatWatchdog, HEARTBEAT_TIMEOUT_MS);
            MAIN.post(ticker);
        } catch (Exception ignored) {
            finish("start_failed", false);
        }
        return START_NOT_STICKY;
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openApp = PendingIntent.getActivity(this, NOTIFICATION_ID, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, NOTIFICATION_ID + 1,
            new Intent(this, BackgroundExecutionService.class).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_stellatalk)
            .setContentTitle("樱绊聊天后台保活")
            .setContentText("正在维持当前聊天，点击打开应用或停止聊天保活")
            .setContentIntent(openApp)
            .addAction(android.R.drawable.ic_media_pause, "停止后台运行", stop)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setOngoing(true).setOnlyAlertOnce(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    private void refreshWakeLock() {
        if (wakeLock != null) wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
    }

    private void releaseWakeLock() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); }
        catch (Exception ignored) {}
        wakeLock = null;
    }

    private void removeForegroundNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
    }

    private void finish(String reason, boolean clearEnabled) {
        if (stopping) return;
        stopping = true;
        running = false;
        starting = false;
        ++startToken;
        MAIN.removeCallbacks(ticker);
        MAIN.removeCallbacks(heartbeatWatchdog);
        releaseWakeLock();
        SharedPreferences.Editor editor = preferences(this).edit().putString("lastStopReason", reason);
        if (clearEnabled) editor.putBoolean("enabled", false);
        editor.apply();
        removeForegroundNotification();
        dispatchState();
        stopSelf();
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        finish("task_removed", false);
        super.onTaskRemoved(rootIntent);
    }

    @Override public void onTimeout(int startId) {
        finish("system_timeout", false);
    }

    @Override public void onTimeout(int startId, int foregroundServiceType) {
        finish("system_timeout", false);
    }

    @Override public void onDestroy() {
        if (!stopping) {
            running = false;
            starting = false;
            ++startToken;
            preferences(this).edit().putString("lastStopReason", "service_destroyed").apply();
        }
        MAIN.removeCallbacks(ticker);
        MAIN.removeCallbacks(heartbeatWatchdog);
        releaseWakeLock();
        removeForegroundNotification();
        if (instance.get() == this) instance.clear();
        dispatchState();
        super.onDestroy();
        Context app = queuedStartContext;
        long token = queuedStartToken;
        queuedStartContext = null;
        if (app != null && starting && token == startToken) {
            MAIN.post(() -> {
                try { launchStart(app, token); }
                catch (RuntimeException ignored) { /* launchStart already reports the failure. */ }
            });
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
