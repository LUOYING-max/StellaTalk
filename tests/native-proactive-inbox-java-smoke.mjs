import "./native-task-java-smoke.mjs";
import { androidJsonReaderAdapters } from "./native-proactive-reader-java-smoke.mjs";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Reuse the scheduler harness's JSON/Android adapters, then execute the real
// proactive inbox JobService. No provider request, device notification, or APK.
const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache/native-proactive-inbox-harness");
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
    "android/app/src/main/java/com/stellatalk/app/ProactiveInboxPlugin.java",
  ),
  "utf8",
);
const notificationId = plugin.match(
  /static int notificationId\([\s\S]*?\n {4}}/,
)?.[0];
if (!notificationId)
  throw new Error("Missing production proactive notification ID method.");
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
  "com/stellatalk/app/ProactiveInboxPlugin.java",
  `package com.stellatalk.app;
public class ProactiveInboxPlugin {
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
 static boolean postMessage(android.content.Context c,int id,String name,String body,String avatar,String title,String conversation){if(!allowed)return false;if(failures>0){failures--;return false;}ids.add(id);bodies.add(body);return true;}
}`,
);
source(
  "com/stellatalk/app/ProactiveInboxHarness.java",
  `package com.stellatalk.app;
import java.net.*;import java.io.*;import java.lang.reflect.*;import java.nio.charset.StandardCharsets;import org.json.*;
public class ProactiveInboxHarness {
 static JSONArray inbox=new JSONArray(),policies=new JSONArray();static Runnable beforeResponse,beforeResponseCode;static boolean failResponse;static int responseCode=200,requests,assertions;
 static void check(boolean condition,String label){assertions++;if(!condition)throw new AssertionError(label);}
 static JSONObject message(String id,String chat,long time){return new JSONObject().put("id",id).put("conversationId",chat).put("senderName","伙伴").put("content",id).put("avatar","星").put("createdAt",time).put("readAt",null).put("notificationsEnabled",true);}
 static JSONObject policy(String chat){return new JSONObject().put("conversationId",chat).put("enabled",true).put("notificationsEnabled",true).put("quietStart","00:00").put("quietEnd","00:00").put("timezone","UTC");}
 static void reset(){inbox=new JSONArray();policies=new JSONArray();ProactiveInboxPlugin.foreground=false;ProactiveInboxPlugin.prefs=new android.content.SharedPreferences();ProactiveInboxPlugin.diagnostics=new android.content.SharedPreferences();ProactiveInboxPlugin.prefs.edit().putBoolean("enabled",true).putString("userId","account-a").putString("api","http://inbox.test").putString("tokenHash",SecureCredentialsPlugin.credential).putLong("revision",1).commit();TaskNotificationsPlugin.ids.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.allowed=true;TaskNotificationsPlugin.failures=0;requests=0;responseCode=200;failResponse=false;beforeResponse=null;beforeResponseCode=null;}
 static void expectPollFailure(Method poll,ProactiveInboxJobService service)throws Exception{boolean failed=false;try{poll.invoke(service,0L);}catch(InvocationTargetException expected){failed=expected.getCause() instanceof IOException;}check(failed,"network fixture reaches the production failure path");}
 public static void main(String[] args)throws Exception{
  new android.content.Context(new File(args[0]));
  URL.setURLStreamHandlerFactory(protocol->"http".equals(protocol)?new URLStreamHandler(){protected URLConnection openConnection(URL url){return new HttpURLConnection(url){public void disconnect(){}public boolean usingProxy(){return false;}public void connect(){}public int getResponseCode()throws IOException{if(ProactiveInboxHarness.beforeResponseCode!=null){Runnable callback=ProactiveInboxHarness.beforeResponseCode;ProactiveInboxHarness.beforeResponseCode=null;callback.run();}if(ProactiveInboxHarness.failResponse)throw new IOException("fixture network failure");return ProactiveInboxHarness.responseCode;}public InputStream getInputStream(){requests++;if(beforeResponse!=null){Runnable callback=beforeResponse;beforeResponse=null;callback.run();}JSONArray result=url.getPath().endsWith("/inbox")?inbox:policies;return new ByteArrayInputStream(new JSONObject().put("data",result).toString().getBytes(StandardCharsets.UTF_8));}};}}:null);
  ProactiveInboxJobService service=new ProactiveInboxJobService();Method poll=ProactiveInboxJobService.class.getDeclaredMethod("poll",long.class);poll.setAccessible(true);long now=System.currentTimeMillis();
  reset();policies.put(policy("chat-a"));inbox.put(message("first","chat-a",now-1)).put(message("latest","chat-a",now));poll.invoke(service,0L);
  check(TaskNotificationsPlugin.bodies.equals(java.util.Collections.singletonList("latest")),"merge a conversation into its newest system card");
  check(ProactiveInboxPlugin.seen(ProactiveInboxPlugin.prefs).size()==2,"successful merged card acknowledges its message IDs");
  poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.size()==1,"repeated polls never duplicate a delivered card");
  reset();policies.put(policy("chat-a"));inbox.put(message("retry","chat-a",now));TaskNotificationsPlugin.failures=1;poll.invoke(service,0L);
  check(ProactiveInboxPlugin.seen(ProactiveInboxPlugin.prefs).isEmpty(),"failed system delivery remains pending");poll.invoke(service,0L);
  check(TaskNotificationsPlugin.bodies.equals(java.util.Collections.singletonList("retry")),"retry posts only the existing inbox message");
  check("NOTIFIED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastNotificationErrorAt",0)>0,"successful notification retry preserves its prior failure timestamp");
  reset();policies.put(policy("chat-a"));inbox.put(message("permission","chat-a",now));TaskNotificationsPlugin.allowed=false;poll.invoke(service,0L);
  check(ProactiveInboxPlugin.seen(ProactiveInboxPlugin.prefs).isEmpty(),"blocked notification permission does not consume the alert");check("NOTIFICATION_FAILED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastNotificationErrorAt",0)>0,"notification rejection is distinct from successful HTTP inbox synchronization");TaskNotificationsPlugin.allowed=true;poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.size()==1,"allowing notifications recovers a pending alert");
  reset();policies.put(policy("chat-a")).put(policy("chat-b"));inbox.put(message("partial-a","chat-a",now)).put(message("partial-b","chat-b",now));TaskNotificationsPlugin.failures=1;poll.invoke(service,0L);check("PARTIALLY_NOTIFIED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastNotificationAt",0)>0&&ProactiveInboxPlugin.diagnostics.getLong("lastNotificationErrorAt",0)>0&&ProactiveInboxPlugin.seen(ProactiveInboxPlugin.prefs).size()==1,"mixed notification results record both delivery and failure without consuming the failed message");
  reset();for(int i=0;i<4;i++){policies.put(policy("chat-"+i));inbox.put(message("limit-"+i,"chat-"+i,now));}poll.invoke(service,0L);
  check(TaskNotificationsPlugin.ids.size()==3&&ProactiveInboxPlugin.seen(ProactiveInboxPlugin.prefs).size()==3,"one batch is limited to three actual deliveries");poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.size()==4,"messages beyond the batch limit stay pending");
  reset();policies.put(policy("chat-a"));inbox.put(message("old","chat-a",now-86400001L)).put(message("read","chat-a",now).put("readAt",now));poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"expired and read history is discarded while reading and does not create stale cards");
  reset();policies.put(policy("chat-a").put("notificationsEnabled",false));inbox.put(message("muted","chat-a",now));poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"per-chat notification preference is respected");
  reset();ProactiveInboxPlugin.foreground=true;poll.invoke(service,0L);check(requests==0,"background worker leaves foreground delivery to the app");
  reset();policies.put(policy("chat-a"));inbox.put(message("stale-account","chat-a",now));beforeResponse=()->ProactiveInboxPlugin.prefs.edit().putString("userId","account-b").commit();poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"account switch invalidates an in-flight response");
  reset();policies.put(policy("chat-a").put("quietStart","00:00").put("quietEnd","23:59").put("timezone","Invalid/Zone"));inbox.put(message("quiet","chat-a",now));poll.invoke(service,0L);check(TaskNotificationsPlugin.ids.isEmpty(),"invalid quiet-hour timezone never bypasses do-not-disturb");
  reset();failResponse=true;expectPollFailure(poll,service);check("REQUEST_FAILED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastErrorAt",0)>0,"current-account network failure has a real diagnostic timestamp");
  reset();ProactiveInboxJobService cancelled=new ProactiveInboxJobService();failResponse=true;beforeResponseCode=()->cancelled.onStopJob(new android.app.job.JobParameters());expectPollFailure(poll,cancelled);check("SYSTEM_STOPPED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastErrorAt",0)==0,"late network exception cannot overwrite system cancellation");cancelled.onDestroy();
  reset();failResponse=true;beforeResponseCode=()->{ProactiveInboxPlugin.prefs.edit().putString("userId","account-b").putLong("revision",2).commit();ProactiveInboxPlugin.recordStatus(service,"lastScheduledAt","SCHEDULED");};expectPollFailure(poll,service);check("SCHEDULED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastErrorAt",0)==0,"old-account exception cannot overwrite newly configured account status");
  reset();failResponse=true;beforeResponseCode=()->{ProactiveInboxPlugin.prefs.edit().putLong("revision",2).commit();ProactiveInboxPlugin.recordStatus(service,"lastScheduledAt","SCHEDULED");};expectPollFailure(poll,service);check("SCHEDULED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome","")),"old revision exception cannot overwrite the same account reconfiguration");
  reset();String previousCredential=SecureCredentialsPlugin.credential;failResponse=true;beforeResponseCode=()->{SecureCredentialsPlugin.credential="ROTATED_TEST_CREDENTIAL";ProactiveInboxPlugin.recordStatus(service,"lastScheduledAt","SCHEDULED");};expectPollFailure(poll,service);check("SCHEDULED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome","")),"rotated Keystore credential invalidates a late failure even before configure");SecureCredentialsPlugin.credential=previousCredential;
  reset();failResponse=true;beforeResponseCode=()->{ProactiveInboxPlugin.clear(service);ProactiveInboxPlugin.recordStatus(service,null,"DISABLED");};expectPollFailure(poll,service);check("DISABLED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&!ProactiveInboxPlugin.prefs.getBoolean("enabled",false),"logout keeps disabled status when an old request fails late");
  for(int rejected:new int[]{401,403}){reset();responseCode=rejected;poll.invoke(service,0L);check(!ProactiveInboxPlugin.prefs.getBoolean("enabled",false)&&"SESSION_REJECTED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome","")),"authentication refusal stops current-account polling and records its distinct reason");}
  for(int rejected:new int[]{401,403}){reset();String rotatingCredential=SecureCredentialsPlugin.credential;responseCode=rejected;beforeResponseCode=()->{SecureCredentialsPlugin.credential="ROTATED_BEFORE_CONFIGURE";ProactiveInboxPlugin.recordStatus(service,"lastScheduledAt","SCHEDULED");};poll.invoke(service,0L);check(ProactiveInboxPlugin.prefs.getBoolean("enabled",false)&&rotatingCredential.equals(ProactiveInboxPlugin.prefs.getString("tokenHash",""))&&"SCHEDULED".equals(ProactiveInboxPlugin.diagnostics.getString("lastOutcome",""))&&ProactiveInboxPlugin.diagnostics.getLong("lastErrorAt",0)==0,"old-token authentication refusal cannot clear or mark the newly persisted session before configure");SecureCredentialsPlugin.credential=rotatingCredential;}
  check(ProactiveInboxPlugin.notificationId("account-a","chat-a")==ID_PLACEHOLDER,"native notification ID matches frontend FNV1a");
  check(ProactiveInboxPlugin.notificationId("account-a","星🌟")==UNICODE_ID_PLACEHOLDER,"native notification ID matches UTF-16 frontend hashing");
  service.onDestroy();System.out.println("PASS proactive inbox real Java JobService host harness: "+assertions+" assertions (adapters; no device notification)");
 }
}`
    .replace("UNICODE_ID_PLACEHOLDER", String(hash("proactive:account-a:星🌟")))
    .replace("ID_PLACEHOLDER", String(hash("proactive:account-a:chat-a"))),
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
    "android/app/src/main/java/com/stellatalk/app/ProactiveInboxResponseReader.java",
  ),
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/ProactiveInboxJobService.java",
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
      "com.stellatalk.app.ProactiveInboxHarness",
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
