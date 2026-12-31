package com.stellatalk.app;

import com.getcapacitor.BridgeActivity;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    private static final int TABLET_SMALLEST_WIDTH_DP = 600;
    private int originalRequestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        ProactiveInboxPlugin.foreground = true;
        MomentsInboxPlugin.foreground = true;
        registerPlugin(SecureCredentialsPlugin.class);
        registerPlugin(TaskNotificationsPlugin.class);
        registerPlugin(ProactiveInboxPlugin.class);
        registerPlugin(MomentsInboxPlugin.class);
        registerPlugin(NativeTaskSchedulerPlugin.class);
        registerPlugin(BackgroundExecutionPlugin.class);
        registerPlugin(GlmHttpPlugin.class);
        registerPlugin(SharedImagesPlugin.class);
        registerPlugin(DshHostPlugin.class);
        registerPlugin(SystemBarsPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
            getBridge().getWebView().getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }
        originalRequestedOrientation = getRequestedOrientation();
        applyDeviceOrientationPolicy(getResources().getConfiguration());
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyDeviceOrientationPolicy(newConfig);
    }

    private void applyDeviceOrientationPolicy(Configuration configuration) {
        // The smallest width stays stable during ordinary rotation, but changes
        // when a foldable moves between a phone-sized and tablet-sized display.
        int smallestWidth = configuration.smallestScreenWidthDp;
        if (smallestWidth <= 0) return;
        int orientation = smallestWidth < TABLET_SMALLEST_WIDTH_DP
                ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                : originalRequestedOrientation;
        if (getRequestedOrientation() != orientation) {
            setRequestedOrientation(orientation);
        }
    }

    @Override
    public void onStart() {
        ProactiveInboxPlugin.foreground = true;
        MomentsInboxPlugin.foreground = true;
        super.onStart();
    }

    @Override
    public void onStop() {
        ProactiveInboxPlugin.foreground = false;
        MomentsInboxPlugin.foreground = false;
        super.onStop();
    }

    @Override
    public void onDestroy() {
        BackgroundExecutionService.stopForLifecycle(getApplicationContext(), "activity_destroyed");
        super.onDestroy();
    }

    @Override
    public void onDetachedFromWindow() {
        BackgroundExecutionService.stopForLifecycle(getApplicationContext(), "bridge_detached");
        super.onDetachedFromWindow();
    }
}
