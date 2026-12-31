package com.stellatalk.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "BackgroundExecution")
public class BackgroundExecutionPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<PluginCall> pendingStarts = new ArrayList<>();
    private Context applicationContext;
    private boolean disposed;

    private final Runnable startTimeout = () -> {
        if (pendingStarts.isEmpty()) return;
        rejectStarts("后台服务启动超时，请保持应用在前台后重试。", "BACKGROUND_START_TIMEOUT");
        BackgroundExecutionService.requestStop(applicationContext, "start_timeout", false);
    };

    @Override public void load() {
        applicationContext = getContext().getApplicationContext();
        main.post(() -> {
            if (!disposed) BackgroundExecutionService.attach(this);
        });
    }

    private boolean foregroundActivity() {
        return !disposed && getActivity() != null && !getActivity().isFinishing()
            && !getActivity().isDestroyed()
            && getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    boolean canStartForeground() {
        return foregroundActivity();
    }

    private void rejectStarts(String message, String code) {
        main.removeCallbacks(startTimeout);
        List<PluginCall> calls = new ArrayList<>(pendingStarts);
        pendingStarts.clear();
        for (PluginCall call : calls) call.reject(message, code);
    }

    void serviceStateChanged() {
        if (disposed) return;
        JSObject value = BackgroundExecutionService.status(applicationContext);
        notifyListeners("stateChanged", value);
        if (pendingStarts.isEmpty()) return;
        if (value.optBoolean("running")) {
            main.removeCallbacks(startTimeout);
            List<PluginCall> calls = new ArrayList<>(pendingStarts);
            pendingStarts.clear();
            for (PluginCall call : calls) call.resolve(value);
        } else if (!BackgroundExecutionService.isStarting()) {
            rejectStarts("后台服务未能运行，请检查通知权限并在应用前台重试。", "BACKGROUND_START_FAILED");
        }
    }

    void serviceTick(long timestamp) {
        if (disposed) return;
        JSObject event = new JSObject();
        event.put("timestamp", timestamp);
        notifyListeners("tick", event);
    }

    @PluginMethod public void getStatus(PluginCall call) {
        main.post(() -> {
            if (disposed) { call.reject("应用页面已关闭。", "BACKGROUND_BRIDGE_DESTROYED"); return; }
            try { BackgroundExecutionService.ensureChannel(applicationContext); }
            catch (Exception ignored) {}
            call.resolve(BackgroundExecutionService.status(applicationContext));
        });
    }

    @PluginMethod public void start(PluginCall call) {
        main.post(() -> {
            if (!foregroundActivity()) {
                call.reject("请先将应用切回前台，再启用后台定时会话。", "BACKGROUND_FOREGROUND_REQUIRED");
                return;
            }
            try {
                JSObject value = BackgroundExecutionService.status(applicationContext);
                // A queued automatic resume must not undo a newer notification/settings stop.
                if (Boolean.TRUE.equals(call.getBoolean("resumeOnly", false))
                    && !value.optBoolean("enabled")) {
                    call.resolve(value);
                    return;
                }
                BackgroundExecutionService.attach(this);
                BackgroundExecutionService.ensureChannel(applicationContext);
                if (!BackgroundExecutionService.notificationsAllowed(applicationContext)) {
                    call.reject("请允许系统通知并启用后台定时会话通知频道。", "BACKGROUND_NOTIFICATION_REQUIRED");
                    return;
                }
                value = BackgroundExecutionService.status(applicationContext);
                if (value.optBoolean("running")) { call.resolve(value); return; }
                pendingStarts.add(call);
                BackgroundExecutionService.requestStart(applicationContext);
                main.removeCallbacks(startTimeout);
                main.postDelayed(startTimeout, 10000);
            } catch (Exception ignored) {
                rejectStarts("后台服务启动失败，请检查系统限制并在应用前台重试。", "BACKGROUND_START_FAILED");
            }
        });
    }

    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> {
            if (disposed) { call.reject("应用页面已关闭。", "BACKGROUND_BRIDGE_DESTROYED"); return; }
            BackgroundExecutionService.requestStop(applicationContext, "user_stopped", true);
            call.resolve(BackgroundExecutionService.status(applicationContext));
        });
    }

    @PluginMethod public void acknowledge(PluginCall call) {
        main.post(() -> {
            if (disposed) { call.reject("应用页面已关闭。", "BACKGROUND_BRIDGE_DESTROYED"); return; }
            Long timestamp = null;
            if (call.getData().has("timestamp")) {
                Object value = call.getData().opt("timestamp");
                if (!(value instanceof Number)
                    || Double.isNaN(((Number) value).doubleValue())
                    || Double.isInfinite(((Number) value).doubleValue())) {
                    call.reject("后台心跳时间无效。", "BACKGROUND_INVALID_HEARTBEAT");
                    return;
                }
                timestamp = ((Number) value).longValue();
            }
            BackgroundExecutionService.acknowledge(applicationContext, timestamp);
            call.resolve(BackgroundExecutionService.status(applicationContext));
        });
    }

    @PluginMethod public void openBatterySettings(PluginCall call) {
        openSettings(call, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    }

    @PluginMethod public void openAppSettings(PluginCall call) {
        openSettings(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName())));
    }

    private void openSettings(PluginCall call, Intent intent) {
        main.post(() -> {
            JSObject result = new JSObject();
            result.put("opened", false);
            if (!disposed && foregroundActivity()) {
                try { getActivity().startActivity(intent); result.put("opened", true); }
                catch (Exception ignored) {}
            }
            call.resolve(result);
        });
    }

    @Override protected void handleOnResume() {
        main.post(() -> {
            if (disposed) return;
            BackgroundExecutionService.attach(this);
            serviceStateChanged();
        });
    }

    @Override protected void handleOnDestroy() {
        disposed = true;
        main.removeCallbacks(startTimeout);
        rejectStarts("应用页面已关闭，后台执行已停止。", "BACKGROUND_BRIDGE_DESTROYED");
        BackgroundExecutionService.detach(this, applicationContext);
        main.removeCallbacksAndMessages(null);
        super.handleOnDestroy();
    }
}
