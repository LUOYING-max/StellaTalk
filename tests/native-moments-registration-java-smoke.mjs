import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Compile the production plugin/receiver. Android scheduling and Capacitor are
// host adapters; no device, account, provider or notification body is accessed.
const root = resolve(import.meta.dirname, "..");
const manifest = readFileSync(
  join(root, "android/app/src/main/AndroidManifest.xml"),
  "utf8",
);
if (
  !manifest.includes(
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"',
  )
)
  throw new Error(
    "Network-constrained JobScheduler requires ACCESS_NETWORK_STATE on Android 14+.",
  );
const work = join(root, ".cache/native-moments-registration-harness");
const shared = join(root, ".cache/native-task-java-harness/classes");
if (!existsSync(join(shared, "org/json/JSONObject.class")))
  await import("./native-task-java-smoke.mjs");
function files(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory() ? files(join(path, item.name)) : [join(path, item.name)],
  );
}
const gson = files(
  join(
    root,
    ".cache/android/gradle-home/caches/modules-2/files-2.1/com.google.code.gson/gson",
  ),
).find((file) => file.endsWith(".jar"));
if (!gson) throw new Error("The locally cached Gson JAR is required.");
const sources = [];
function source(name, text) {
  const path = join(work, "src", name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  sources.push(path);
}
source(
  "android/content/SharedPreferences.java",
  `package android.content;
public class SharedPreferences {
 private final java.util.Map<String,Object> values=new java.util.HashMap<>();
 public String getString(String k,String d){Object v=values.get(k);return v instanceof String?(String)v:d;}
 public long getLong(String k,long d){Object v=values.get(k);return v instanceof Number?((Number)v).longValue():d;}
 public boolean getBoolean(String k,boolean d){Object v=values.get(k);return v instanceof Boolean?(Boolean)v:d;}
 @SuppressWarnings("unchecked") public java.util.Set<String> getStringSet(String k,java.util.Set<String> d){Object v=values.get(k);return v instanceof java.util.Set?new java.util.LinkedHashSet<>((java.util.Set<String>)v):d;}
 public Editor edit(){return new Editor();}
 public class Editor {
  public Editor putString(String k,String v){values.put(k,v);return this;} public Editor putLong(String k,long v){values.put(k,v);return this;}
  public Editor putBoolean(String k,boolean v){values.put(k,v);return this;} public Editor putStringSet(String k,java.util.Set<String> v){values.put(k,new java.util.LinkedHashSet<>(v));return this;}
  public Editor remove(String k){values.remove(k);return this;} public Editor clear(){values.clear();return this;} public boolean commit(){return true;} public void apply(){}
 }
}`,
);
source(
  "android/content/Context.java",
  `package android.content;
public class Context {
 public static final int MODE_PRIVATE=0; public static final String JOB_SCHEDULER_SERVICE="jobs"; public static Context current=new Context();
 public final java.util.Map<String,SharedPreferences> stored=new java.util.HashMap<>(); public android.app.job.JobScheduler scheduler=new android.app.job.JobScheduler();
 public Context getApplicationContext(){return this;} public Object getSystemService(String key){return scheduler;}
 public SharedPreferences getSharedPreferences(String name,int mode){return stored.computeIfAbsent(name,k->new SharedPreferences());}
 public android.content.pm.ApplicationInfo getApplicationInfo(){return new android.content.pm.ApplicationInfo();}
}`,
);
source(
  "android/content/pm/ApplicationInfo.java",
  "package android.content.pm;public class ApplicationInfo {public static final int FLAG_DEBUGGABLE=2;public int flags=FLAG_DEBUGGABLE;}",
);
source(
  "android/content/ComponentName.java",
  "package android.content;public class ComponentName {public final Class<?> type;public ComponentName(Context c,Class<?> t){type=t;}}",
);
source(
  "android/app/job/JobInfo.java",
  `package android.app.job;
public class JobInfo {
 public static final int NETWORK_TYPE_ANY=1,BACKOFF_POLICY_EXPONENTIAL=1; public int id,network;public boolean persisted;public long period;public android.content.ComponentName service;
 public int getId(){return id;} public static class Builder {
  private final JobInfo job=new JobInfo(); public Builder(int id,android.content.ComponentName c){job.id=id;job.service=c;}
  public Builder setRequiredNetworkType(int type){job.network=type;return this;}public Builder setPersisted(boolean value){job.persisted=value;return this;}
  public Builder setPeriodic(long period){job.period=period;return this;}public Builder setBackoffCriteria(long millis,int policy){return this;}public JobInfo build(){return job;}
 }
}`,
);
source(
  "android/app/job/JobScheduler.java",
  `package android.app.job;
public class JobScheduler {
 public static final int RESULT_SUCCESS=1;public int result=1,calls;public boolean denyNetworkPermission;public final java.util.Map<Integer,JobInfo> jobs=new java.util.LinkedHashMap<>();
 public java.util.List<JobInfo> getAllPendingJobs(){return new java.util.ArrayList<>(jobs.values());}
 public int schedule(JobInfo job){calls++;if(denyNetworkPermission)throw new SecurityException("fixture missing network-state permission");if(result==RESULT_SUCCESS)jobs.put(job.id,job);return result;}public void cancel(int id){jobs.remove(id);}
}`,
);
source(
  "androidx/core/app/NotificationManagerCompat.java",
  `package androidx.core.app;public class NotificationManagerCompat {
 public static final java.util.List<Integer> cancelled=new java.util.ArrayList<>();public static NotificationManagerCompat from(android.content.Context c){return new NotificationManagerCompat();}public void cancel(int id){cancelled.add(id);}
}`,
);
source(
  "com/getcapacitor/Plugin.java",
  "package com.getcapacitor;public class Plugin {public android.content.Context getContext(){return android.content.Context.current;}public void load(){}protected void handleOnStart(){}protected void handleOnStop(){}}",
);
source(
  "com/getcapacitor/PluginCall.java",
  `package com.getcapacitor;public class PluginCall {
 public org.json.JSONObject data=new org.json.JSONObject();public String error;public JSObject result;public boolean resolved;
 public Boolean getBoolean(String k){Object v=data.opt(k);return v instanceof Boolean?(Boolean)v:null;}public String getString(String k){return data.optString(k,null);}
 public JSArray getArray(String k){return null;}public void resolve(){resolved=true;}public void resolve(JSObject value){result=value;resolved=true;}public void reject(String value){error=value;}
}`,
);
source(
  "com/getcapacitor/JSArray.java",
  "package com.getcapacitor;public class JSArray extends org.json.JSONArray {public JSArray(java.util.Collection<?> items){super(items);}}",
);
let array = readFileSync(
  join(root, ".cache/native-task-java-harness/src/org/json/JSONArray.java"),
  "utf8",
);
array = array.replace(
  "public JSONArray put(Object o)",
  'public JSONArray(java.util.Collection<?> values){this();for(Object value:values)put(value);} public String optString(int i){try{return getString(i);}catch(Exception e){return "";}} public long optLong(int i,long d){try{return ((Number)get(i)).longValue();}catch(Exception e){return d;}} public JSONArray put(Object o)',
);
source("org/json/JSONArray.java", array);
source(
  "com/stellatalk/app/TaskNotificationsPlugin.java",
  "package com.stellatalk.app;public class TaskNotificationsPlugin {static boolean allowed=true;static int delivered;static int lastId;static boolean canPostMessages(android.content.Context c){return allowed;}static boolean postMoment(android.content.Context c,int id,String name,String content,String avatar,String postId){if(!allowed)return false;delivered++;lastId=id;return true;}}",
);
source(
  "com/stellatalk/app/MomentsInboxJobService.java",
  "package com.stellatalk.app;public class MomentsInboxJobService {}",
);
source(
  "com/stellatalk/app/ProactiveInboxJobService.java",
  "package com.stellatalk.app;public class ProactiveInboxJobService {}",
);
source(
  "com/stellatalk/app/MomentsRegistrationHarness.java",
  `package com.stellatalk.app;
import android.content.*;import android.app.job.*;import com.getcapacitor.*;
public class MomentsRegistrationHarness {
 static int assertions;static void check(boolean value,String label){assertions++;if(!value)throw new AssertionError(label);}
 static PluginCall config(String account,String api){PluginCall call=new PluginCall();call.data.put("enabled",true).put("userId",account).put("accessToken",SecureCredentialsPlugin.credential).put("apiBaseUrl",api);return call;}
 static void reset()throws Exception{Context.current=new Context();SharedPreferences prefs=MomentsInboxPlugin.preferences(Context.current);prefs.edit().putBoolean("enabled",true).putString("api","https://account.test/api/v1").putString("userId","test-account").putString("tokenHash",MomentsInboxPlugin.digest(SecureCredentialsPlugin.credential)).putLong("revision",1).commit();}
 public static void main(String[] args)throws Exception {
  reset();Context c=Context.current;MomentsInboxPlugin plugin=new MomentsInboxPlugin();JobScheduler scheduler=c.scheduler;
  plugin.load();check(scheduler.jobs.size()==1,"native plugin load repairs an enabled config with a missing job");
  JobInfo job=scheduler.jobs.get(MomentsInboxPlugin.JOB_ID);check(job.persisted&&job.network==JobInfo.NETWORK_TYPE_ANY&&job.period==900000L,"periodic network job is durable with Android minimum interval");
  check(job.service.type==MomentsInboxJobService.class,"restoration targets production inbox JobService");
  plugin.load();plugin.handleOnStart();check(scheduler.calls==1,"repeated lifecycle restoration never resets an existing periodic cursor");
  scheduler.cancel(MomentsInboxPlugin.JOB_ID);plugin.handleOnStop();check(scheduler.jobs.size()==1,"actual native background transition repairs the job without a WebView timer");
  MomentsInboxReceiver receiver=new MomentsInboxReceiver();
  for(String action:new String[]{Intent.ACTION_BOOT_COMPLETED,Intent.ACTION_MY_PACKAGE_REPLACED,Intent.ACTION_TIME_CHANGED,Intent.ACTION_TIMEZONE_CHANGED}){
   scheduler.cancel(MomentsInboxPlugin.JOB_ID);receiver.onReceive(c,new Intent().setAction(action));check(scheduler.jobs.size()==1,"system lifecycle restores missing inbox poll");
  }
  scheduler.cancel(MomentsInboxPlugin.JOB_ID);receiver.onReceive(c,new Intent().setAction("unexpected"));check(scheduler.jobs.isEmpty(),"unrelated broadcasts cannot trigger registration");
  plugin.handleOnStart();int calls=scheduler.calls;PluginCall same=config("test-account","https://account.test/api/v1");plugin.configure(same);check(same.resolved&&scheduler.calls==calls,"same configuration preserves periodic registration");
  PluginCall changed=config("test-account","https://second.test/api/v1");plugin.configure(changed);check(changed.resolved&&scheduler.calls==calls+1,"changed configuration replaces periodic work instead of reusing stale backoff");
  check(MomentsInboxPlugin.preferences(c).getLong("revision",0)==2,"configuration change advances generation");
  c.scheduler=null;PluginCall missing=config("test-account","https://second.test/api/v1");plugin.configure(missing);check(missing.error!=null&&!missing.resolved,"scheduler unavailable is reported instead of false success");
  PluginCall status=new PluginCall();plugin.getStatus(status);check(!status.result.getBoolean("schedulerAvailable")&&!status.result.getBoolean("registered"),"status distinguishes enabled config from actual registration");
  c.scheduler=scheduler;scheduler.cancel(MomentsInboxPlugin.JOB_ID);scheduler.result=0;boolean failed=false;try{MomentsInboxPlugin.ensureScheduled(c);}catch(IllegalStateException expected){failed=true;}check(failed&&scheduler.jobs.isEmpty(),"system scheduling refusal is observable");
  scheduler.result=1;plugin.handleOnStop();check(scheduler.jobs.size()==1,"later lifecycle retries a refused registration without clearing config");
  scheduler.cancel(MomentsInboxPlugin.JOB_ID);scheduler.denyNetworkPermission=true;PluginCall denied=config("test-account","https://second.test/api/v1");plugin.configure(denied);check(denied.error!=null&&!denied.resolved&&scheduler.jobs.isEmpty()&&MomentsInboxPlugin.preferences(c).getBoolean("enabled",false),"Android-style scheduling SecurityException is reported and retains recoverable configuration");scheduler.denyNetworkPermission=false;plugin.handleOnStop();check(scheduler.jobs.size()==1,"registration recovers after the network-state scheduling prerequisite is available");
  status=new PluginCall();plugin.getStatus(status);String encoded=status.result.toString();check(status.result.getBoolean("enabled")&&status.result.getBoolean("registered"),"status reports a real registered enabled poll");
  check(!encoded.contains("test-account")&&!encoded.contains("second.test")&&!encoded.contains(SecureCredentialsPlugin.credential)&&!encoded.contains("tokenHash"),"diagnostics contain no account endpoint or credential data");
  check(status.result.getLong("lastScheduledAt")>0&&status.result.getLong("lastRestoreAt")>0,"restoration and scheduling have durable timestamps");
  MomentsInboxPlugin.recordStatus(c,"lastNotificationErrorAt","NOTIFICATION_FAILED");status=new PluginCall();plugin.getStatus(status);check(status.result.getLong("lastNotificationErrorAt")>0&&"NOTIFICATION_FAILED".equals(status.result.getString("lastOutcome")),"public diagnostics distinguish notification delivery failure from HTTP synchronization");
  MomentsInboxPlugin.clear(c);plugin.load();receiver.onReceive(c,new Intent().setAction(Intent.ACTION_BOOT_COMPLETED));check(scheduler.jobs.isEmpty()&&!MomentsInboxPlugin.preferences(c).getBoolean("enabled",false),"disabled or logged-out account cannot be revived by lifecycle events");
  status=new PluginCall();plugin.getStatus(status);check("DISABLED".equals(status.result.getString("lastOutcome")),"clear leaves a non-sensitive disabled diagnostic");
  reset();c=Context.current;TaskNotificationsPlugin.delivered=0;
  check(MomentsInboxPlugin.postOnce(c,"test-account","first","name","body","avatar"),"foreground delivery succeeds for the configured account");
  check(MomentsInboxPlugin.postOnce(c,"test-account","first","name","body","avatar")&&TaskNotificationsPlugin.delivered==1,"same post is atomically acknowledged without displaying another card");
  check(TaskNotificationsPlugin.lastId==MomentsInboxPlugin.notificationId("test-account","first"),"native bridge derives the canonical account/post notification ID");
  check(MomentsInboxPlugin.seen(MomentsInboxPlugin.preferences(c)).contains("first")&&MomentsInboxPlugin.preferences(c).getStringSet("notified",new java.util.LinkedHashSet<>()).contains(Integer.toString(TaskNotificationsPlugin.lastId)),"frontend native delivery persists both shared seen cursor and notification cleanup ID");
  check(!MomentsInboxPlugin.postOnce(c,"other-account","private","name","body","avatar")&&TaskNotificationsPlugin.delivered==1,"queued frontend delivery cannot leak after an account change");
  String credential=SecureCredentialsPlugin.credential;SecureCredentialsPlugin.credential="changed-before-configure";
  check(!MomentsInboxPlugin.postOnce(c,"test-account","stale-token","name","body","avatar"),"new persisted token invalidates an old native configuration before bridge reconfigure");SecureCredentialsPlugin.credential=credential;
  TaskNotificationsPlugin.allowed=false;check(!MomentsInboxPlugin.postOnce(c,"test-account","retry","name","body","avatar")&&!MomentsInboxPlugin.seen(MomentsInboxPlugin.preferences(c)).contains("retry"),"permission-blocked foreground delivery stays pending");TaskNotificationsPlugin.allowed=true;
  check(MomentsInboxPlugin.postOnce(c,"test-account","retry","name","body","avatar")&&TaskNotificationsPlugin.delivered==2,"foreground retry only consumes the cursor after success");
  java.util.Set<String> delivered=MomentsInboxPlugin.seen(MomentsInboxPlugin.preferences(c));delivered.add("background-first");MomentsInboxPlugin.storeSeen(MomentsInboxPlugin.preferences(c),delivered);
  check(MomentsInboxPlugin.postOnce(c,"test-account","background-first","name","body","avatar")&&TaskNotificationsPlugin.delivered==2,"native job winning the race is acknowledged by the frontend without a second notification");
  final Context concurrent=c;java.util.concurrent.CountDownLatch start=new java.util.concurrent.CountDownLatch(1);java.util.List<Thread> threads=new java.util.ArrayList<>();
  for(int i=0;i<8;i++){Thread thread=new Thread(()->{try{start.await();MomentsInboxPlugin.postOnce(concurrent,"test-account","racing","name","body","avatar");}catch(Exception error){throw new RuntimeException(error);}});threads.add(thread);thread.start();}start.countDown();for(Thread thread:threads)thread.join();
  check(TaskNotificationsPlugin.delivered==3,"concurrent frontend and background callers cannot double-post the same dynamic");
  MomentsInboxPlugin.clear(c);check(!MomentsInboxPlugin.postOnce(c,"test-account","logged-out","name","body","avatar")&&TaskNotificationsPlugin.delivered==3,"logout disables queued frontend delivery");
  reset();c=Context.current;plugin=new MomentsInboxPlugin();plugin.load();ProactiveInboxPlugin proactive=new ProactiveInboxPlugin();PluginCall active=config("test-account","https://account.test/api/v1");proactive.configure(active);
  check(active.resolved&&c.scheduler.jobs.size()==2,"Moments and proactive use independent persistent job registrations");
  MomentsInboxPlugin.postOnce(c,"test-account","retained","name","body","avatar");int retained=TaskNotificationsPlugin.lastId;androidx.core.app.NotificationManagerCompat.cancelled.clear();ProactiveInboxPlugin.preferences(c).edit().putStringSet("notified",new java.util.LinkedHashSet<>(java.util.Arrays.asList("999"))).commit();ProactiveInboxPlugin.clear(c);
  check(c.scheduler.jobs.containsKey(MomentsInboxPlugin.JOB_ID)&&MomentsInboxPlugin.preferences(c).getBoolean("enabled",false)&&MomentsInboxPlugin.seen(MomentsInboxPlugin.preferences(c)).contains("retained"),"proactive clear leaves Moments configuration, cursor and periodic poll active");
  check(!androidx.core.app.NotificationManagerCompat.cancelled.contains(retained)&&androidx.core.app.NotificationManagerCompat.cancelled.contains(999),"proactive clear cannot cancel a Moments notification");
  active=config("test-account","https://account.test/api/v1");proactive.configure(active);MomentsInboxPlugin.clear(c);
  check(c.scheduler.jobs.containsKey(ProactiveInboxPlugin.JOB_ID)&&ProactiveInboxPlugin.preferences(c).getBoolean("enabled",false),"Moments clear leaves proactive periodic work active");
  reset();c=Context.current;plugin=new MomentsInboxPlugin();
  for(String invalid:new String[]{"http://remote.test/api/v1","https://name:password@account.test/api/v1","https://account.test/api/v1?token=x","https://account.test/api/v1#fragment"}){PluginCall unsafe=config("test-account",invalid);plugin.configure(unsafe);check(unsafe.error!=null&&!unsafe.resolved,"unsafe endpoint cannot register a background credential-bearing request");}
  PluginCall mismatch=config("test-account","https://account.test/api/v1");mismatch.data.put("accessToken","not-the-persisted-token");plugin.configure(mismatch);check(mismatch.error!=null&&!mismatch.resolved,"configuration refuses a token that is not the persisted Keystore session");
  check(!MomentsInboxPlugin.preferences(c).getString("tokenHash","").equals(SecureCredentialsPlugin.credential),"independent Moments configuration stores a token hash rather than another plaintext token");
  System.out.println("PASS moments production registration, receiver and atomic delivery: "+assertions+" assertions (host adapters; no device delivery claim)");
 }
}`,
);
sources.push(
  ...[
    "MomentsInboxPlugin.java",
    "MomentsInboxReceiver.java",
    "ProactiveInboxPlugin.java",
  ].map((file) =>
    join(root, "android/app/src/main/java/com/stellatalk/app", file),
  ),
);
const classes = join(work, "classes");
mkdirSync(classes, { recursive: true });
const separator = process.platform === "win32" ? ";" : ":";
for (const [command, args] of [
  [
    "javac",
    [
      "-encoding",
      "UTF-8",
      "-cp",
      `${shared}${separator}${gson}`,
      "-d",
      classes,
      ...sources,
    ],
  ],
  [
    "java",
    [
      "-cp",
      [classes, shared, gson].join(separator),
      "com.stellatalk.app.MomentsRegistrationHarness",
    ],
  ],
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
