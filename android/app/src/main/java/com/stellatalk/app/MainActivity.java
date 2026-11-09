package com.stellatalk.app;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureCredentialsPlugin.class);
        registerPlugin(TaskNotificationsPlugin.class);
        registerPlugin(ProactiveInboxPlugin.class);
        registerPlugin(NativeTaskSchedulerPlugin.class);
        registerPlugin(BackgroundExecutionPlugin.class);
        registerPlugin(GlmHttpPlugin.class);
        registerPlugin(SharedImagesPlugin.class);
        registerPlugin(ComputerBridgePlugin.class);
        registerPlugin(SystemBarsPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        ProactiveInboxPlugin.foreground = true;
    }

    @Override
    public void onStop() {
        ProactiveInboxPlugin.foreground = false;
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
