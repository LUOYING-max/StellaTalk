import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Exercise the actual production verifier with isolated Android package-manager adapters.
// SHA-256 reads real bytes; package identities/signers represent Android's parsed APK metadata.
const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache/native-admin-updater-harness");
const sources = [];
function source(name, content) {
  const destination = join(work, "src", name);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content);
  sources.push(destination);
}
source(
  "android/os/Build.java",
  `package android.os; public class Build {
 public static class VERSION {public static int SDK_INT=35;}
 public static class VERSION_CODES {public static final int P=28;}
}`,
);
source(
  "android/content/pm/Signature.java",
  `package android.content.pm; public class Signature {
 private final String certificate; public Signature(String value){certificate=value;}
 @Override public boolean equals(Object other){return other instanceof Signature&&certificate.equals(((Signature)other).certificate);}
 @Override public int hashCode(){return certificate.hashCode();}
}`,
);
source(
  "android/content/pm/SigningInfo.java",
  `package android.content.pm; public class SigningInfo {
 public Signature[] values; public SigningInfo(Signature[] values){this.values=values;}
 public Signature[] getApkContentsSigners(){return values;}
}`,
);
source(
  "android/content/pm/PackageInfo.java",
  `package android.content.pm; public class PackageInfo {
 public String packageName="com.stellatalk.admin", versionName="1.0.6";
 public int versionCode=7; public long longCode=7; public Signature[] signatures;
 public SigningInfo signingInfo; public long getLongVersionCode(){return longCode;}
 public PackageInfo(){signatures=new Signature[]{new Signature("official-certificate")}; signingInfo=new SigningInfo(signatures);}
}`,
);
source(
  "android/content/pm/PackageManager.java",
  `package android.content.pm; public class PackageManager {
 public static final int GET_SIGNING_CERTIFICATES=1,GET_SIGNATURES=2;
 public PackageInfo archive=new PackageInfo(),installed=new PackageInfo(); public int archiveReads,lastFlags;
 public PackageManager(){installed.longCode=6;installed.versionCode=6;installed.versionName="1.0.5";}
 public PackageInfo getPackageArchiveInfo(String path,int flags){archiveReads++;lastFlags=flags;return archive;}
 public PackageInfo getPackageInfo(String name,int flags){if(!name.equals("com.stellatalk.admin"))throw new AssertionError("wrong installed package lookup");return installed;}
}`,
);
source(
  "com/stellatalk/admin/AdminUpdaterHarness.java",
  `package com.stellatalk.admin;
import android.content.pm.*;import java.io.*;import java.nio.file.*;import java.security.MessageDigest;import java.util.*;
public class AdminUpdaterHarness {
 static int assertions;static File file;static String sha;
 static void check(boolean value,String label){assertions++;if(!value)throw new AssertionError(label);}
 static String verify(PackageManager manager)throws Exception{return AdminApkVerifier.verify(file,manager,"1.0.6",7,sha);}
 static void rejected(PackageManager manager,String reason)throws Exception{String result=verify(manager);check(result!=null&&result.contains(reason),"rejection: "+reason);}
 public static void main(String[] args)throws Exception{
  file=new File(args[0],"fixture.apk");byte[] bytes=new byte[4096];new Random(72).nextBytes(bytes);Files.write(file.toPath(),bytes);
  sha=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
  PackageManager manager=new PackageManager();check(verify(manager)==null,"same-signer newer admin package accepted");check(manager.lastFlags==PackageManager.GET_SIGNING_CERTIFICATES,"modern signer API");
  manager=new PackageManager();String correct=sha;sha="0".repeat(64);rejected(manager,"SHA-256");check(manager.archiveReads==0,"corrupt bytes rejected before package parse");sha=correct.toUpperCase(Locale.ROOT);check(verify(manager)==null,"uppercase release digest accepted");sha=correct;
  manager=new PackageManager();manager.archive=null;rejected(manager,"不是樱绊管理端");
  manager=new PackageManager();manager.archive.packageName="com.stellatalk.app";rejected(manager,"不是樱绊管理端");
  manager=new PackageManager();manager.archive.versionName="1.0.7";rejected(manager,"发布信息不一致");
  manager=new PackageManager();manager.archive.longCode=8;rejected(manager,"发布信息不一致");
  manager=new PackageManager();manager.installed.longCode=7;rejected(manager,"降级或重复安装");
  manager=new PackageManager();manager.installed.longCode=8;rejected(manager,"降级或重复安装");
  manager=new PackageManager();manager.archive.signingInfo=new SigningInfo(new Signature[]{new Signature("different-certificate")});rejected(manager,"签名");
  manager=new PackageManager();manager.archive.signingInfo=null;rejected(manager,"签名");
  manager=new PackageManager();manager.archive.signingInfo=new SigningInfo(new Signature[0]);rejected(manager,"签名");
  manager=new PackageManager();Signature a=new Signature("certificate-a"),b=new Signature("certificate-b");manager.archive.signingInfo=new SigningInfo(new Signature[]{a,b});manager.installed.signingInfo=new SigningInfo(new Signature[]{b,a});check(verify(manager)==null,"multiple signer order does not matter");
  manager.archive.signingInfo=new SigningInfo(new Signature[]{a});rejected(manager,"签名");
  android.os.Build.VERSION.SDK_INT=23;manager=new PackageManager();check(verify(manager)==null,"legacy Android signatures accepted");check(manager.lastFlags==PackageManager.GET_SIGNATURES,"legacy signer API");
  manager.archive.signatures=new Signature[]{new Signature("wrong-legacy-certificate")};rejected(manager,"签名");
  manager=new PackageManager();manager.installed.versionCode=7;rejected(manager,"降级或重复安装");
  Files.write(file.toPath(),new byte[10]);manager=new PackageManager();rejected(manager,"不完整");check(manager.archiveReads==0,"truncated bytes rejected before parse");
  Files.delete(file.toPath());rejected(manager,"不完整");
  System.out.println("PASS administrator APK verifier: "+assertions+" assertions (real production verifier; Android metadata adapters, no device installation)");
 }
}`,
);
sources.push(
  join(
    root,
    "android-admin/app/src/main/java/com/stellatalk/admin/AdminApkVerifier.java",
  ),
);
const classes = join(work, "classes");
mkdirSync(classes, { recursive: true });
for (const [command, args] of [
  ["javac", ["-encoding", "UTF-8", "-d", classes, ...sources]],
  ["java", ["-cp", classes, "com.stellatalk.admin.AdminUpdaterHarness", work]],
]) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
  });
  process.stdout.write(result.stdout || "");
  process.stderr.write(result.stderr || "");
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
