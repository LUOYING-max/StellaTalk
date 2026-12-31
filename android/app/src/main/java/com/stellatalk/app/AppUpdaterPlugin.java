package com.stellatalk.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;

/**
 * Downloads an update APK into app-private external storage and hands it to the
 * system package installer. The web layer only passes the HTTPS URL published by
 * our own release endpoint; signature verification remains Android's job.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final String DEFAULT_FILE_NAME = "Yingban-update.apk";
    private static final long POLL_INTERVAL_MS = 500;

    private final Handler main = new Handler(Looper.getMainLooper());
    private long downloadId = -1;
    private String downloadFileName = DEFAULT_FILE_NAME;
    private int lastPercent = -1;
    private boolean polling;
    private boolean disposed;
    private File pendingInstall;

    private final Runnable pollTask = this::pollDownload;

    @Override
    public void load() {
        disposed = false;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            Context context = getContext();
            PackageManager manager = context.getPackageManager();
            PackageInfo info = manager.getPackageInfo(context.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || manager.canRequestPackageInstalls();
            call.resolve(new JSObject()
                .put("supported", true)
                .put("canInstall", canInstall)
                .put("versionName", info.versionName == null ? "" : info.versionName)
                .put("versionCode", versionCode));
        } catch (PackageManager.NameNotFoundException | RuntimeException unavailable) {
            call.reject("无法读取应用安装信息。", "APP_UPDATER_STATUS_FAILED");
        }
    }

    @PluginMethod
    public void startUpdate(PluginCall call) {
        String url = call.getString("url");
        String version = call.getString("version", "");
        String requestedName = call.getString("fileName", DEFAULT_FILE_NAME);
        if (url == null || !url.startsWith("https://")) {
            call.reject("更新地址不安全，只允许 HTTPS 下载。", "APP_UPDATER_INVALID_URL");
            return;
        }
        String fileName = sanitizeFileName(requestedName);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !getContext().getPackageManager().canRequestPackageInstalls()) {
            JSObject result = new JSObject();
            result.put("state", "permissionRequired");
            call.resolve(result);
            return;
        }
        File directory = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (directory == null) {
            call.reject("设备存储不可用，无法下载更新。", "APP_UPDATER_STORAGE_UNAVAILABLE");
            return;
        }
        cancelActiveDownload();
        // The installer refuses a partially written file, so clear stale copies first.
        File target = new File(directory, fileName);
        if (target.exists() && !target.delete()) {
            call.reject("无法清理旧的更新包，请检查存储空间。", "APP_UPDATER_STORAGE_UNAVAILABLE");
            return;
        }
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setTitle("樱绊" + (version.isEmpty() ? " 新版本" : " " + version));
        request.setDescription("正在下载安装包…");
        request.setMimeType(APK_MIME);
        request.setAllowedOverMetered(true);
        request.setAllowedOverRoaming(false);
        request.setNotificationVisibility(
            DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
        );
        request.setDestinationInExternalFilesDir(
            getContext(),
            Environment.DIRECTORY_DOWNLOADS,
            fileName
        );
        try {
            downloadId = downloadManager().enqueue(request);
        } catch (RuntimeException unavailable) {
            downloadId = -1;
            call.reject("无法开始下载更新。", "APP_UPDATER_DOWNLOAD_FAILED");
            return;
        }
        downloadFileName = fileName;
        lastPercent = -1;
        startPolling();
        JSObject result = new JSObject();
        result.put("state", "downloading");
        call.resolve(result);
    }

    @PluginMethod
    public void cancelUpdate(PluginCall call) {
        cancelActiveDownload();
        call.resolve();
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException unavailable) {
            call.reject(
                "无法打开系统设置，请手动前往「设置 → 应用 → 樱绊 → 安装未知应用」。",
                "APP_UPDATER_SETTINGS_UNAVAILABLE"
            );
        }
    }

    private DownloadManager downloadManager() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    private void startPolling() {
        if (polling) return;
        polling = true;
        main.postDelayed(pollTask, POLL_INTERVAL_MS);
    }

    private void stopPolling() {
        polling = false;
        main.removeCallbacks(pollTask);
    }

    private void cancelActiveDownload() {
        stopPolling();
        if (downloadId >= 0) {
            try {
                downloadManager().remove(downloadId);
            } catch (RuntimeException ignored) {
                // The download may already be finished or removed by the system.
            }
        }
        downloadId = -1;
        lastPercent = -1;
    }

    private void pollDownload() {
        if (disposed || downloadId < 0) return;
        long activeId = downloadId;
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(activeId);
        try (Cursor cursor = downloadManager().query(query)) {
            if (cursor == null || !cursor.moveToFirst()) {
                stopPolling();
                emitFailure("无法读取下载进度，请重试。");
                return;
            }
            int status = cursor.getInt(
                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)
            );
            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                stopPolling();
                finishDownload();
                return;
            }
            if (status == DownloadManager.STATUS_FAILED) {
                int reason = cursor.getInt(
                    cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)
                );
                stopPolling();
                emitFailure("更新包下载失败（错误码 " + reason + "）。");
                return;
            }
            long total = cursor.getLong(
                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
            );
            long downloaded = cursor.getLong(
                cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
            );
            if (total > 0) {
                int percent = (int) Math.min(100, downloaded * 100 / total);
                if (percent != lastPercent) {
                    lastPercent = percent;
                    JSObject event = new JSObject();
                    event.put("percent", percent);
                    notifyListeners("progress", event, false);
                }
            }
            main.postDelayed(pollTask, POLL_INTERVAL_MS);
        } catch (RuntimeException unavailable) {
            stopPolling();
            emitFailure("无法读取下载进度，请重试。");
        }
    }

    private void finishDownload() {
        File directory = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        File file = new File(directory, downloadFileName);
        downloadId = -1;
        if (!isCompleteApk(file)) {
            file.delete();
            emitFailure("下载的安装包不完整，请重新下载。");
            return;
        }
        notifyListeners("completed", new JSObject().put("percent", 100), false);
        // Android 10+ blocks background activity starts; defer to the next resume.
        Activity activity = getActivity();
        boolean foreground = activity != null && !activity.isFinishing()
            && !activity.isDestroyed() && activity.hasWindowFocus();
        if (foreground) {
            pendingInstall = null;
            launchInstaller(file);
        } else {
            pendingInstall = file;
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        File file = pendingInstall;
        if (file == null) return;
        pendingInstall = null;
        if (isCompleteApk(file)) launchInstaller(file);
    }

    private boolean launchInstaller(File file) {
        try {
            Context context = getContext();
            Uri uri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                file
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, APK_MIME);
            intent.addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
            );
            Activity activity = getActivity();
            if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
                activity.startActivity(intent);
            } else {
                context.startActivity(intent);
            }
            return true;
        } catch (RuntimeException unavailable) {
            emitFailure("无法打开系统安装程序，请稍后重试。");
            return false;
        }
    }

    /** An APK is a ZIP archive; reject truncated or HTML error pages before install. */
    private static boolean isCompleteApk(File file) {
        if (file == null || !file.isFile() || file.length() < 1024) return false;
        try (FileInputStream input = new FileInputStream(file)) {
            int a = input.read();
            int b = input.read();
            int c = input.read();
            int d = input.read();
            return a == 'P' && b == 'K' && c == 3 && d == 4;
        } catch (Exception unreadable) {
            return false;
        }
    }

    private void emitFailure(String message) {
        JSObject event = new JSObject();
        event.put("message", message);
        notifyListeners("failed", event, false);
    }

    private static String sanitizeFileName(String requested) {
        if (requested == null) return DEFAULT_FILE_NAME;
        String name = requested.replaceAll(".*[/\\\\]", "");
        if (!name.endsWith(".apk")) name = DEFAULT_FILE_NAME;
        name = name.replaceAll("[^A-Za-z0-9._-]", "_");
        if (name.isEmpty() || name.contains("..") || name.length() > 80) {
            name = DEFAULT_FILE_NAME;
        }
        return name;
    }

    @Override
    protected void handleOnDestroy() {
        disposed = true;
        stopPolling();
        super.handleOnDestroy();
    }
}
