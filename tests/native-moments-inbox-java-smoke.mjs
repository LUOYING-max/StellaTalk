import "./native-task-java-smoke.mjs";
import { androidJsonReaderAdapters } from "./native-proactive-reader-java-smoke.mjs";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Reuse the scheduler harness's JSON/Android adapters, then execute the real
// moments inbox JobService. No provider request, device notification, or APK.
const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache/native-moments-inbox-harness");
const shared = join(root, ".cache/native-task-java-harness/classes");
const gsonRoot = join(
  root,
  ".cache/android/gradle-home/caches/modules-2/files-2.1/com.google.code.gson/gson",
);
function files(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory() ? files(join(path, item.name)) : [join(path, item.name)],
  );
}
const gson = files(gsonRoot).find((file) => file.endsWith(".jar"));
if (!gson) throw new Error("The locally cached Gson JAR is required.");
const sources = [];
function source(name, text) {
  const path = join(work, "src", name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  sources.push(path);
}
const plugin = readFileSync(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/MomentsInboxPlugin.java",
  ),
  "utf8",
);
const notificationId = plugin.match(
  /static int notificationId\([\s\S]*?\n {4}}/,
)?.[0];
if (!notificationId)
  throw new Error("Missing production moments notification ID method.");
for (const [name, content] of Object.entries(androidJsonReaderAdapters))
  source(name, content);
// The shared JSON adapter predates JSONObject.NULL; retain its existing API
// while matching the actual Android sentinel used by the streaming reader.
const jsonObject = readFileSync(
  join(root, ".cache/native-task-java-harness/src/org/json/JSONObject.java"),
  "utf8",
)
  .replace(
    "public class JSONObject {",
    "public class JSONObject { public static final Object NULL=new Object();",
  )
  .replace(
    "if(o==null)return JsonNull.INSTANCE;",
    "if(o==null||o==NULL)return JsonNull.INSTANCE;",
  )
  .replace(
    "public Object opt(String k){return value(v.get(k));}",
    "public Object opt(String k){return v.has(k)&&v.get(k).isJsonNull()?NULL:value(v.get(k));}",
  );
source("org/json/JSONObject.java", jsonObject);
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
  public Editor putString(String k,String v){values.put(k,v);return this;}
  public Editor putLong(String k,long v){values.put(k,v);return this;}
  public Editor putBoolean(String k,boolean v){values.put(k,v);return this;}
  public Editor putStringSet(String k,java.util.Set<String> v){values.put(k,new java.util.LinkedHashSet<>(v));return this;}
  public Editor clear(){values.clear();return this;} public boolean commit(){return true;}
 }
}`,
);
source(
  "android/app/job/JobParameters.java",
  "package android.app.job; public class JobParameters {}",
);
source(
  "android/app/job/JobService.java",
  `package android.app.job;public class JobService extends android.app.Service {
 public boolean onStartJob(JobParameters p){return false;}public boolean onStopJob(JobParameters p){return false;}public void jobFinished(JobParameters p,boolean retry){}
}`,
);
source(
  "com/stellatalk/app/MomentsInboxPlugin.java",
  `package com.stellatalk.app;
public class MomentsInboxPlugin {
 static final Object LOCK=new Object();static final String TOKEN_REF="test-session";static boolean foreground;
 static android.content.SharedPreferences prefs=new android.content.SharedPreferences();
 static android.content.SharedPreferences diagnostics=new android.content.SharedPreferences();
 static android.content.SharedPreferences preferences(android.content.Context c){return prefs;}
 static void recordStatus(android.content.Context c,String stage,String outcome){android.content.SharedPreferences.Editor e=diagnostics.edit();if(stage!=null)e.putLong(stage,System.currentTimeMillis());if(outcome!=null)e.putString("lastOutcome",outcome);e.commit();}
 static String digest(String value){return value;}
 static void clear(android.content.Context c){prefs.edit().clear().commit();}
 static java.util.Set<String> seen(android.content.SharedPreferences p){java.util.Set<String> result=new java.util.LinkedHashSet<>();try{org.json.JSONArray a=new org.json.JSONArray(p.getString("seen","[]"));for(int i=0;i<a.length();i++)result.add(a.getString(i));}catch(Exception ignored){}return result;}
 static void storeSeen(android.content.SharedPreferences p,java.util.Set<String> seen){org.json.JSONArray a=new org.json.JSONArray();for(String id:seen)a.put(id);p.edit().putString("seen",a.toString()).commit();}
 ${notificationId}
}`,
);
source(
  "com/stellatalk/app/TaskNotificationsPlugin.java",
  `package com.stellatalk.app;
public class TaskNotificationsPlugin {
 static boolean allowed=true;static int failures;static final java.util.List<Integer> ids=new java.util.ArrayList<>();static final java.util.List<String> bodies=new java.util.ArrayList<>();
 static boolean postMoment(android.content.Context c,int id,String name,String body,String avatar,String postId){if(!allowed)return false;if(failures>0){failures--;return false;}ids.add(id);bodies.add(body);return true;}
}`,
);
source(
  "com/stellatalk/app/MomentsInboxHarness.java",
  `package com.stellatalk.app;
import java.net.*;import java.io.*;import java.lang.reflect.*;import java.nio.charset.StandardCharsets;import org.json.*;
public class MomentsInboxHarness {
 static JSONArray inbox=new JSONArray();static Runnable beforeResponse,beforeResponseCode;static boolean failResponse;static int responseCode=200,requests,assertions;
 static void check(boolean condition,String label){assertions++;if(!condition)throw new AssertionError(label);}
 static JSONObject message(String id,String persona,long time){return new JSONObject().put("id",id).put("postId",id).put("personaId",persona).put("senderName","伙伴").put("content",id).put("avatar","星").put("createdAt",time).put("readAt",JSONObject.NULL).put("notificationsEnabled",true);}
 static void reset(){inbox=new JSONArray();MomentsInboxPlugin.foreground=false;MomentsInboxPlugin.prefs=new android.content.SharedPreferences();MomentsInboxPlugin.diagnostics=new android.content.SharedPreferences();MomentsInboxPlugin.prefs.edit().putBoolean("enabled",true).putString("userId","account-a").putString("api","http://inbox.test").putString("tokenHash",SecureCredentialsPlugin.credential).putLong("revision",1).commit();TaskNotificationsPlugin.ids.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.allowed=true;TaskNotificationsPlugin.failures=0;requests=0;responseCode=200;failResponse=false;beforeResponse=null;beforeResponseCode=null;}
 static void expectFailure(Method poll,MomentsInboxJobService service)throws Exception{boolean failed=false;try{poll.invoke(service,0L);}catch(InvocationTargetException expected){failed=expected.getCause() instanceof IOException;}check(failed,"invalid or failed response reaches production rejection without partial notification");}
 public static void main(String[] args)throws Exception{
  new android.content.Context(new File(args[0]));
  URL.setURLStreamHandlerFactory(protocol->"http".equals(protocol)?new URLStreamHandler(){protected URLConnection openConnection(URL url){return new HttpURLConnection(url){public void disconnect(){}public boolean usingProxy(){return false;}public void connect(){}public int getResponseCode()throws IOException{check(url.getPath().equals("/me/moments/notifications"),"only the Moments notifications endpoint is fetched");check("Bearer ".concat(SecureCredentialsPlugin.credential).equals(getRequestProperty("Authorization")),"same account credential authenticates the inbox poll");check(!getInstanceFollowRedirects(),"redirects cannot forward credentials to another endpoint");if(beforeResponseCode!=null){Runnable callback=beforeResponseCode;beforeResponseCode=null;callback.run();}if(failResponse)throw new IOException("fixture network failure");return MomentsInboxHarness.responseCode;}public InputStream getInputStream(){requests++;if(beforeResponse!=null){Runnable callback=beforeResponse;beforeResponse=null;callback.run();}return new ByteArrayInputStream(new JSONObject().put("data",inbox).toString().getBytes(StandardCharsets.UTF_8));}};}}:null);
  MomentsInboxJobService service=new MomentsInboxJobService();Method poll=MomentsInboxJobService.class.getDeclaredMethod("poll",long.class);poll.setAccessible(true);long now=System.currentTimeMillis();
  reset();inbox.put(message("first","persona-a",now-1)).put(message("second","persona-a",now).put("readAt",now));poll.invoke(service,0L);
  check(TaskNotificationsPlugin.bodies.equals(java.util.Arrays.asList("first","second")),"every post gets its own notification, including already-read posts");
  check(MomentsInboxPlugin.seen(MomentsInboxPlugin.prefs).size()==2,"successful notifications share post IDs with the frontend dedupe cursor");
  check(!TaskNotificationsPlugin.ids.get(0).equals(TaskNotificationsPlugin.ids.get(1)),"same-persona posts use distinct tray cards");
  poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.size()==2,"repeated polls cannot replay device-delivered posts");
  reset();for(int i=0;i<6;i++)inbox.put(message("post-"+i,"same-persona",now));poll.invoke(service,0L);
  check(TaskNotificationsPlugin.ids.size()==6&&MomentsInboxPlugin.seen(MomentsInboxPlugin.prefs).size()==6,"no three-card limit or per-persona bundling drops successfully published posts");
  reset();inbox.put(message("retry","persona-a",now));TaskNotificationsPlugin.failures=1;poll.invoke(service,0L);
  check(MomentsInboxPlugin.seen(MomentsInboxPlugin.prefs).isEmpty(),"failed notification stays pending");
  check("NOTIFICATION_FAILED".equals(MomentsInboxPlugin.diagnostics.getString("lastOutcome","")),"system delivery failure is distinct from HTTP sync success");
  poll.invoke(service,0L);check(TaskNotificationsPlugin.bodies.equals(java.util.Collections.singletonList("retry")),"later poll retries a failed notification without generating another post");
  reset();inbox.put(message("permission","persona-a",now));TaskNotificationsPlugin.allowed=false;poll.invoke(service,0L);
  check(MomentsInboxPlugin.seen(MomentsInboxPlugin.prefs).isEmpty(),"permission refusal never marks a notification delivered");
  TaskNotificationsPlugin.allowed=true;poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.size()==1,"permission recovery delivers the pending post");
  reset();inbox.put(message("partial-a","persona-a",now)).put(message("partial-b","persona-a",now));TaskNotificationsPlugin.failures=1;poll.invoke(service,0L);
  check("PARTIALLY_NOTIFIED".equals(MomentsInboxPlugin.diagnostics.getString("lastOutcome",""))&&MomentsInboxPlugin.seen(MomentsInboxPlugin.prefs).size()==1,"a partial batch records only its successful delivery");poll.invoke(service,0L);
  check(TaskNotificationsPlugin.bodies.equals(java.util.Arrays.asList("partial-b","partial-a")),"retry does not repeat the earlier success in a partial batch");
  reset();inbox.put(message("old","persona-a",now-86_400_001L)).put(message("future","persona-a",now+86_400_000L));poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"expired backlog and implausibly future posts do not flood the tray");
  reset();MomentsInboxPlugin.seen(MomentsInboxPlugin.prefs);MomentsInboxPlugin.storeSeen(MomentsInboxPlugin.prefs,new java.util.LinkedHashSet<>(java.util.Arrays.asList("frontend-delivered")));inbox.put(message("frontend-delivered","persona-a",now));poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"frontend-delivered post is suppressed by the shared native cursor");
  reset();MomentsInboxPlugin.foreground=true;poll.invoke(service,0L);check(requests==0,"foreground delivery stays with the app");
  reset();inbox.put(message("stale-account","persona-a",now));beforeResponse=()->MomentsInboxPlugin.prefs.edit().putString("userId","account-b").commit();poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"in-flight old-account response cannot notify another account");
  reset();inbox.put(message("stale-revision","persona-a",now));beforeResponse=()->MomentsInboxPlugin.prefs.edit().putLong("revision",2).commit();poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"in-flight response is invalidated by configuration revision");
  reset();inbox.put(message("logged-out","persona-a",now));beforeResponse=()->MomentsInboxPlugin.clear(service);poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty()&&!MomentsInboxPlugin.prefs.getBoolean("enabled",false),"clear during fetch blocks delivery and does not restore old settings");
  reset();inbox.put(message("old-token","persona-a",now));String old=SecureCredentialsPlugin.credential;beforeResponse=()->SecureCredentialsPlugin.credential="rotated-before-configure";poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"persisted token switch prevents notification before its configure bridge call");SecureCredentialsPlugin.credential=old;
  reset();inbox.put(message("foreground","persona-a",now));beforeResponse=()->MomentsInboxPlugin.foreground=true;poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"returning to foreground during fetch prevents duplicate foreground delivery");
  reset();MomentsInboxJobService cancelled=new MomentsInboxJobService();inbox.put(message("cancelled","persona-a",now));beforeResponse=()->cancelled.onStopJob(new android.app.job.JobParameters());expectFailure(poll,cancelled);check(TaskNotificationsPlugin.ids.isEmpty()&&"SYSTEM_STOPPED".equals(MomentsInboxPlugin.diagnostics.getString("lastOutcome","")),"cancelled streaming response cannot deliver or overwrite newer cancellation status");cancelled.onDestroy();
  reset();inbox.put(message("valid-before-bad","persona-a",now)).put(message("bad","persona-a",now).put("postId","mismatch"));expectFailure(poll,service);check(TaskNotificationsPlugin.ids.isEmpty(),"schema-invalid suffix prevents partial notification from earlier valid entries");
  reset();inbox.put(message("bad-time","persona-a",now).put("createdAt","not-a-time"));expectFailure(poll,service);check(TaskNotificationsPlugin.ids.isEmpty(),"wrong-type timestamps are rejected");
  reset();inbox.put(message("big-avatar","persona-a",now).put("avatar","data:image/png;base64,"+"A".repeat(300_000)));poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.size()==1,"valid inline avatars above 256KiB do not break the bounded Moments reader");
  reset();inbox.put(message("oversized","persona-a",now).put("avatar","A".repeat(2_800_001)));expectFailure(poll,service);check(TaskNotificationsPlugin.ids.isEmpty(),"oversized avatar is rejected before any delivery");
  reset();for(int i=0;i<101;i++)inbox.put(message("limit-"+i,"persona-a",now));expectFailure(poll,service);check(TaskNotificationsPlugin.ids.isEmpty(),"response entry limit is enforced without partial notification");
  reset();failResponse=true;expectFailure(poll,service);check("REQUEST_FAILED".equals(MomentsInboxPlugin.diagnostics.getString("lastOutcome","")),"current session network failure is observable");
  reset();failResponse=true;beforeResponseCode=()->{MomentsInboxPlugin.prefs.edit().putString("userId","account-b").putLong("revision",2).commit();MomentsInboxPlugin.recordStatus(service,null,"SCHEDULED");};expectFailure(poll,service);check("SCHEDULED".equals(MomentsInboxPlugin.diagnostics.getString("lastOutcome","")),"old-account network exception cannot overwrite newly configured status");
  for(int rejected:new int[]{401,403}){reset();responseCode=rejected;poll.invoke(service,0L);check(!MomentsInboxPlugin.prefs.getBoolean("enabled",false)&&"SESSION_REJECTED".equals(MomentsInboxPlugin.diagnostics.getString("lastOutcome","")),"current-account authentication refusal clears only Moments polling");}
  for(int rejected:new int[]{401,403}){reset();String before=SecureCredentialsPlugin.credential;responseCode=rejected;beforeResponseCode=()->SecureCredentialsPlugin.credential="rotated-before-old-refusal";poll.invoke(service,0L);check(MomentsInboxPlugin.prefs.getBoolean("enabled",false),"old-token authentication refusal cannot clear newly persisted session");SecureCredentialsPlugin.credential=before;}
  check(MomentsInboxPlugin.notificationId("account-a","post-a")==ID_PLACEHOLDER,"native notification ID matches frontend FNV1a account/post key");
  check(MomentsInboxPlugin.notificationId("account-a","星🌟")==UNICODE_ID_PLACEHOLDER,"native notification ID matches frontend UTF-16 hashing");
  service.onDestroy();System.out.println("PASS Moments inbox real Java JobService: "+assertions+" assertions (host adapters; no device delivery claim)");
 }
}`
    .replace("UNICODE_ID_PLACEHOLDER", String(hash("moments:account-a:星🌟")))
    .replace("ID_PLACEHOLDER", String(hash("moments:account-a:post-a"))),
);
function hash(value) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++)
    result = Math.imul(result ^ value.charCodeAt(index), 16777619);
  return result & 0x7fffffff || 1;
}
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/MomentsInboxResponseReader.java",
  ),
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/MomentsInboxJobService.java",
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
      "com.stellatalk.app.MomentsInboxHarness",
      join(work, "state"),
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
