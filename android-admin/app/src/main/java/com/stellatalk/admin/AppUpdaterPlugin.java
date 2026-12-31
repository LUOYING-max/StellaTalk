package com.stellatalk.admin;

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
import java.io.FileOutputStream;
import java.net.URI;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Administrator-only updater: no downloaded package reaches the installer before verification. */
@CapacitorPlugin(name = "AppUpdater")
public final class AppUpdaterPlugin extends Plugin {
    private static final String PACKAGE_NAME = "com.stellatalk.admin";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final long POLL_INTERVAL_MS = 500;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService verifier = Executors.newSingleThreadExecutor();
    private final Runnable pollTask = this::pollDownload;
    // Mutable update state is owned by the main thread. Verification captures an immutable release.
    private long generation;
    private long downloadId = -1;
    private int lastPercent = -1;
    private boolean disposed;
    private ReleaseFile active;
    private ReleaseFile pendingInstall;

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            Context context = getContext();
            PackageInfo installed = context.getPackageManager().getPackageInfo(PACKAGE_NAME, 0);
            call.resolve(new JSObject()
                .put("supported", true)
                .put("canInstall", canInstall())
                .put("versionName", installed.versionName == null ? "" : installed.versionName)
                .put("versionCode", versionCode(installed)));
        } catch (PackageManager.NameNotFoundException | RuntimeException unavailable) {
            call.reject("无法读取管理端安装信息。", "APP_UPDATER_STATUS_FAILED");
        }
    }

    @PluginMethod
    public void startUpdate(PluginCall call) {
        String url = call.getString("url", "");
        String version = call.getString("version", "");
        Integer code = call.getInt("versionCode");
        String packageName = call.getString("packageName", "");
        String sha256 = call.getString("sha256", "");
        try {
            URI endpoint = new URI(url);
            if (!"https".equals(endpoint.getScheme()) || endpoint.getHost() == null
                || endpoint.getRawUserInfo() != null || endpoint.getFragment() != null) {
                throw new IllegalArgumentException();
            }
        } catch (Exception invalid) {
            call.reject("更新地址不安全，只允许 HTTPS 下载。", "APP_UPDATER_INVALID_URL");
            return;
        }
        if (!PACKAGE_NAME.equals(packageName) || !PACKAGE_NAME.equals(getContext().getPackageName())
            || code == null || code <= 0 || !version.matches("[0-9]+\\.[0-9]+\\.[0-9]+")
            || !sha256.matches("[A-Fa-f0-9]{64}")) {
            call.reject("管理端更新信息不完整或安装包类型不匹配。", "APP_UPDATER_INVALID_RELEASE");
            return;
        }
        String requestedName = sanitizeFileName(call.getString("fileName", "admin-update.apk"));
        main.post(() -> startDownload(call, url, version, code, sha256, requestedName));
    }

    private void startDownload(PluginCall call, String url, String version, int code,
                               String sha256, String name) {
        if (disposed) {
            call.reject("更新服务已关闭，请重新打开管理端。", "APP_UPDATER_UNAVAILABLE");
            return;
        }
        try {
            PackageInfo installed = getContext().getPackageManager().getPackageInfo(PACKAGE_NAME, 0);
            if (code <= versionCode(installed)) {
                call.reject("此安装包不是更新的管理端版本，已停止更新。", "APP_UPDATER_OLD_VERSION");
                return;
            }
            if (!canInstall()) {
                call.resolve(new JSObject().put("state", "permissionRequired"));
                return;
            }
            File directory = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (directory == null) {
                call.reject("设备存储不可用，无法下载更新。", "APP_UPDATER_STORAGE_UNAVAILABLE");
                return;
            }
            cancelActive();
            // Unique paths prevent an older verification/cancellation from deleting a newer download.
            String uniqueName = UUID.randomUUID() + "-" + name;
            File downloaded = new File(directory, uniqueName);
            File installDirectory = new File(getContext().getCacheDir(), "admin-updates");
            if (!installDirectory.isDirectory() && !installDirectory.mkdirs()) {
                call.reject("无法创建更新目录，请检查存储空间。", "APP_UPDATER_STORAGE_UNAVAILABLE");
                return;
            }
            active = new ReleaseFile(downloaded, new File(installDirectory, uniqueName), version, code, sha256);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setTitle("樱绊管理端 " + version);
            request.setDescription("正在下载管理端更新，完成后校验安装包…");
            request.setMimeType(APK_MIME);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            // Only the app's verified private copy is offered for installation.
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, downloaded.getName());
            downloadId = downloadManager().enqueue(request);
            lastPercent = -1;
            main.postDelayed(pollTask, POLL_INTERVAL_MS);
            call.resolve(new JSObject().put("state", "downloading"));
        } catch (PackageManager.NameNotFoundException | RuntimeException unavailable) {
            cancelActive();
            call.reject("无法开始下载管理端更新。", "APP_UPDATER_DOWNLOAD_FAILED");
        }
    }

    @PluginMethod
    public void cancelUpdate(PluginCall call) {
        main.post(() -> {
            cancelActive();
            call.resolve();
        });
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + PACKAGE_NAME));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException unavailable) {
            call.reject("无法打开系统设置，请手动允许樱绊管理端安装未知应用。", "APP_UPDATER_SETTINGS_UNAVAILABLE");
        }
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private DownloadManager downloadManager() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    private void cancelActive() {
        generation++;
        main.removeCallbacks(pollTask);
        if (downloadId >= 0) {
            try {
                downloadManager().remove(downloadId);
            } catch (RuntimeException ignored) {
                // The system may already have removed the download.
            }
        }
        downloadId = -1;
        if (active != null) active.delete();
        if (pendingInstall != null) pendingInstall.delete();
        active = null;
        pendingInstall = null;
        lastPercent = -1;
    }

    private void pollDownload() {
        if (disposed || downloadId < 0 || active == null) return;
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
        try (Cursor cursor = downloadManager().query(query)) {
            if (cursor == null || !cursor.moveToFirst()) {
                fail("无法读取管理端下载进度，请重试。");
                return;
            }
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                ReleaseFile release = active;
                verifyAndInstall(release, false);
                return;
            }
            if (status == DownloadManager.STATUS_FAILED) {
                int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                fail("管理端更新包下载失败（错误码 " + reason + "）。");
                return;
            }
            long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            long downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            if (total > 0) {
                int percent = (int) Math.min(100, downloaded * 100 / total);
                if (percent != lastPercent) {
                    lastPercent = percent;
                    notifyListeners("progress", new JSObject().put("percent", percent), false);
                }
            }
            main.postDelayed(pollTask, POLL_INTERVAL_MS);
        } catch (RuntimeException unavailable) {
            fail("无法读取管理端下载进度，请重试。");
        }
    }

    private void verifyAndInstall(ReleaseFile release, boolean resumed) {
        long expectedGeneration = generation;
        verifier.execute(() -> {
            String error;
            try {
                if (!release.file.isFile()) {
                    try (FileInputStream input = new FileInputStream(release.downloaded);
                         FileOutputStream output = new FileOutputStream(release.file)) {
                        byte[] buffer = new byte[64 * 1024];
                        int count;
                        while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                    }
                }
                error = AdminApkVerifier.verify(release.file, getContext().getPackageManager(),
                    release.version, release.versionCode, release.sha256);
            } catch (Exception unavailable) {
                error = "无法校验管理端安装包，请重新下载。";
            }
            String result = error;
            main.post(() -> {
                if (disposed || generation != expectedGeneration) {
                    release.delete();
                    return;
                }
                if (result != null) {
                    fail(result);
                    return;
                }
                // Delete the download-manager entry and external copy before opening the private APK.
                if (downloadId >= 0) {
                    try {
                        downloadManager().remove(downloadId);
                    } catch (RuntimeException ignored) {
                        release.downloaded.delete();
                    }
                    downloadId = -1;
                }
                notifyListeners("completed", new JSObject().put("percent", 100), false);
                Activity activity = getActivity();
                boolean foreground = activity != null && !activity.isFinishing()
                    && !activity.isDestroyed() && (resumed || activity.hasWindowFocus());
                if (foreground) {
                    pendingInstall = null;
                    launchInstaller(release.file);
                } else {
                    pendingInstall = release;
                }
            });
        });
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        main.post(() -> {
            ReleaseFile release = pendingInstall;
            if (release == null || disposed) return;
            pendingInstall = null;
            // Verify again after returning from the background, before exposing the file to the installer.
            verifyAndInstall(release, true);
        });
    }

    private void launchInstaller(File file) {
        if (!canInstall()) {
            fail("安装权限已关闭，请允许樱绊管理端安装未知应用后重试。");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), PACKAGE_NAME + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, APK_MIME);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            // The installer may still be reading after our activity is destroyed.
            active = null;
        } catch (RuntimeException unavailable) {
            fail("无法打开系统安装程序，请稍后重试。");
        }
    }

    private void fail(String message) {
        cancelActive();
        notifyListeners("failed", new JSObject().put("message", message), false);
    }

    private static String sanitizeFileName(String requested) {
        String name = requested == null ? "" : requested.replaceAll("[^A-Za-z0-9._-]", "_");
        if (!name.endsWith(".apk") || name.contains("..") || name.length() > 40) return "admin-update.apk";
        return name;
    }

    @Override
    protected void handleOnDestroy() {
        main.post(() -> {
            disposed = true;
            cancelActive();
            verifier.shutdownNow();
        });
        super.handleOnDestroy();
    }

    private static final class ReleaseFile {
        final File downloaded;
        final File file;
        final String version;
        final int versionCode;
        final String sha256;

        ReleaseFile(File downloaded, File file, String version, int versionCode, String sha256) {
            this.downloaded = downloaded;
            this.file = file;
            this.version = version;
            this.versionCode = versionCode;
            this.sha256 = sha256;
        }

        void delete() {
            downloaded.delete();
            file.delete();
        }
    }
}
