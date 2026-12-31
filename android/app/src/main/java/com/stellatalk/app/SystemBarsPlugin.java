package com.stellatalk.app;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewParent;
import android.view.Window;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemBars")
public class SystemBarsPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private int backgroundColor = Color.WHITE;
    private boolean darkIcons = true;
    private volatile boolean disposed;

    @Override public void load() {
        restoreStyle();
    }

    @PluginMethod public void setStyle(PluginCall call) {
        Object colorValue = call.getData().opt("backgroundColor");
        Object iconsValue = call.getData().opt("darkIcons");
        if (!(colorValue instanceof String)
            || !((String) colorValue).matches("#[0-9a-fA-F]{6}")
            || !(iconsValue instanceof Boolean)) {
            call.reject("状态栏样式参数无效。", "SYSTEM_BARS_INVALID_STYLE");
            return;
        }
        final int requestedColor = Color.parseColor((String) colorValue);
        final boolean requestedDarkIcons = (Boolean) iconsValue;
        main.post(() -> {
            try {
                if (!applyStyle(requestedColor, requestedDarkIcons)) {
                    call.reject("应用页面已关闭，无法更新状态栏。", "SYSTEM_BARS_UNAVAILABLE");
                    return;
                }
                backgroundColor = requestedColor;
                darkIcons = requestedDarkIcons;
                call.resolve();
            } catch (RuntimeException ignored) {
                call.reject("状态栏样式更新失败。", "SYSTEM_BARS_UPDATE_FAILED");
            }
        });
    }

    private boolean applyStyle(int color, boolean useDarkIcons) {
        if (disposed || getBridge() == null) return false;
        AppCompatActivity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()
            || getBridge().getWebView() == null) return false;
        Window window = activity.getWindow();
        if (window == null) return false;

        // Capacitor's edge-to-edge margins expose this native surface on Android 15+.
        ViewParent parent = getBridge().getWebView().getParent();
        if (parent instanceof View) ((View) parent).setBackgroundColor(color);
        window.setBackgroundDrawable(new ColorDrawable(color));
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(color);
        }
        WindowCompat.getInsetsController(window, window.getDecorView())
            .setAppearanceLightStatusBars(useDarkIcons);
        return true;
    }

    private void restoreStyle() {
        main.post(() -> {
            try {
                applyStyle(backgroundColor, darkIcons);
            } catch (RuntimeException ignored) {
                // A later resume or theme update can retry once the window is ready.
            }
        });
    }

    @Override protected void handleOnResume() {
        super.handleOnResume();
        restoreStyle();
    }

    @Override protected void handleOnDestroy() {
        disposed = true;
        super.handleOnDestroy();
    }
}
