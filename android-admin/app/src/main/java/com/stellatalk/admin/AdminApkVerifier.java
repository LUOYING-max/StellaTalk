package com.stellatalk.admin;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.Arrays;

/** Verifies the app-private install copy, independently of the downloader and UI lifecycle. */
final class AdminApkVerifier {
    private static final String PACKAGE_NAME = "com.stellatalk.admin";

    private AdminApkVerifier() {}

    /** A null result means all checks passed; any rejection prevents the system installer opening. */
    @SuppressWarnings("deprecation")
    static String verify(File file, PackageManager manager, String version, int code, String sha256)
        throws Exception {
        if (!file.isFile() || file.length() < 1024) {
            return "管理端安装包不完整，请重新下载。";
        }
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        if (!MessageDigest.isEqual(digest.digest(), hexBytes(sha256))) {
            return "管理端安装包 SHA-256 校验失败，已阻止安装，请重新下载。";
        }
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo archive = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        PackageInfo installed = manager.getPackageInfo(PACKAGE_NAME, flags);
        if (archive == null || !PACKAGE_NAME.equals(archive.packageName)) {
            return "此安装包不是樱绊管理端，已阻止安装。";
        }
        if (versionCode(archive) != code || !version.equals(archive.versionName)) {
            return "管理端安装包版本与服务器发布信息不一致，已阻止安装。";
        }
        if (versionCode(archive) <= versionCode(installed)) {
            return "此安装包不是更新的管理端版本，已阻止降级或重复安装。";
        }
        Signature[] archiveSigners = signers(archive);
        Signature[] installedSigners = signers(installed);
        if (archiveSigners == null || installedSigners == null || archiveSigners.length == 0
            || !sameSigners(archiveSigners, installedSigners)) {
            return "管理端安装包签名与当前应用不一致，已阻止安装。";
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        }
        return info.signatures;
    }

    private static boolean sameSigners(Signature[] first, Signature[] second) {
        if (first.length != second.length) return false;
        return Arrays.asList(first).containsAll(Arrays.asList(second))
            && Arrays.asList(second).containsAll(Arrays.asList(first));
    }

    private static byte[] hexBytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }
}
