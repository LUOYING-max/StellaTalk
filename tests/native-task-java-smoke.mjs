import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Runs the production Java scheduler/receiver/service/store/runner against host
// adapters. This checks headless dispatch and recovery, not device delivery,
// notification rendering, or hardware Keystore behavior.
const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache", "native-task-java-harness");
const sources = [];
function source(name, text) {
  const file = join(work, "src", name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  sources.push(file);
}
const gsonRoot = join(
  root,
  ".cache/android/gradle-home/caches/modules-2/files-2.1/com.google.code.gson/gson",
);
function files(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory() ? files(join(path, item.name)) : [join(path, item.name)],
  );
}
const gson = files(gsonRoot).find((path) => path.endsWith(".jar"));
if (!gson)
  throw new Error(
    "A locally cached Gson JAR is required; no downloads are performed.",
  );
source(
  "org/json/JSONException.java",
  `package org.json; public class JSONException extends RuntimeException { public JSONException(String s){super(s);} }`,
);
source(
  "org/json/JSONObject.java",
  `package org.json;
import com.google.gson.*;
public class JSONObject {
 final JsonObject v;
 public JSONObject(){v=new JsonObject();}
 public static String quote(String s){return new JsonPrimitive(s).toString();}
 public JSONObject(String s){try{v=JsonParser.parseString(s).getAsJsonObject();}catch(Exception e){throw new JSONException("object");}}
 JSONObject(JsonObject value){v=value;}
 static JsonElement element(Object o){if(o==null)return JsonNull.INSTANCE;if(o instanceof JSONObject)return ((JSONObject)o).v;if(o instanceof JSONArray)return ((JSONArray)o).v;if(o instanceof Boolean)return new JsonPrimitive((Boolean)o);if(o instanceof Number)return new JsonPrimitive((Number)o);return new JsonPrimitive(o.toString());}
 static Object value(JsonElement o){if(o==null||o.isJsonNull())return null;if(o.isJsonObject())return new JSONObject(o.getAsJsonObject());if(o.isJsonArray())return new JSONArray(o.getAsJsonArray());JsonPrimitive p=o.getAsJsonPrimitive();if(p.isBoolean())return p.getAsBoolean();if(p.isNumber())return p.getAsNumber();return p.getAsString();}
 public JSONObject put(String k,Object o){v.add(k,element(o));return this;}
 public Object opt(String k){return value(v.get(k));}
 public boolean has(String k){return v.has(k);}
 public boolean isNull(String k){return !v.has(k)||v.get(k).isJsonNull();}
 public Object remove(String k){return value(v.remove(k));}
 public String getString(String k){if(!v.has(k)||v.get(k).isJsonNull())throw new JSONException(k);return v.get(k).getAsString();}
 public String optString(String k){return optString(k,"");}
 public String optString(String k,String d){try{Object o=opt(k);return o==null?d:o.toString();}catch(Exception e){return d;}}
 public long getLong(String k){try{return v.get(k).getAsLong();}catch(Exception e){throw new JSONException(k);}}
 public long optLong(String k){return optLong(k,0);}
 public long optLong(String k,long d){try{return getLong(k);}catch(Exception e){return d;}}
 public int getInt(String k){return (int)getLong(k);}
 public int optInt(String k){return optInt(k,0);}
 public int optInt(String k,int d){try{return getInt(k);}catch(Exception e){return d;}}
 public double optDouble(String k,double d){try{return v.get(k).getAsDouble();}catch(Exception e){return d;}}
 public boolean getBoolean(String k){try{return v.get(k).getAsBoolean();}catch(Exception e){throw new JSONException(k);}}
 public boolean optBoolean(String k){return optBoolean(k,false);}
 public boolean optBoolean(String k,boolean d){try{return getBoolean(k);}catch(Exception e){return d;}}
 public JSONObject getJSONObject(String k){try{return new JSONObject(v.getAsJsonObject(k));}catch(Exception e){throw new JSONException(k);}}
 public JSONObject optJSONObject(String k){try{JsonObject o=v.getAsJsonObject(k);return o==null?null:new JSONObject(o);}catch(Exception e){return null;}}
 public JSONArray getJSONArray(String k){try{return new JSONArray(v.getAsJsonArray(k));}catch(Exception e){throw new JSONException(k);}}
 public JSONArray optJSONArray(String k){try{JsonArray a=v.getAsJsonArray(k);return a==null?null:new JSONArray(a);}catch(Exception e){return null;}}
 public JSONArray names(){if(v.size()==0)return null;JSONArray a=new JSONArray();for(String k:v.keySet())a.put(k);return a;}
 public String toString(){return v.toString();}
}`,
);
source(
  "org/json/JSONArray.java",
  `package org.json; import com.google.gson.*;
public class JSONArray {
 final JsonArray v; public JSONArray(){v=new JsonArray();}public JSONArray(String s){try{v=JsonParser.parseString(s).getAsJsonArray();}catch(Exception e){throw new JSONException("array");}}JSONArray(JsonArray a){v=a;}
 public JSONArray put(Object o){v.add(JSONObject.element(o));return this;}public int length(){return v.size();}
 public Object get(int i){try{return JSONObject.value(v.get(i));}catch(Exception e){throw new JSONException("index");}}
 public JSONObject getJSONObject(int i){try{return new JSONObject(v.get(i).getAsJsonObject());}catch(Exception e){throw new JSONException("object");}}
 public JSONObject optJSONObject(int i){try{return getJSONObject(i);}catch(Exception e){return null;}}
 public String getString(int i){return v.get(i).getAsString();}public int optInt(int i,int d){try{return v.get(i).getAsInt();}catch(Exception e){return d;}}
 public String toString(){return v.toString();}
}`,
);
source(
  "android/content/Context.java",
  `package android.content; import java.io.File; public class Context {public static final int MODE_PRIVATE=0;public static final String ALARM_SERVICE="alarm",POWER_SERVICE="power",NOTIFICATION_SERVICE="notification";public static Context current;public final File root;public Context(){root=current.root;}public Context(File f){root=f;f.mkdirs();current=this;}public File getNoBackupFilesDir(){return root;}public Context getApplicationContext(){return current;}public Object getSystemService(String name){return ALARM_SERVICE.equals(name)?android.app.AlarmManager.instance:POWER_SERVICE.equals(name)?new android.os.PowerManager():android.app.NotificationManager.instance;}public <T>T getSystemService(Class<T> type){return type.cast(type==android.app.NotificationManager.class?android.app.NotificationManager.instance:new android.os.PowerManager());}public SharedPreferences getSharedPreferences(String n,int mode){return new SharedPreferences();}public String getPackageName(){return "com.stellatalk.app";}}`,
);
source(
  "android/content/SharedPreferences.java",
  `package android.content; public class SharedPreferences {static final java.util.Map<String,Object> values=new java.util.concurrent.ConcurrentHashMap<>();public String getString(String k,String d){Object v=values.get(k);return v instanceof String?(String)v:d;}public long getLong(String k,long d){Object v=values.get(k);return v instanceof Number?((Number)v).longValue():d;}public Editor edit(){return new Editor();}public static class Editor {public Editor putString(String k,String v){values.put(k,v);return this;}public Editor putLong(String k,long v){values.put(k,v);return this;}public Editor remove(String k){values.remove(k);return this;}public void apply(){}}}`,
);
source(
  "android/content/Intent.java",
  `package android.content; public class Intent {public static final String ACTION_BOOT_COMPLETED="boot",ACTION_TIME_CHANGED="time",ACTION_TIMEZONE_CHANGED="zone",ACTION_MY_PACKAGE_REPLACED="replaced";public static final int FLAG_ACTIVITY_CLEAR_TOP=0x04000000,FLAG_ACTIVITY_SINGLE_TOP=0x20000000;public final java.util.Map<String,Object> extras=new java.util.HashMap<>();public String action;public android.net.Uri data;public Class<?> target;public int flags;public Intent(){}public Intent(Context c,Class<?> t){target=t;}public Intent(String a,android.net.Uri u){action=a;data=u;}public Intent setAction(String a){action=a;return this;}public Intent setData(android.net.Uri u){data=u;return this;}public Intent addFlags(int f){flags|=f;return this;}public String getAction(){return action;}public Intent putExtra(String k,String v){extras.put(k,v);return this;}public Intent putExtra(String k,long v){extras.put(k,v);return this;}public String getStringExtra(String k){return (String)extras.get(k);}public long getLongExtra(String k,long d){Object v=extras.get(k);return v instanceof Number?((Number)v).longValue():d;}}`,
);
source(
  "android/content/BroadcastReceiver.java",
  `package android.content; public abstract class BroadcastReceiver {public abstract void onReceive(Context c,Intent i);public PendingResult goAsync(){return new PendingResult();}public static class PendingResult {public void finish(){}}}`,
);
source(
  "android/net/Uri.java",
  `package android.net; public class Uri {final String value;public Uri(String s){value=s;}public static Uri parse(String s){return new Uri(s);}public String toString(){return value;}public static class Builder {String value="";public Builder scheme(String s){value=s+"://";return this;}public Builder authority(String s){value+=s;return this;}public Builder appendPath(String s){value+="/"+s;return this;}public Uri build(){return new Uri(value);}}}`,
);
source(
  "android/os/Build.java",
  `package android.os; public class Build {public static class VERSION {public static int SDK_INT=35;}public static class VERSION_CODES {public static final int M=23,N=24,O=26,S=31;}}`,
);
source(
  "android/os/IBinder.java",
  `package android.os; public interface IBinder {}`,
);
source(
  "android/os/Looper.java",
  `package android.os; public class Looper {public static Looper getMainLooper(){return new Looper();}}`,
);
source(
  "android/os/Handler.java",
  `package android.os; public class Handler {public Handler(Looper l){}public boolean post(Runnable r){r.run();return true;}public boolean postDelayed(Runnable r,long d){return true;}public void removeCallbacks(Runnable r){}}`,
);
source(
  "android/os/PowerManager.java",
  `package android.os; public class PowerManager {public static final int PARTIAL_WAKE_LOCK=1;public boolean isIgnoringBatteryOptimizations(String p){return false;}public WakeLock newWakeLock(int level,String tag){return new WakeLock();}public static class WakeLock {boolean held;public void setReferenceCounted(boolean b){}public void acquire(long ms){held=true;}public boolean isHeld(){return held;}public void release(){held=false;}}}`,
);
source(
  "android/app/AlarmManager.java",
  `package android.app;
public class AlarmManager {
 public static final AlarmManager instance=new AlarmManager();
 public static final int RTC_WAKEUP=0;
 public static final String ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED="alarmPermission";
 public boolean allowed=true,failNextSet;
 public final java.util.Map<String,Long> alarms=new java.util.concurrent.ConcurrentHashMap<>();
 public final java.util.Map<String,String> modes=new java.util.concurrent.ConcurrentHashMap<>();
 public final java.util.Map<String,PendingIntent> operations=new java.util.concurrent.ConcurrentHashMap<>();
 public final java.util.Map<String,AlarmClockInfo> alarmClocks=new java.util.concurrent.ConcurrentHashMap<>();
 public static class AlarmClockInfo {
  final long triggerTime;final PendingIntent showIntent;
  public AlarmClockInfo(long when,PendingIntent show){triggerTime=when;showIntent=show;}
  public long getTriggerTime(){return triggerTime;}
  public PendingIntent getShowIntent(){return showIntent;}
 }
 public boolean canScheduleExactAlarms(){return allowed;}
 public void cancel(PendingIntent p){alarms.remove(p.key);modes.remove(p.key);operations.remove(p.key);alarmClocks.remove(p.key);}
 private void register(long when,PendingIntent p,String mode,AlarmClockInfo clock){
  if(failNextSet){failNextSet=false;throw new IllegalStateException("alarm binder failed");}
  alarms.put(p.key,when);modes.put(p.key,mode);operations.put(p.key,p);
  if(clock==null)alarmClocks.remove(p.key);else alarmClocks.put(p.key,clock);
 }
 public void setAlarmClock(AlarmClockInfo clock,PendingIntent p){register(clock.getTriggerTime(),p,"alarmClock",clock);}
 public void setExactAndAllowWhileIdle(int t,long when,PendingIntent p){register(when,p,"exactIdle",null);}
 public void setExact(int t,long when,PendingIntent p){register(when,p,"exact",null);}
 public void reset(){alarms.clear();modes.clear();operations.clear();alarmClocks.clear();failNextSet=false;}
}`,
);
source(
  "android/app/PendingIntent.java",
  `package android.app; import android.content.*;
public class PendingIntent {
 public static final int FLAG_IMMUTABLE=1,FLAG_NO_CREATE=2,FLAG_UPDATE_CURRENT=4;
 static final java.util.Map<String,PendingIntent> all=new java.util.HashMap<>();
 public final String key,kind;public final int flags;public Intent intent;
 PendingIntent(String k,Intent i,String kind,int flags){key=k;intent=i;this.kind=kind;this.flags=flags;}
 private static PendingIntent get(String kind,int code,Intent i,int flags){
  String identity=i.action+":"+(i.data==null?"":i.data.toString());
  String key="broadcast".equals(kind)?identity:kind+":"+code+":"+identity;
  PendingIntent p=all.get(key);
  if(p==null&&(flags&FLAG_NO_CREATE)==0){p=new PendingIntent(key,i,kind,flags);all.put(key,p);}
  else if(p!=null&&(flags&FLAG_UPDATE_CURRENT)!=0)p.intent=i;
  return p;
 }
 public static PendingIntent getBroadcast(Context c,int code,Intent i,int flags){return get("broadcast",code,i,flags);}
 public static PendingIntent getActivity(Context c,int code,Intent i,int flags){return get("activity",code,i,flags);}
 public void cancel(){all.remove(key);}
}`,
);
source(
  "android/app/Notification.java",
  `package android.app; public class Notification {public static final int VISIBILITY_PRIVATE=0;}`,
);
source(
  "android/app/NotificationChannel.java",
  `package android.app; public class NotificationChannel {public final String id;public NotificationChannel(String id,String n,int i){this.id=id;}public void setDescription(String s){}public void setSound(Object x,Object y){}public void enableVibration(boolean b){}public void setShowBadge(boolean b){}public void setLockscreenVisibility(int i){}}`,
);
source(
  "android/app/NotificationManager.java",
  `package android.app; public class NotificationManager {public static final NotificationManager instance=new NotificationManager();public static final int IMPORTANCE_LOW=2;final java.util.Map<String,NotificationChannel> channels=new java.util.HashMap<>();public NotificationChannel getNotificationChannel(String id){return channels.get(id);}public void createNotificationChannel(NotificationChannel c){channels.put(c.id,c);}}`,
);
source(
  "android/app/Service.java",
  `package android.app; import android.content.*;public class Service extends Context {public static final int START_NOT_STICKY=2,STOP_FOREGROUND_REMOVE=1;public static volatile int foregroundCount;public void onCreate(){}public int onStartCommand(Intent i,int f,int id){return 0;}public void onDestroy(){}public void onTimeout(int id){}public void onTimeout(int id,int t){}public android.os.IBinder onBind(Intent i){return null;}public void startForeground(int id,Notification n){foregroundCount++;}public void startForeground(int id,Notification n,int type){foregroundCount++;}public void stopForeground(int f){}public void stopForeground(boolean b){}public void stopSelf(){}}`,
);
source(
  "android/app/Activity.java",
  `package android.app;public class Activity {public void runOnUiThread(Runnable r){r.run();}public boolean isFinishing(){return false;}public void startActivity(android.content.Intent i){}}`,
);
source(
  "android/content/pm/ServiceInfo.java",
  `package android.content.pm;public class ServiceInfo {public static final int FOREGROUND_SERVICE_TYPE_SPECIAL_USE=0x40000000;}`,
);
source(
  "android/provider/Settings.java",
  `package android.provider;public class Settings {public static final String ACTION_REQUEST_SCHEDULE_EXACT_ALARM="alarmSettings",ACTION_APPLICATION_DETAILS_SETTINGS="appSettings";}`,
);
source(
  "androidx/core/content/ContextCompat.java",
  `package androidx.core.content;public class ContextCompat {public static volatile android.content.Intent started;public static boolean failStart;public static Object startForegroundService(android.content.Context c,android.content.Intent i){if(failStart)throw new IllegalStateException("background start rejected");started=i;return null;}}`,
);
source(
  "androidx/core/app/NotificationCompat.java",
  `package androidx.core.app;public class NotificationCompat {public static final String CATEGORY_SERVICE="service";public static final int PRIORITY_LOW=-1,VISIBILITY_PRIVATE=0,FOREGROUND_SERVICE_IMMEDIATE=1;public static class Builder {public Builder(android.content.Context c,String s){}public Builder setSmallIcon(int i){return this;}public Builder setContentTitle(String s){return this;}public Builder setContentText(String s){return this;}public Builder setCategory(String s){return this;}public Builder setPriority(int i){return this;}public Builder setVisibility(int i){return this;}public Builder setSilent(boolean b){return this;}public Builder setOnlyAlertOnce(boolean b){return this;}public Builder setOngoing(boolean b){return this;}public Builder setForegroundServiceBehavior(int i){return this;}public android.app.Notification build(){return new android.app.Notification();}}}`,
);
source(
  "com/getcapacitor/JSObject.java",
  `package com.getcapacitor;public class JSObject extends org.json.JSONObject {}`,
);
source(
  "com/getcapacitor/Plugin.java",
  `package com.getcapacitor;public class Plugin {public android.content.Context getContext(){return android.content.Context.current;}public android.app.Activity getActivity(){return null;}public void load(){}protected void handleOnDestroy(){}}`,
);
source(
  "com/getcapacitor/PluginCall.java",
  `package com.getcapacitor;public class PluginCall {public org.json.JSONObject getData(){return new org.json.JSONObject();}public void reject(String s,String c){}public void resolve(){}public void resolve(JSObject o){}}`,
);
source(
  "com/getcapacitor/PluginMethod.java",
  `package com.getcapacitor;public @interface PluginMethod {}`,
);
source(
  "com/getcapacitor/annotation/CapacitorPlugin.java",
  `package com.getcapacitor.annotation;public @interface CapacitorPlugin {String name();}`,
);
source(
  "com/stellatalk/app/R.java",
  `package com.stellatalk.app;public class R {public static class drawable {public static final int ic_stat_stellatalk=1;}}`,
);
source(
  "com/stellatalk/app/MainActivity.java",
  `package com.stellatalk.app;public class MainActivity extends android.app.Activity {}`,
);
source(
  "com/stellatalk/app/TaskNotificationsPlugin.java",
  `package com.stellatalk.app;public class TaskNotificationsPlugin {public static boolean allowed=true,visible=false;static boolean isApplicationVisible(){return visible;}public static int failPosts,attempts;public static final java.util.List<String> bodies=new java.util.concurrent.CopyOnWriteArrayList<>(),statuses=new java.util.concurrent.CopyOnWriteArrayList<>(),names=new java.util.concurrent.CopyOnWriteArrayList<>(),avatars=new java.util.concurrent.CopyOnWriteArrayList<>();static boolean canPostMessages(android.content.Context c){return allowed;}static boolean canShowHeadsUp(android.content.Context c){return allowed;}static boolean deliver(){attempts++;if(failPosts>0){failPosts--;return false;}return allowed;}static boolean postMessage(android.content.Context c,int id,String n,String body,String a,String g,String conversation){if(!deliver())return false;bodies.add(body);names.add(n);avatars.add(a);return true;}static boolean postTaskStatus(android.content.Context c,int id,String title,String body,String conversation){if(!deliver())return false;statuses.add(title+":"+body);return true;}}`,
);
source(
  "android/os/SystemClock.java",
  `package android.os; public class SystemClock {public static long elapsedRealtime(){return System.nanoTime()/1000000;}}`,
);
source(
  "android/util/Base64.java",
  `package android.util; public class Base64 {public static final int NO_WRAP=2;public static String encodeToString(byte[] a,int f){return java.util.Base64.getEncoder().encodeToString(a);}public static byte[] decode(String s,int f){return java.util.Base64.getDecoder().decode(s);}}`,
);
source(
  "android/util/AtomicFile.java",
  `package android.util; import java.io.*; public class AtomicFile {final File f,b;public AtomicFile(File a){f=a;b=new File(a.getPath()+".bak");}public File getBaseFile(){return f;}public FileInputStream openRead()throws IOException{if(b.exists()){f.delete();b.renameTo(f);}return new FileInputStream(f);}public FileOutputStream startWrite()throws IOException{if(f.exists()&&!b.exists()&&!f.renameTo(b))throw new IOException("backup");return new FileOutputStream(f);}public void finishWrite(FileOutputStream o)throws IOException{o.getFD().sync();o.close();b.delete();}public void failWrite(FileOutputStream o)throws IOException{o.close();f.delete();b.renameTo(f);}public void delete(){f.delete();b.delete();}}`,
);
source(
  "android/security/keystore/KeyProperties.java",
  `package android.security.keystore; public class KeyProperties {public static final String KEY_ALGORITHM_AES="AES",BLOCK_MODE_GCM="GCM",ENCRYPTION_PADDING_NONE="NoPadding";public static final int PURPOSE_ENCRYPT=1,PURPOSE_DECRYPT=2;}`,
);
source(
  "android/security/keystore/KeyGenParameterSpec.java",
  `package android.security.keystore; import java.security.spec.AlgorithmParameterSpec; public class KeyGenParameterSpec implements AlgorithmParameterSpec {public String alias;public static class Builder {final String a;public Builder(String a,int p){this.a=a;}public Builder setBlockModes(String... x){return this;}public Builder setEncryptionPaddings(String... x){return this;}public Builder setKeySize(int x){return this;}public Builder setUserAuthenticationRequired(boolean x){return this;}public KeyGenParameterSpec build(){KeyGenParameterSpec p=new KeyGenParameterSpec();p.alias=a;return p;}}}`,
);
source(
  "com/stellatalk/app/SecureCredentialsPlugin.java",
  `package com.stellatalk.app; import android.content.Context; public class SecureCredentialsPlugin {public static String credential="TEST_TRANSIENT_CREDENTIAL";public static String accountCredential="TEST_ACCOUNT_CREDENTIAL";public static String readValue(Context c,String r){return "account:session:token:v1".equals(r)?accountCredential:credential;}}`,
);
source(
  "com/stellatalk/app/NativeTaskHarness.java",
  String.raw`package com.stellatalk.app;
import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import java.io.*;import java.net.*;import java.nio.charset.StandardCharsets;import java.nio.file.*;import java.security.*;import java.security.cert.Certificate;import java.security.spec.AlgorithmParameterSpec;import java.time.Instant;import java.util.*;import java.util.concurrent.*;import javax.crypto.*;import org.json.*;
public class NativeTaskHarness {
 static int assertions; static final Map<String,Key> KEYS=new HashMap<>();
 static final String HARNESS_ACCOUNT="harness-account";
 static final String IMAGE_AVATAR="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7x8AAAAASUVORK5CYII=";
 static void check(boolean value,String message){assertions++;if(!value)throw new AssertionError(message);}
 static class BridgeCall extends com.getcapacitor.PluginCall {final JSONObject data;final CountDownLatch completed=new CountDownLatch(1);volatile JSONObject result;volatile String error;BridgeCall(JSONObject data){this.data=data;}@Override public JSONObject getData(){return data;}@Override public void resolve(){completed.countDown();}@Override public void resolve(com.getcapacitor.JSObject result){this.result=result;completed.countDown();}@Override public void reject(String message,String code){error=code;completed.countDown();}void await()throws Exception{check(completed.await(3,TimeUnit.SECONDS),"native bridge resolves without a page heartbeat");}}
 // Binding consumes a durable revision. Offset the old fixture revisions once
 // so their relative stale-snapshot semantics remain unchanged.
 static void sync(Context context,long revision,JSONArray tasks)throws Exception {NativeTaskStore.setAccount(context,HARNESS_ACCOUNT);NativeTaskStore.sync(context,revision+1,tasks);}
 public static class StoreSpi extends KeyStoreSpi {public Key engineGetKey(String a,char[] p){return KEYS.get(a);}public Certificate[] engineGetCertificateChain(String a){return null;}public Certificate engineGetCertificate(String a){return null;}public Date engineGetCreationDate(String a){return new Date();}public void engineSetKeyEntry(String a,Key k,char[] p,Certificate[] c){KEYS.put(a,k);}public void engineSetKeyEntry(String a,byte[] b,Certificate[] c){}public void engineSetCertificateEntry(String a,Certificate c){}public void engineDeleteEntry(String a){KEYS.remove(a);}public Enumeration<String> engineAliases(){return Collections.enumeration(KEYS.keySet());}public boolean engineContainsAlias(String a){return KEYS.containsKey(a);}public int engineSize(){return KEYS.size();}public boolean engineIsKeyEntry(String a){return KEYS.containsKey(a);}public boolean engineIsCertificateEntry(String a){return false;}public String engineGetCertificateAlias(Certificate c){return null;}public void engineStore(OutputStream o,char[] p){}public void engineLoad(InputStream i,char[] p){}}
 public static class Generator extends KeyGeneratorSpi {String alias;protected void engineInit(SecureRandom r){}protected void engineInit(int size,SecureRandom r){}protected void engineInit(AlgorithmParameterSpec s,SecureRandom r){alias=((KeyGenParameterSpec)s).alias;}protected SecretKey engineGenerateKey(){try{KeyGenerator k=KeyGenerator.getInstance("AES");k.init(256);SecretKey key=k.generateKey();KEYS.put(alias,key);return key;}catch(Exception e){throw new RuntimeException(e);}}}
 static class AndroidProvider extends Provider {AndroidProvider(){super("AndroidKeyStore",1.0,"Host adapter");put("KeyStore.AndroidKeyStore",StoreSpi.class.getName());put("KeyGenerator.AES",Generator.class.getName());}}
 static final Queue<String> RESPONSES=new ConcurrentLinkedQueue<>(),RETRY_AFTER=new ConcurrentLinkedQueue<>();static final Queue<Integer> STATUSES=new ConcurrentLinkedQueue<>();static final List<FakeHttp> REQUESTS=Collections.synchronizedList(new ArrayList<>());static volatile FakeHttp latest;static volatile Runnable afterProviderResponse;
 static final List<ModelHttp> MODEL_REQUESTS=new ArrayList<>();
 static class ModelHttp extends HttpURLConnection {
  final Map<String,String> headers=new HashMap<>();
  ModelHttp(URL u){super(u);MODEL_REQUESTS.add(this);}
  public void disconnect(){}
  public boolean usingProxy(){return false;}
  public void connect(){}
  public void setRequestProperty(String k,String v){headers.put(k,v);}
  public int getResponseCode(){return 200;}
  public InputStream getInputStream(){return new ByteArrayInputStream("{\"max_output_tokens\":131072}".getBytes(StandardCharsets.UTF_8));}
 }
 static class FakeHttp extends HttpURLConnection {final ByteArrayOutputStream body=new ByteArrayOutputStream();final Map<String,String> headers=new HashMap<>();final int status;final String retryAfter;volatile boolean closed;FakeHttp(URL u){super(u);Integer s=STATUSES.poll();status=s==null?200:s;retryAfter=RETRY_AFTER.poll();REQUESTS.add(this);latest=this;}public void disconnect(){closed=true;}public boolean usingProxy(){return false;}public void connect(){}public void setRequestProperty(String k,String v){headers.put(k,v);}public String getHeaderField(String k){return "Retry-After".equals(k)?retryAfter:null;}public OutputStream getOutputStream(){return body;}public int getResponseCode(){return status;}public InputStream getErrorStream(){return getInputStream();}public InputStream getInputStream(){Runnable callback=afterProviderResponse;afterProviderResponse=null;if(callback!=null)callback.run();String response=RESPONSES.poll();if("BLOCK".equals(response))return new InputStream(){public int read()throws IOException{while(!closed){try{Thread.sleep(5);}catch(InterruptedException e){Thread.currentThread().interrupt();throw new IOException("interrupted");}}throw new IOException("cancelled");}};return new ByteArrayInputStream((response==null?"{\"choices\":[{\"message\":{\"content\":\"回复正文\"}}]}":response).getBytes(StandardCharsets.UTF_8));}}
 static JSONObject task(String type)throws Exception {long now=System.currentTimeMillis();JSONObject schedule=new JSONObject().put("id","s1").put("name","任务").put("enabled",true).put("scheduleType","once").put("localTime","10:00").put("weekdays",new JSONArray()).put("nextRunAt",now-1000).put("timezone","Asia/Shanghai").put("targetType","persona").put("targetId","p1").put("prompt","请给我一句问候").put("notificationEnabled",true).put("missedPolicy","latest").put("updatedAt",now-2000);
 JSONObject connection=new JSONObject().put("id","c1").put("providerType",type).put("baseUrl","https://provider.example/v1").put("apiKeyRef","ref1").put("defaultModel","model1").put("enabled",true).put("requestTimeoutMs",20000);
 JSONObject persona=new JSONObject().put("id","p1").put("name","小星").put("avatar","🌟").put("systemPrompt","你是小星").put("connectionId","c1").put("model","model1").put("temperature",.7).put("maxOutputTokens",1024).put("memoryEnabled",true);
 return new JSONObject().put("accountId",HARNESS_ACCOUNT).put("schedule",schedule).put("conversation",new JSONObject().put("id","conversation1").put("kind","private").put("title","与小星的对话").put("personaId","p1").put("createdAt",now-2000).put("lastMessageAt",now-2000)).put("settings",new JSONObject().put("historyEnabled",true)).put("personas",new JSONArray().put(persona)).put("connections",new JSONArray().put(connection)).put("members",new JSONArray()).put("messages",new JSONArray());}
 static JSONObject group(String policy)throws Exception {JSONObject t=task("openai");t.getJSONObject("schedule").put("targetType","space").put("targetId","space1");t.getJSONObject("conversation").put("kind","group").put("spaceId","space1");JSONObject p2=new JSONObject(t.getJSONArray("personas").getJSONObject(0).toString()).put("id","p2").put("name","月亮").put("avatar","🌙");t.getJSONArray("personas").put(p2);t.put("members",new JSONArray().put(new JSONObject().put("personaId","p1").put("sortOrder",0).put("isModerator",true)).put(new JSONObject().put("personaId","p2").put("sortOrder",1)));t.put("space",new JSONObject().put("id","space1").put("name","测试群").put("groupPrompt","礼貌讨论").put("turnPolicy",policy).put("maxRounds",1).put("maxCalls",5));return t;}
 static String open(String text){return new JSONObject().put("choices",new JSONArray().put(new JSONObject().put("message",new JSONObject().put("content",text)))).toString();}
 static JSONObject run(Context c,JSONObject t,String id)throws Exception {if(readState(c).optString("accountId").isEmpty())NativeTaskStore.setAccount(c,HARNESS_ACCOUNT);return NativeTaskRunner.run(c,t,id);}
 static void snapshotAccountTests(Context context)throws Exception {
  JSONObject wrong=task("openai");wrong.put("accountId","other-account");run(context,wrong,"snapshot-wrong-account");check(REQUESTS.isEmpty(),"wrong account snapshot cannot execute");
 }
 static void checkTime(String instant,String zone,String expectedDate,String expectedOffset){
  String actual=NativeTaskRunner.currentTimeContext(Instant.parse(instant).toEpochMilli(),TimeZone.getTimeZone(zone));
  check(actual.startsWith("当前日期和时间："+expectedDate+"\n时区："+zone+"（"+expectedOffset+"）\n"),"request time formats local date, weekday, zone and offset: "+instant+" / "+zone);
  check(actual.contains("今天、昨天、明天")&&actual.contains("内部时间参照")&&actual.contains("不是用户要求报时"),"request time is internal relative-date context rather than a request to report the time");
 }
 static String requestSystem(JSONObject payload,String provider)throws Exception {
  if("anthropic".equals(provider))return payload.getString("system");
  if("gemini".equals(provider))return payload.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text");
  return payload.getJSONArray("messages").getJSONObject(0).getString("content");
 }
 static String requestUser(JSONObject payload,String provider)throws Exception {
  if("gemini".equals(provider))return payload.getJSONArray("contents").getJSONObject(0).getJSONArray("parts").getJSONObject(0).getString("text");
  JSONArray messages=payload.getJSONArray("messages");
  for(int i=0;i<messages.length();i++)if("user".equals(messages.getJSONObject(i).optString("role")))return messages.getJSONObject(i).getString("content");
  throw new IllegalStateException("Missing user message");
 }
 static void checkCurrentTime(String system,long before,long after,TimeZone zone)throws Exception {
  String marker="当前日期和时间：";int start=system.indexOf(marker);
  check(start>=0&&start==system.lastIndexOf(marker),"each provider request has exactly one current-time context");
  java.text.SimpleDateFormat format=new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss",Locale.ROOT);format.setTimeZone(zone);
  long captured=format.parse(system.substring(start+marker.length(),start+marker.length()+19)).getTime();
  check(captured>=before-1000&&captured<=after,"native time is captured at this request, not schedule occurrence or saved message time");
  check(system.contains("时区："+zone.getID()+"（"),"provider system context uses the task's canonical timezone");
 }
 static void identityTests(Context context)throws Exception {
  String document="你叫铛铛，这是你的本名。性格温柔；故事里的朋友叫小满。";
  String memory="铛铛曾陪用户散步，小满送过一本书。";
  String historical="我是铛铛，小满是我的朋友。";
  for(String provider:new String[]{"openai","anthropic","gemini"}){
   REQUESTS.clear();RESPONSES.clear();JSONObject t=task(provider);
   t.getJSONArray("personas").getJSONObject(0).put("name","灵感").put("systemPrompt",document).put("memory",memory);
   t.getJSONArray("messages").put(new JSONObject().put("id","old-name").put("senderType","assistant").put("senderPersonaId","p1").put("status","sent").put("createdAt",System.currentTimeMillis()-10000).put("content",historical));
   String saved=t.toString();
   if("anthropic".equals(provider))RESPONSES.add("{\"content\":[{\"type\":\"text\",\"text\":\"我是灵感。\"}]}");
   else if("gemini".equals(provider))RESPONSES.add("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"我是灵感。\"}]}}]}");
   else RESPONSES.add(open("我是灵感。"));
   JSONObject result=run(context,t,"identity-"+provider);
   check("success".equals(result.getJSONObject("run").getString("status"))&&REQUESTS.size()==1,"native current name reaches "+provider+" request");
   JSONObject body=new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8));String system=requestSystem(body,provider);
   check(system.contains("当前名字：\"灵感\"")&&system.contains("唯一的当前姓名、身份称呼与自称"),"saved name is the sole current self identity for "+provider);
   check(system.contains("只作来源角色名或历史称呼，不是你的本名、真名或真实身份")&&system.contains("不能用文档旧名自称"),"document name cannot become a second true identity for "+provider);
   check(system.contains("不能把当前名字解释为界面名、显示名、昵称或动态名字"),"saved name cannot be demoted to a display or moments alias for "+provider);
   check(system.indexOf("【本轮当前伙伴姓名规则】")>system.indexOf(memory)&&system.contains(document),"identity rule follows intact source personality and memory for "+provider);
   check(system.contains("故事中的其他角色或其他人的姓名保留原义，不批量替换")&&body.toString().contains(historical),"other character names and original old-name history remain intact for "+provider);
   check(system.contains("旁白描写已关闭")&&saved.equals(t.toString()),"identity guidance preserves narration preference and the saved native snapshot for "+provider);
  }
  REQUESTS.clear();RESPONSES.clear();JSONObject t=group("round_robin");
  t.getJSONArray("personas").getJSONObject(0).put("name","灵感").put("systemPrompt",document);
  t.getJSONArray("personas").getJSONObject(1).put("name","秋白").put("systemPrompt","你叫夜澜，这是本名。性格冷静。");
  RESPONSES.add(open("我是灵感。"));RESPONSES.add(open("我是秋白。"));
  JSONObject result=run(context,t,"identity-each-group-member");
  check("success".equals(result.getJSONObject("run").getString("status"))&&REQUESTS.size()==2,"native group requests keep independent current names");
  for(int i=0;i<2;i++){
   String system=requestSystem(new JSONObject(REQUESTS.get(i).body.toString(StandardCharsets.UTF_8)),"openai");
   String own=i==0?"灵感":"秋白",other=i==0?"秋白":"灵感";
   check(system.contains("当前名字：\""+own+"\"")&&!system.contains("当前名字：\""+other+"\""),"each native member uses its own saved identity instead of the other speaker");
  }
  REQUESTS.clear();RESPONSES.clear();
 }
 static void narrationTests(Context context)throws Exception {
  for(String provider:new String[]{"openai","anthropic","gemini"}){
   for(int state=0;state<4;state++){
    REQUESTS.clear();RESPONSES.clear();JSONObject t=task(provider);JSONObject persona=t.getJSONArray("personas").getJSONObject(0);
    persona.put("systemPrompt","旧聊天样式要求每句话都配动作旁白。");
    if(state==1)persona.put("narrationEnabled",false);if(state==2)persona.put("narrationEnabled",true);if(state==3)persona.put("narrationEnabled","true");
    if("anthropic".equals(provider))RESPONSES.add("{\"content\":[{\"type\":\"text\",\"text\":\"你好。\"}]}");
    else if("gemini".equals(provider))RESPONSES.add("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"你好。\"}]}}]}");
    JSONObject result=run(context,t,"narration-"+provider+"-"+state);
    check("success".equals(result.getJSONObject("run").getString("status"))&&REQUESTS.size()==1,"native narration state reaches "+provider);
    String system=requestSystem(new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8)),provider);
    check(system.contains("旁白描写已"+(state==2?"开启":"关闭")),"native narration defaults off and requires a boolean true for "+provider+" state "+state);
    check(system.indexOf("【本轮聊天表达偏好")>system.indexOf("旧聊天样式要求"),"native style preference follows conflicting persona requirements");
    check(system.contains("不限制用户明确要求的写作、故事、剧本或代码任务"),"native style preference preserves writing and code requests");
    if(state==2){
     check(system.contains("仅在情境确有需要时偶尔加一句简短")&&system.contains("不虚构用户的动作、想法或感受"),"enabled native narration remains sparse and natural");
     check(system.contains("旁白中的动作、神态、环境或心理描写必须完整放在中文全角括号“（……）”内，与对话正文清楚分开；普通对话不要加括号，不用星号代替括号。示例：（轻轻点头）我在听。"),"enabled native narration uses Chinese full-width parentheses and leaves dialogue unwrapped for "+provider);
     check(system.indexOf("必须完整放在中文全角括号")>system.indexOf("不虚构用户的动作、想法或感受")&&system.indexOf("示例：（轻轻点头）我在听。")<system.indexOf("普通描写不用反引号或代码块包装"),"native parentheses rule keeps the intended narration instruction order for "+provider);
    }else check(!system.contains("必须完整放在中文全角括号")&&system.contains("不用括号、星号、反引号或代码块插入舞台动作"),"disabled native narration keeps its existing no-stage-action rule for "+provider);
   }
  }
  REQUESTS.clear();RESPONSES.clear();
 }
 static void requestTimeTests(Context context)throws Exception {
  checkTime("2026-10-28T18:04:05Z","Asia/Shanghai","2026-10-29 02:04:05 星期四","UTC+08:00");
  checkTime("2026-10-28T18:04:05Z","UTC","2026-10-28 18:04:05 星期三","UTC+00:00");
  checkTime("2026-10-28T01:30:05Z","America/New_York","2026-10-27 21:30:05 星期二","UTC-04:00");
  checkTime("2026-03-08T06:59:59Z","America/New_York","2026-03-08 01:59:59 星期日","UTC-05:00");
  checkTime("2026-03-08T07:00:00Z","America/New_York","2026-03-08 03:00:00 星期日","UTC-04:00");
  checkTime("2026-11-01T05:30:00Z","America/New_York","2026-11-01 01:30:00 星期日","UTC-04:00");
  checkTime("2026-11-01T06:30:00Z","America/New_York","2026-11-01 01:30:00 星期日","UTC-05:00");
  checkTime("2026-04-04T14:59:59Z","Australia/Lord_Howe","2026-04-05 01:59:59 星期日","UTC+11:00");
  checkTime("2026-04-04T15:00:00Z","Australia/Lord_Howe","2026-04-05 01:30:00 星期日","UTC+10:30");
  checkTime("2026-10-28T18:04:05Z","Asia/Kathmandu","2026-10-28 23:49:05 星期三","UTC+05:45");
  check("2026-10-29 02:04:05 星期四；Asia/Shanghai（UTC+08:00）".equals(NativeTaskRunner.messageTimeContext(Instant.parse("2026-10-28T18:04:05Z").toEpochMilli(),TimeZone.getTimeZone("Asia/Shanghai"))),"original message time retains local date, weekday, timezone and offset");
  String crossYear=NativeTimeContext.current(Instant.parse("2026-12-31T16:30:00Z").toEpochMilli(),TimeZone.getTimeZone("Asia/Shanghai"));
  check(crossYear.contains("当前时段：凌晨")&&crossYear.contains("昨天 2026-12-31；今天 2027-01-01；明天 2027-01-02"),"daypart and relative calendar dates use the supplied instant across New Year");
  String spring=NativeTimeContext.current(Instant.parse("2026-03-08T16:00:00Z").toEpochMilli(),TimeZone.getTimeZone("America/New_York"));
  check(spring.contains("当前时段：中午")&&spring.contains("昨天 2026-03-07；今天 2026-03-08；明天 2026-03-09"),"relative calendar dates remain correct across DST without subtracting a fixed 24 hours");
  check("2天3小时4分钟".equals(NativeTimeContext.elapsed(183840000L+1,1)),"elapsed summaries keep multi-day conversations distinct from just now");
  check(NativeTimeContext.elapsed(1,2).contains("时钟差异")&&NativeTimeContext.elapsed(2,0).contains("未知"),"future and missing timestamps never fabricate an elapsed duration");
  TimeZone original=TimeZone.getDefault();
  try {
   TimeZone shanghai=TimeZone.getTimeZone("Asia/Shanghai");TimeZone.setDefault(shanghai);
   for(String provider:new String[]{"openai","anthropic","gemini"}){
    REQUESTS.clear();RESPONSES.clear();JSONObject fresh=task(provider);
    fresh.getJSONObject("schedule").put("nextRunAt",946684800000L).put("timezone","America/New_York");
    fresh.getJSONObject("conversation").put("createdAt",1);fresh.put("startedAt",946684800000L);
    fresh.getJSONArray("personas").getJSONObject(0).put("memory","记得喜欢桂花");String saved=fresh.toString();
    if("anthropic".equals(provider))RESPONSES.add("{\"content\":[{\"type\":\"text\",\"text\":\"回复正文\"}]}");
    else if("gemini".equals(provider))RESPONSES.add("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"回复正文\"}]}}]}");
    long before=System.currentTimeMillis();JSONObject result=run(context,fresh,"time-"+provider);long after=System.currentTimeMillis();
    check("success".equals(result.getJSONObject("run").getString("status"))&&REQUESTS.size()==1,"current time reaches native "+provider+" request");
    TimeZone taskZone=TimeZone.getTimeZone("America/New_York");JSONObject body=new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8));String system=requestSystem(body,provider);checkCurrentTime(system,before,after,taskZone);
    check(system.startsWith("你是小星\n\n当前日期和时间：")&&system.contains("长期记忆：\n记得喜欢桂花"),"time context preserves persona prompt and long-term memory for "+provider);
    check(!result.getJSONArray("messages").toString().contains("当前日期和时间：")&&"请给我一句问候".equals(result.getJSONArray("messages").getJSONObject(0).getString("content")),"request time does not alter persisted user or assistant message bodies for "+provider);
    String sentTime=NativeTaskRunner.messageTimeContext(result.getJSONArray("messages").getJSONObject(0).getLong("createdAt"),taskZone);
    check("请给我一句问候".equals(requestUser(body,provider)),"ordinary user body does not teach "+provider+" to echo time metadata");
    check(system.contains("【内部消息时间索引】\n按随后对话消息的顺序编号（不含系统消息）：\n1. user | "+sentTime),"original timestamp is available only in the system index for "+provider);
    check(system.contains("普通聊天直接回应消息内容，不主动报日期、时间、星期、时区")&&system.contains("只有用户明确询问或当前任务确实需要时才自然使用相关时间"),"system discourages automatic time reporting while allowing legitimate time questions for "+provider);
    check(system.contains("历史消息中的“今天/明天”等相对日期按该条发送时间理解"),"historical relative dates refer to the send time for "+provider);
    check(system.contains("【系统定时触发，非用户刚发消息】")&&system.contains("上一条用户发言时间：发送时间未知")&&system.contains("用户此刻在线"),"automatic task prompts are not mistaken for a user currently typing for "+provider);
    check(system.contains("跨午夜、跨年")&&system.contains("历史中的计划不等于已完成")&&system.contains("深夜不要说早上好"),"native prompt keeps temporal boundaries and user actions grounded for "+provider);
    check(saved.equals(fresh.toString()),"request time never overwrites the saved task or persona for "+provider);
   }
   REQUESTS.clear();RESPONSES.clear();JSONObject historical=task("openai");long originalTime=Instant.parse("2026-10-27T16:05:06Z").toEpochMilli();
   historical.getJSONArray("personas").getJSONObject(0).put("memoryEnabled",false);
   historical.getJSONArray("messages").put(new JSONObject().put("id","yesterday-user").put("senderType","user").put("status","sent").put("createdAt",originalTime).put("content","明天再继续"));
   run(context,historical,"historical-send-time");JSONObject historicalBody=new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8));
   check("明天再继续".equals(requestUser(historicalBody,"openai")),"historical user text stays unchanged across different send days");
   check(requestSystem(historicalBody,"openai").contains("1. user | "+NativeTaskRunner.messageTimeContext(originalTime,shanghai)),"native history retains the original send date in the internal index");
   check(requestSystem(historicalBody,"openai").contains("上一条用户发言时间："+NativeTaskRunner.messageTimeContext(originalTime,shanghai)),"latest real historical user timestamp is separate from the synthetic scheduled prompt");
   REQUESTS.clear();RESPONSES.clear();JSONObject trimmed=task("openai");
   long removedTime=Instant.parse("2026-10-25T10:00:00Z").toEpochMilli(),answerTime=originalTime+1000;
   trimmed.getJSONArray("messages").put(new JSONObject().put("id","discarded-user").put("senderType","user").put("status","sent").put("createdAt",removedTime).put("content","旧".repeat(16000)));
   trimmed.getJSONArray("messages").put(new JSONObject().put("id","kept-user").put("senderType","user").put("status","sent").put("createdAt",originalTime).put("content","明天再继续"));
   trimmed.getJSONArray("messages").put(new JSONObject().put("id","kept-assistant").put("senderType","assistant").put("senderPersonaId","p1").put("status","sent").put("createdAt",answerTime).put("content","好的，明天见"));
   run(context,trimmed,"time-index-trim");JSONObject trimmedBody=new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8));
   JSONArray trimmedMessages=trimmedBody.getJSONArray("messages");String trimmedSystem=requestSystem(trimmedBody,"openai");
   check(trimmedMessages.length()==5&&trimmedMessages.getJSONObject(1).getString("content").length()==16000&&"明天再继续".equals(trimmedMessages.getJSONObject(2).getString("content"))&&"好的，明天见".equals(trimmedMessages.getJSONObject(3).getString("content"))&&"请给我一句问候".equals(trimmedMessages.getJSONObject(4).getString("content")),"unlimited context keeps long history and exact user and assistant bodies");
   check(trimmedSystem.contains("2. user | "+NativeTaskRunner.messageTimeContext(originalTime,shanghai))&&trimmedSystem.contains("3. assistant | "+NativeTaskRunner.messageTimeContext(answerTime,shanghai))&&trimmedSystem.contains("4. user | "),"internal index follows the complete retained conversation order");
   check(trimmedSystem.contains("1. user | "+NativeTaskRunner.messageTimeContext(removedTime,shanghai)),"long historical messages keep their original timestamp");
   REQUESTS.clear();RESPONSES.clear();JSONObject indexedBudget=task("openai");
   for(int i=0;i<500;i++)indexedBudget.getJSONArray("messages").put(new JSONObject().put("id","tiny-"+i).put("senderType","assistant").put("senderPersonaId","p1").put("status","sent").put("createdAt",originalTime+i*1000).put("content","好"));
   JSONObject indexedResult=run(context,indexedBudget,"time-index-budget");JSONObject indexedBody=new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8));JSONArray indexedMessages=indexedBody.getJSONArray("messages");
   check("success".equals(indexedResult.getJSONObject("run").getString("status"))&&indexedMessages.length()==202,"unlimited context retains every message loaded into the native task snapshot");
   check(requestSystem(indexedBody,"openai").contains("201. user | ")&&"请给我一句问候".equals(indexedMessages.getJSONObject(indexedMessages.length()-1).getString("content")),"complete time index and latest user prompt are retained without token pruning");
   REQUESTS.clear();RESPONSES.clear();JSONObject explicitTime=task("openai");explicitTime.getJSONObject("schedule").put("prompt","现在几点？");RESPONSES.add(open("现在是晚上十点。"));
   JSONObject explicitResult=run(context,explicitTime,"explicit-time-answer");
   check("现在是晚上十点。".equals(explicitResult.getJSONArray("messages").getJSONObject(1).getString("content")),"legitimate answers to explicit time questions are never stripped by an output filter");
   REQUESTS.clear();RESPONSES.clear();JSONObject oversized=task("openai");oversized.getJSONArray("personas").getJSONObject(0).put("systemPrompt","中".repeat(14900)).put("maxOutputTokens",204800);
   JSONObject budget=run(context,oversized,"unlimited-context");
   check("success".equals(budget.getJSONObject("run").getString("status"))&&REQUESTS.size()==1,"long persona context and a large output setting do not hit an application token ceiling");
   check(!new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8)).has("max_tokens"),"native requests ignore legacy persona output limits");
   REQUESTS.clear();TimeZone utc=TimeZone.getTimeZone("UTC");TimeZone.setDefault(utc);afterProviderResponse=()->TimeZone.setDefault(shanghai);
   long before=System.currentTimeMillis();JSONObject grouped=run(context,group("round_robin"),"time-each-context");long after=System.currentTimeMillis();
   check("success".equals(grouped.getJSONObject("run").getString("status"))&&REQUESTS.size()==2,"group still generates both members with time context");
   checkCurrentTime(requestSystem(new JSONObject(REQUESTS.get(0).body.toString(StandardCharsets.UTF_8)),"openai"),before,after,shanghai);
   checkCurrentTime(requestSystem(new JSONObject(REQUESTS.get(1).body.toString(StandardCharsets.UTF_8)),"openai"),before,after,shanghai);
  } finally {TimeZone.setDefault(original);afterProviderResponse=null;REQUESTS.clear();RESPONSES.clear();}
 }
 static void awaitService(NativeTaskService service)throws Exception {long until=System.currentTimeMillis()+5000;while(NativeTaskService.isRunning()&&System.currentTimeMillis()<until)Thread.sleep(5);check(!NativeTaskService.isRunning(),"headless service finishes without a page heartbeat");service.onDestroy();}
 static android.app.PendingIntent dueOperation(String taskId){return android.app.AlarmManager.instance.operations.values().stream().filter(p->NativeTaskSchedulerPlugin.ACTION_DUE.equals(p.intent.getAction())&&taskId.equals(p.intent.getStringExtra("taskId"))).findFirst().orElse(null);}
 static void writeResultFixture(Context context,JSONArray results)throws Exception {
  java.lang.reflect.Method write=NativeTaskStore.class.getDeclaredMethod("write",Context.class,JSONObject.class);write.setAccessible(true);
  write.invoke(null,context,new JSONObject().put("version",1).put("revision",1).put("accountId",HARNESS_ACCOUNT).put("tasks",new JSONArray()).put("claims",new JSONObject()).put("results",results));
 }
 static JSONObject readState(Context context)throws Exception {
  java.lang.reflect.Method read=NativeTaskStore.class.getDeclaredMethod("read",Context.class);read.setAccessible(true);return (JSONObject)read.invoke(null,context);
 }
 static void writeState(Context context,JSONObject state)throws Exception {
  java.lang.reflect.Method write=NativeTaskStore.class.getDeclaredMethod("write",Context.class,JSONObject.class);write.setAccessible(true);write.invoke(null,context,state);
 }
 static void accountOwnershipTests(Context context)throws Exception {
  NativeTaskStore.clear(context);android.app.AlarmManager alarms=android.app.AlarmManager.instance;alarms.reset();
  NativeTaskSchedulerPlugin bridge=new NativeTaskSchedulerPlugin();
  try {
   BridgeCall bindA=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.setAccount(bindA);bindA.await();
   check(bindA.error==null&&bindA.result.getBoolean("changed"),"first native handshake durably binds account A");
   JSONObject recurring=task("openai");recurring.put("accountId","owner-a");recurring.getJSONObject("schedule").put("scheduleType","daily");
   NativeTaskStore.sync(context,NativeTaskStore.getRevision(context)+1,new JSONArray().put(recurring));
   JSONObject claimed=NativeTaskStore.claim(context,"s1",recurring.getJSONObject("schedule").getLong("nextRunAt"),"owner-a-complete");
   check(claimed!=null&&NativeTaskStore.finish(context,"owner-a-complete",run(context,claimed,"owner-a-complete")),"account A has an actual completed offline reply");
   String offline=NativeTaskStore.drainResults(context).toString();long cursor=NativeTaskStore.getTasks(context).getJSONObject(0).getJSONObject("schedule").getLong("nextRunAt"),beforeColdRevision=NativeTaskStore.getRevision(context);
   bridge.handleOnDestroy();new Context(context.root);bridge=new NativeTaskSchedulerPlugin();bridge.load();
   BridgeCall coldA=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.setAccount(coldA);coldA.await();
   check(coldA.error==null&&!coldA.result.getBoolean("changed"),"same-account cold startup recognizes its durable owner without resetting");
   check(offline.equals(NativeTaskStore.drainResults(context).toString()),"same-account cold startup preserves unacknowledged offline replies");
   check(cursor==NativeTaskStore.getTasks(context).getJSONObject(0).getJSONObject("schedule").getLong("nextRunAt")&&NativeTaskStore.getRevision(context)==beforeColdRevision,"same-account startup preserves the executed occurrence cursor and durable revision");

   JSONObject live=task("openai");live.put("accountId","owner-a");live.getJSONObject("schedule").put("id","s2");live.getJSONObject("conversation").put("id","conversation2");
   NativeTaskStore.sync(context,NativeTaskStore.getRevision(context)+1,new JSONArray().put(NativeTaskStore.getTasks(context).getJSONObject(0)).put(live));
   JSONObject liveClaim=NativeTaskStore.claim(context,"s2",live.getJSONObject("schedule").getLong("nextRunAt"),"owner-a-live");
   check(liveClaim!=null&&NativeTaskStore.runningTaskIds(context).contains("s2"),"account A also has an in-flight native claim at the switch boundary");
   JSONObject lateAResult=run(context,liveClaim,"owner-a-live");
   BridgeCall bindB=new BridgeCall(new JSONObject().put("accountId","owner-b"));bridge.setAccount(bindB);bindB.await();
   JSONObject switched=readState(context);
   check(bindB.error==null&&bindB.result.getBoolean("changed")&&"owner-b".equals(switched.getString("accountId")),"A to B atomically changes the durable native owner");
   check(NativeTaskStore.getTasks(context).length()==0&&NativeTaskStore.drainResults(context).length()==0&&switched.getJSONObject("claims").names()==null,"A to B removes A tasks, offline replies and active claims together");
   check(!NativeTaskStore.finish(context,"owner-a-live",lateAResult)&&NativeTaskStore.drainResults(context).length()==0,"an A worker returning after the switch cannot append results to B");
   check(alarms.alarms.isEmpty(),"account switch cancels old task and recovery alarms");

   JSONObject currentB=task("openai");currentB.put("accountId","owner-b");currentB.getJSONObject("schedule").put("scheduleType","daily");NativeTaskStore.sync(context,NativeTaskStore.getRevision(context)+1,new JSONArray().put(currentB));
   JSONObject claimB=NativeTaskStore.claim(context,"s1",currentB.getJSONObject("schedule").getLong("nextRunAt"),"owner-b-complete");
   check(claimB!=null&&NativeTaskStore.finish(context,"owner-b-complete",run(context,claimB,"owner-b-complete")),"B can publish its own native result after reusing A's task IDs");
   String bTasks=NativeTaskStore.getTasks(context).toString(),bResults=NativeTaskStore.drainResults(context).toString();long bRevision=NativeTaskStore.getRevision(context);alarms.reset();
   BridgeCall oldDrain=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.drainResults(oldDrain);oldDrain.await();check(oldDrain.error!=null&&oldDrain.result==null,"late A drain cannot read B's native outbox");
   BridgeCall oldAck=new BridgeCall(new JSONObject().put("accountId","owner-a").put("ids",new JSONArray().put("owner-b-complete")));bridge.ackResults(oldAck);oldAck.await();check(oldAck.error!=null,"late A acknowledgement cannot delete B's reply");
   BridgeCall oldSync=new BridgeCall(new JSONObject().put("accountId","owner-a").put("revision",bRevision+100).put("tasks",new JSONArray()));bridge.sync(oldSync);oldSync.await();check(oldSync.error!=null,"late A sync cannot replace B's native configuration");
   BridgeCall oldStatus=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.getStatus(oldStatus);oldStatus.await();check(oldStatus.error!=null&&oldStatus.result==null&&alarms.alarms.isEmpty(),"late A status is rejected before rearming B's alarms or exposing its diagnostics");
   check(bTasks.equals(NativeTaskStore.getTasks(context).toString())&&bResults.equals(NativeTaskStore.drainResults(context).toString())&&bRevision==NativeTaskStore.getRevision(context),"rejected A bridge operations leave B's tasks, replies and revision intact");
   BridgeCall staleClear=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.clearAccount(staleClear);staleClear.await();
   check(staleClear.error==null&&!staleClear.result.getBoolean("cleared")&&bTasks.equals(NativeTaskStore.getTasks(context).toString())&&bResults.equals(NativeTaskStore.drainResults(context).toString()),"a delayed clear for expected owner A cannot erase already-bound B");
   BridgeCall anonymous=new BridgeCall(new JSONObject());bridge.getStatus(anonymous);anonymous.await();check(anonymous.error==null&&alarms.alarms.isEmpty(),"anonymous status reads permissions without rearming the stored account's alarms");
   BridgeCall clearB=new BridgeCall(new JSONObject().put("accountId","owner-b"));bridge.clearAccount(clearB);clearB.await();
   check(clearB.error==null&&clearB.result.getBoolean("cleared")&&readState(context).getString("accountId").isEmpty()&&NativeTaskStore.getTasks(context).length()==0&&NativeTaskStore.drainResults(context).length()==0,"matching-owner logout atomically clears and unbinds native state");

   for(boolean throughLoad:new boolean[]{false,true}){
    NativeTaskStore.clear(context);alarms.reset();NativeTaskStore.setAccount(context,"legacy-owner");JSONObject legacyTask=task("openai");NativeTaskStore.sync(context,2,new JSONArray().put(legacyTask));
    check(NativeTaskStore.claim(context,"s1",legacyTask.getJSONObject("schedule").getLong("nextRunAt"),"legacy-live")!=null,"legacy fixture starts from a real durable running claim");
    JSONObject legacy=readState(context);legacy.remove("accountId");legacy.put("results",new JSONArray().put(new JSONObject().put("id","legacy-private-result")));writeState(context,legacy);
    check(NativeTaskStore.getTasks(context).length()==0&&NativeTaskStore.drainResults(context).length()==0&&NativeTaskStore.runningTaskIds(context).isEmpty()&&NativeTaskStore.recoveryAt(context,600000)==0,"ownerless legacy tasks, results and recovery claims remain inaccessible");
    check(NativeTaskStore.claim(context,"s1",legacyTask.getJSONObject("schedule").getLong("nextRunAt"),"legacy-reclaim")==null&&!NativeTaskStore.finish(context,"legacy-live",new JSONObject()),"ownerless alarms and late workers fail closed without being adopted by an account");
    NativeTaskStore.recoverInterrupted(context);NativeTaskSchedulerPlugin.reschedule(context);
    check("running".equals(readState(context).getJSONObject("claims").getJSONObject("legacy-live").getString("status"))&&alarms.alarms.isEmpty(),"ownerless recovery never fabricates a terminal result or registers an old alarm");
    if(throughLoad){
     long legacyRevision=NativeTaskStore.getRevision(context);bridge.load();BridgeCall loaded=new BridgeCall(new JSONObject());bridge.getStatus(loaded);loaded.await();
     JSONObject migrated=readState(context);check(loaded.error==null&&migrated.has("accountId")&&migrated.getString("accountId").isEmpty()&&migrated.getJSONArray("tasks").length()==0&&migrated.getJSONArray("results").length()==0&&migrated.getJSONObject("claims").names()==null,"plugin load removes ownerless legacy snapshots before restoring alarms");
     check(NativeTaskStore.getRevision(context)==legacyRevision+1&&NativeTaskStore.discardLegacy(context)==null,"legacy encrypted state migration is durable and happens only once");
    }
    BridgeCall adopted=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.setAccount(adopted);adopted.await();JSONObject safe=readState(context);
    check(adopted.error==null&&adopted.result.getBoolean("changed")&&safe.getJSONArray("tasks").length()==0&&safe.getJSONArray("results").length()==0&&safe.getJSONObject("claims").names()==null,"first authenticated binding clears every unknown legacy payload instead of importing it");
    long safeRevision=NativeTaskStore.getRevision(context);BridgeCall repeated=new BridgeCall(new JSONObject().put("accountId","owner-a"));bridge.setAccount(repeated);repeated.await();check(repeated.error==null&&!repeated.result.getBoolean("changed")&&safeRevision==NativeTaskStore.getRevision(context),"repeated same-account handshakes do not repeatedly reset the store");
   }
  } finally {bridge.handleOnDestroy();NativeTaskStore.clear(context);alarms.reset();REQUESTS.clear();RESPONSES.clear();}
 }
 static void resultPagingTests(Context context)throws Exception {
  JSONArray backlog=new JSONArray();for(int i=0;i<1001;i++)backlog.put(new JSONObject().put("id","batch-"+i));writeResultFixture(context,backlog);
  JSONArray first=NativeTaskStore.drainResults(context);check(first.length()==1000,"native result page respects bridge entry limit with a 1001-result backlog");
  check(first.toString().equals(NativeTaskStore.drainResults(context).toString()),"reading a result page never removes unacknowledged results");
  JSONArray ids=new JSONArray();for(int i=0;i<first.length();i++){check(("batch-"+i).equals(first.getJSONObject(i).getString("id")),"first page preserves result order "+i);ids.put(first.getJSONObject(i).getString("id"));}
  NativeTaskStore.ackResults(context,ids);JSONArray last=NativeTaskStore.drainResults(context);check(last.length()==1&&"batch-1000".equals(last.getJSONObject(0).getString("id")),"acknowledged page exposes the remaining result without loss or duplication");
  NativeTaskStore.ackResults(context,new JSONArray().put("batch-1000"));check(NativeTaskStore.drainResults(context).length()==0,"all backlog pages can be explicitly acknowledged");
  String multibyte="中🌟".repeat(1200000);writeResultFixture(context,new JSONArray().put(new JSONObject().put("id","bytes-1").put("payload",multibyte)).put(new JSONObject().put("id","bytes-2").put("payload",multibyte)));
  JSONArray bytePage=NativeTaskStore.drainResults(context);check(bytePage.length()==1,"UTF-8 byte limit splits a page even below the entry-count limit");
  check(new JSONObject().put("results",bytePage).toString().getBytes(StandardCharsets.UTF_8).length<=16*1024*1024,"native page includes JSON wrapper within the bridge byte limit");
  NativeTaskStore.ackResults(context,new JSONArray().put("bytes-1"));check("bytes-2".equals(NativeTaskStore.drainResults(context).getJSONObject(0).getString("id")),"byte-bounded pagination retains the following multibyte result");
  writeResultFixture(context,new JSONArray().put(new JSONObject().put("id","oversized").put("payload",multibyte+multibyte)));
  for(int attempt=0;attempt<2;attempt++){boolean rejected=false;try{NativeTaskStore.drainResults(context);}catch(Exception expected){rejected=expected.getMessage().contains("exceeds bridge limit");}check(rejected,"single oversized result fails closed and remains queued "+attempt);}
  NativeTaskStore.ackResults(context,new JSONArray().put("oversized"));check(NativeTaskStore.drainResults(context).length()==0,"explicit acknowledgement remains required to remove an oversized result");NativeTaskStore.clear(context);
 }
 static void historyPreferenceRaceTests(Context context)throws Exception {
  for(boolean existingSummary:new boolean[]{true,false}){
   NativeTaskStore.clear(context);JSONObject snapshot=task("openai");if(existingSummary)snapshot.getJSONObject("conversation").put("summary","existing summary");
   sync(context,1,new JSONArray().put(snapshot));long occurrence=snapshot.getJSONObject("schedule").getLong("nextRunAt");String id="history-race-"+existingSummary;
   JSONObject claimed=NativeTaskStore.claim(context,"s1",occurrence,id);JSONObject result=run(context,claimed,id);result.getJSONObject("conversation").put("summary","new summary after history disabled");
   check(result.getJSONArray("messages").length()==2&&result.getJSONArray("notificationMessages").length()==2,"history-enabled request has both persisted and notification messages before preference change");String inMemory=result.toString();
   JSONObject current=new JSONObject(snapshot.toString());current.getJSONObject("settings").put("historyEnabled",false);current.put("messages",new JSONArray());sync(context,2,new JSONArray().put(current));
   check(NativeTaskStore.finish(context,id,result),"current history preference accepts the still-valid in-flight task");JSONObject durable=NativeTaskStore.drainResults(context).getJSONObject(0);JSONObject saved=NativeTaskStore.getTasks(context).getJSONObject(0);
   check(durable.getJSONArray("messages").length()==0&&saved.getJSONArray("messages").length()==0,"disabling history during a request prevents durable reply text in result and task snapshots");
   check(!durable.has("notificationMessages"),"notification-only in-flight replies never enter the durable result");
   check(existingSummary?"existing summary".equals(durable.getJSONObject("conversation").optString("summary"))&&!"new summary after history disabled".equals(saved.getJSONObject("conversation").optString("summary")):!durable.getJSONObject("conversation").has("summary")&&!saved.getJSONObject("conversation").has("summary"),"disabling history never persists the in-flight summary and retains only a pre-existing summary");
   check(inMemory.equals(result.toString()),"durable history filtering leaves the in-memory reply and notification payload intact");
  }
  NativeTaskStore.clear(context);REQUESTS.clear();RESPONSES.clear();
 }
 public static void main(String[] args)throws Exception {Security.addProvider(new AndroidProvider());URL.setURLStreamHandlerFactory(p->"https".equals(p)?new URLStreamHandler(){protected URLConnection openConnection(URL u){return u.getPath().contains("/models/")&&!u.getPath().endsWith(":generateContent")?new ModelHttp(u):new FakeHttp(u);}}:null);Context context=new Context(new File(args[0]));NativeTaskStore.clear(context);snapshotAccountTests(context);NativeTaskStore.clear(context);
 accountOwnershipTests(context);resultPagingTests(context);historyPreferenceRaceTests(context);
 identityTests(context);narrationTests(context);requestTimeTests(context);
 JSONObject t=task("openai");long occurrence=t.getJSONObject("schedule").getLong("nextRunAt");sync(context,1,new JSONArray().put(t));JSONObject claimed=NativeTaskStore.claim(context,"s1",occurrence,"run1");check(claimed!=null,"first durable claim");check(NativeTaskStore.claim(context,"s1",occurrence,"duplicate")==null,"no duplicate HTTP claim");JSONObject result=run(context,claimed,"run1");check("success".equals(result.getJSONObject("run").getString("status")),"private success");check("p1".equals(result.getJSONArray("messages").getJSONObject(1).getString("senderPersonaId")),"reply stable persona id");check(NativeTaskStore.finish(context,"run1",result),"finish accepts live claim");check(!NativeTaskStore.finish(context,"run1",result),"finish idempotent");check(!NativeTaskStore.getTasks(context).getJSONObject(0).getJSONObject("schedule").getBoolean("enabled"),"one-shot stays disabled");JSONArray results=NativeTaskStore.drainResults(context);check(results.length()==1,"outbox durable");check(!results.getJSONObject(0).has("notificationMessages"),"notification-only payload not persisted");check(!Files.readString(new File(context.root,"native-tasks-v1.enc").toPath()).contains("请给我一句问候"),"context encrypted");check(!Files.readString(new File(context.root,"native-tasks-v1.enc").toPath()).contains(SecureCredentialsPlugin.credential),"credential never persisted");check(!results.toString().contains(SecureCredentialsPlugin.credential),"credential absent from result");NativeTaskStore.ackResults(context,new JSONArray().put("run1"));check(NativeTaskStore.drainResults(context).length()==0,"ack clears imported result");
 JSONObject hiddenPrompt=result.getJSONArray("messages").getJSONObject(0);
 check("user".equals(hiddenPrompt.getString("senderType"))&&hiddenPrompt.getBoolean("hidden"),"scheduled prompt stays available to context while hidden in chat");
 check(hiddenPrompt.getString("id").equals(result.getJSONArray("messages").getJSONObject(1).getString("promptMessageId")),"hidden scheduled prompt remains associated with its reply for retry");
 check(!result.getJSONArray("messages").getJSONObject(1).optBoolean("hidden"),"scheduled assistant reply remains visible");
 check(NativeTaskStore.recoveryAt(context,600000)==0,"finished claim has no recovery deadline");
 {
  REQUESTS.clear();JSONObject mediaTask=task("openai");
  mediaTask.getJSONArray("messages").put(new JSONObject().put("id","image-only-history").put("conversationId","conversation1").put("senderType","user").put("status","sent").put("createdAt",1).put("content","").put("attachments",new JSONArray().put(new JSONObject().put("kind","image").put("name","photo.png"))));
  mediaTask.getJSONArray("messages").put(new JSONObject().put("id","sticker-history").put("conversationId","conversation1").put("senderType","user").put("status","sent").put("createdAt",2).put("content","这张表情很有趣").put("attachments",new JSONArray().put(new JSONObject().put("kind","sticker").put("name","sticker.gif"))));
  JSONObject mediaResult=run(context,mediaTask,"media-history");String mediaRequest=REQUESTS.get(0).body.toString(StandardCharsets.UTF_8);
  check("success".equals(mediaResult.getJSONObject("run").getString("status"))&&mediaRequest.contains("用户发送了图片")&&mediaRequest.contains("当前定时执行无法读取其内容"),"image-only history is preserved with an honest unavailable-content marker");
  check(mediaRequest.contains("这张表情很有趣")&&mediaRequest.contains("用户发送了表情")&&mediaRequest.contains("请勿假装看过或听过"),"attachment markers preserve accompanying text without claiming visual access");
 }
 sync(context,2,new JSONArray().put(t));check(!NativeTaskStore.getTasks(context).getJSONObject(0).getJSONObject("schedule").getBoolean("enabled"),"stale snapshot cannot revive one-shot");
 // Observe user-visible alarms through the platform adapter, including the
 // operation identity and the separate system click intent. This does not
 // emulate an OEM policy or claim that a host test proves device delivery.
 {
  NativeTaskStore.clear(context);android.app.AlarmManager alarms=android.app.AlarmManager.instance;alarms.reset();
  JSONObject first=task("openai"),second=new JSONObject(first.toString());
  long firstAt=System.currentTimeMillis()+120000,secondAt=firstAt+120000;
  first.getJSONObject("schedule").put("nextRunAt",firstAt);
  second.getJSONObject("schedule").put("id","s2").put("nextRunAt",secondAt).put("scheduleType","daily");
  second.getJSONObject("conversation").put("id","conversation2");
  NativeTaskStore.setAccount(context,HARNESS_ACCOUNT);NativeTaskSchedulerPlugin alarmBridge=new NativeTaskSchedulerPlugin();
  try {
   BridgeCall initial=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT).put("revision",1).put("tasks",new JSONArray().put(first).put(second)));alarmBridge.sync(initial);initial.await();
   check(initial.error==null&&alarms.alarms.size()==2&&alarms.alarmClocks.size()==2,"one-shot and recurring reminder tasks both appear as independent system alarm clocks");
   check("alarmClock".equals(initial.result.optString("scheduleMode"))&&!initial.result.getBoolean("batteryOptimizationExempt"),"diagnostics report the active alarm mode without claiming a battery exemption");
   android.app.PendingIntent firstDue=dueOperation("s1"),secondDue=dueOperation("s2");
   check(firstDue!=null&&secondDue!=null&&!firstDue.key.equals(secondDue.key),"independent tasks cannot replace each other's delivery operation");
   check(firstDue.intent.target==NativeTaskAlarmReceiver.class&&firstDue.intent.getLongExtra("occurrence",0)==firstAt&&secondDue.intent.getLongExtra("occurrence",0)==secondAt,"alarm clocks deliver the original task id and occurrence to the native receiver");
   check(alarms.alarmClocks.get(firstDue.key).getTriggerTime()==firstAt&&alarms.alarmClocks.get(secondDue.key).getTriggerTime()==secondAt,"system alarm clock times preserve both requested future occurrences");
   android.app.PendingIntent show=alarms.alarmClocks.get(firstDue.key).getShowIntent();
   check(show!=null&&"activity".equals(show.kind)&&show.intent.target==MainActivity.class&&(show.flags&android.app.PendingIntent.FLAG_IMMUTABLE)!=0,"system alarm click opens an explicit immutable app Activity instead of firing the task");
   check(NativeTaskSchedulerPlugin.ACTION_SHOW_TASKS.equals(show.intent.getAction())&&"stellatalk://native-tasks".equals(show.intent.data.toString())&&show.intent.extras.isEmpty(),"system alarm click intent contains no prompt, credential or task snapshot");
   int launchFlags=android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP|android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP;
   check((show.intent.flags&launchFlags)==launchFlags,"system alarm click reuses the existing Activity");
   NativeTaskSchedulerPlugin.reschedule(context);
   check(alarms.alarms.size()==2&&alarms.alarmClocks.size()==2&&dueOperation("s1").key.equals(firstDue.key)&&dueOperation("s2").key.equals(secondDue.key),"registering unchanged tasks replaces existing alarm slots without duplicates");
   for(String permission:new String[]{"notifications","exactAlarm"}) {
    if("notifications".equals(permission))TaskNotificationsPlugin.allowed=false;else alarms.allowed=false;
    try {
     BridgeCall revoked=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT));alarmBridge.getStatus(revoked);revoked.await();
     check(revoked.error==null&&alarms.alarms.isEmpty()&&alarms.alarmClocks.isEmpty()&&dueOperation("s1")==null&&dueOperation("s2")==null,"revoking "+permission+" removes existing task alarms from the system next-alarm UI");
     check(revoked.result.getInt("pendingTasks")==2,"revoking "+permission+" preserves enabled task configurations for a later permission restore");
    } finally {TaskNotificationsPlugin.allowed=true;alarms.allowed=true;}
    BridgeCall restored=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT));alarmBridge.getStatus(restored);restored.await();
    check(restored.error==null&&alarms.alarmClocks.size()==2&&dueOperation("s1")!=null&&dueOperation("s2")!=null&&alarms.alarms.get(dueOperation("s1").key)==firstAt&&alarms.alarms.get(dueOperation("s2").key)==secondAt,"restoring "+permission+" and reading status rearms both original occurrences without duplicates");
   }
   BridgeCall removeFirst=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT).put("revision",2).put("tasks",new JSONArray().put(second)));alarmBridge.sync(removeFirst);removeFirst.await();
   check(removeFirst.error==null&&dueOperation("s1")==null&&dueOperation("s2")!=null&&alarms.alarmClocks.size()==1&&alarms.alarms.get(dueOperation("s2").key)==secondAt,"removing one task cancels its alarm without removing the other task's occurrence");
   JSONObject paused=new JSONObject(second.toString());paused.getJSONObject("schedule").put("enabled",false).put("updatedAt",paused.getJSONObject("schedule").getLong("updatedAt")+1);
   BridgeCall pauseSecond=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT).put("revision",3).put("tasks",new JSONArray().put(paused)));alarmBridge.sync(pauseSecond);pauseSecond.await();
   check(pauseSecond.error==null&&alarms.alarmClocks.isEmpty()&&alarms.alarms.isEmpty(),"pausing the remaining task removes its user-visible system alarm");
  } finally {alarmBridge.handleOnDestroy();}

  NativeTaskStore.clear(context);alarms.reset();JSONObject quiet=task("openai");quiet.getJSONObject("schedule").put("notificationEnabled",false).put("nextRunAt",firstAt);sync(context,1,new JSONArray().put(quiet));NativeTaskSchedulerPlugin.reschedule(context);
  android.app.PendingIntent quietDue=dueOperation("s1");
  check(quietDue!=null&&alarms.alarmClocks.isEmpty()&&"exactIdle".equals(alarms.modes.get(quietDue.key)),"legacy tasks without reminders retain an exact wakeup without exposing a user alarm clock");

  NativeTaskStore.clear(context);alarms.reset();JSONObject active=task("openai");sync(context,1,new JSONArray().put(active));NativeTaskSchedulerPlugin.reschedule(context);
  android.app.PendingIntent consumed=dueOperation("s1");check(consumed!=null,"active-run fixture starts from a registered user alarm");android.app.AlarmManager.AlarmClockInfo consumedClock=alarms.alarmClocks.get(consumed.key);alarms.cancel(consumed);
  int beforeClaimRequests=REQUESTS.size();JSONObject activeClaim=NativeTaskStore.claim(context,"s1",active.getJSONObject("schedule").getLong("nextRunAt"),"alarm-clock-active");check(activeClaim!=null,"active-run fixture durably owns its occurrence");NativeTaskSchedulerPlugin.reschedule(context);
  String recoveryKey=NativeTaskSchedulerPlugin.ACTION_RECOVER+":";
  check(dueOperation("s1")==null&&alarms.alarmClocks.isEmpty(),"refreshing during an active occurrence never rearms the already-consumed user alarm");
  check(alarms.alarms.containsKey(recoveryKey)&&"exactIdle".equals(alarms.modes.get(recoveryKey))&&!alarms.alarmClocks.containsKey(recoveryKey),"an active worker retains an independent recovery wakeup without a user alarm clock");
  android.app.PendingIntent staleDue=android.app.PendingIntent.getBroadcast(context,0,consumed.intent,android.app.PendingIntent.FLAG_UPDATE_CURRENT|android.app.PendingIntent.FLAG_IMMUTABLE);alarms.setAlarmClock(consumedClock,staleDue);NativeTaskSchedulerPlugin.reschedule(context);
  check(dueOperation("s1")==null&&alarms.alarmClocks.isEmpty()&&alarms.alarms.containsKey(recoveryKey),"refreshing also removes a stale user alarm registered before the active claim was observed");
  check(REQUESTS.size()==beforeClaimRequests,"re-registering an active worker never sends another provider request");
  active.getJSONObject("schedule").put("updatedAt",active.getJSONObject("schedule").getLong("updatedAt")+1).put("nextRunAt",firstAt);sync(context,2,new JSONArray().put(active));NativeTaskSchedulerPlugin.reschedule(context);
  check(dueOperation("s1")!=null&&alarms.alarmClocks.size()==1&&!alarms.alarms.containsKey(recoveryKey),"a replacement configuration gets its own alarm after the previous claim becomes obsolete");
  NativeTaskStore.clear(context);alarms.reset();
 }
 NativeTaskStore.clear(context);REQUESTS.clear();RESPONSES.clear();TaskNotificationsPlugin.bodies.clear();android.app.AlarmManager.instance.alarms.clear();
 t=task("openai");sync(context,1,new JSONArray().put(t));NativeTaskSchedulerPlugin.reschedule(context);
 check(android.app.AlarmManager.instance.alarms.keySet().stream().anyMatch(k->k.startsWith(NativeTaskSchedulerPlugin.ACTION_DUE)),"saved task registers a system wakeup");
 android.content.Intent due=new android.content.Intent(context,NativeTaskAlarmReceiver.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt"));
 android.app.AlarmManager.instance.alarms.clear();androidx.core.content.ContextCompat.failStart=true;new NativeTaskAlarmReceiver().onReceive(context,due);androidx.core.content.ContextCompat.failStart=false;
 check(android.app.AlarmManager.instance.alarms.containsKey(NativeTaskSchedulerPlugin.ACTION_RECOVER+":"),"rejected service start retains a system recovery wakeup before any claim");
 check(NativeTaskStore.recoveryAt(context,600000)==0&&REQUESTS.size()==0,"dispatch failure never claims or sends a provider request");
 NativeTaskSchedulerPlugin.reschedule(context);check(android.app.AlarmManager.instance.alarms.containsKey(NativeTaskSchedulerPlugin.ACTION_RECOVER+":"),"rescheduling preserves unclaimed due task recovery");
 androidx.core.content.ContextCompat.started=null;new NativeTaskAlarmReceiver().onReceive(context,due);
 check(androidx.core.content.ContextCompat.started!=null&&androidx.core.content.ContextCompat.started.target==NativeTaskService.class,"alarm starts native worker without Activity");
 NativeTaskService service=new NativeTaskService();service.onCreate();service.onStartCommand(androidx.core.content.ContextCompat.started,0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.bodies.size()==1,"headless worker calls AI and posts actual reply");
 check(android.app.Service.foregroundCount>0,"headless worker promotes before provider work");
 check(!android.app.AlarmManager.instance.alarms.containsKey(NativeTaskSchedulerPlugin.ACTION_RECOVER+":"),"clean completion cancels recovery alarm");
 NativeTaskStore.clear(context);t=task("openai");sync(context,1,new JSONArray().put(t));JSONObject interrupted=NativeTaskStore.claim(context,"s1",t.getJSONObject("schedule").getLong("nextRunAt"),"evicted");NativeTaskSchedulerPlugin.scheduleRecovery(context);
 check(NativeTaskStore.recoveryAt(context,600000)==interrupted.getLong("startedAt")+600000,"durable claim computes recovery deadline");
 check(android.app.AlarmManager.instance.alarms.containsKey(NativeTaskSchedulerPlugin.ACTION_RECOVER+":"),"consumed alarm has independent process-recovery wakeup");
 int networkBeforeRecovery=REQUESTS.size();NativeTaskStore.recoverInterrupted(context);NativeTaskSchedulerPlugin.reschedule(context);
 check(REQUESTS.size()==networkBeforeRecovery&&NativeTaskStore.drainResults(context).length()==1,"unknown interrupted request recovers without resending");
 check(!android.app.AlarmManager.instance.alarms.containsKey(NativeTaskSchedulerPlugin.ACTION_RECOVER+":"),"recovery removes obsolete watchdog alarm");
 NativeTaskStore.clear(context);REQUESTS.clear();RESPONSES.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.names.clear();TaskNotificationsPlugin.avatars.clear();t=group("round_robin");t.getJSONArray("personas").getJSONObject(0).put("avatar",IMAGE_AVATAR);sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);
 check(TaskNotificationsPlugin.bodies.size()==2&&TaskNotificationsPlugin.names.equals(Arrays.asList("小星","月亮"))&&TaskNotificationsPlugin.avatars.equals(Arrays.asList(IMAGE_AVATAR,"🌙")),"each headless group reply notification carries its actual AI sender name and matching image or emoji avatar");
 NativeTaskStore.clear(context);TaskNotificationsPlugin.bodies.clear();RESPONSES.clear();t=group("round_robin");t.getJSONArray("personas").getJSONObject(1).put("connectionId","missing");sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);
 check("failed".equals(NativeTaskStore.drainResults(context).getJSONObject(0).getJSONObject("run").getString("status")),"later group member can fail independently");
 check(TaskNotificationsPlugin.bodies.size()==1&&"回复正文".equals(TaskNotificationsPlugin.bodies.get(0)),"later member failure does not suppress earlier actual reply notification");
 androidx.core.content.ContextCompat.started=null;android.app.AlarmManager.instance.allowed=false;new NativeTaskAlarmReceiver().onReceive(context,due);check(androidx.core.content.ContextCompat.started==null,"revoked alarm permission never starts another provider attempt");android.app.AlarmManager.instance.allowed=true;
 t=task("openai");occurrence=t.getJSONObject("schedule").getLong("nextRunAt");
 NativeTaskStore.clear(context);sync(context,1,new JSONArray().put(t));JSONObject stale=NativeTaskStore.claim(context,"s1",occurrence,"old");sync(context,2,new JSONArray());sync(context,3,new JSONArray().put(t));check(!NativeTaskStore.finish(context,"old",run(context,stale,"old")),"clear and restore rejects old worker");check(NativeTaskStore.drainResults(context).length()==0,"obsolete does not resurrect outbox");JSONObject fresh=NativeTaskStore.claim(context,"s1",occurrence,"fresh");check(fresh!=null,"restored task can claim own attempt");NativeTaskStore.recoverInterrupted(context);results=NativeTaskStore.drainResults(context);check(results.length()==1&&"INTERRUPTED".equals(results.getJSONObject(0).getJSONObject("run").getString("errorCode")),"interrupted request becomes terminal without resend");check(!NativeTaskStore.finish(context,"fresh",run(context,fresh,"fresh")),"late result cannot overwrite recovery");
 REQUESTS.clear();RESPONSES.clear();t=task("openai");run(context,t,"open");FakeHttp req=REQUESTS.get(0);JSONObject payload=new JSONObject(req.body.toString(StandardCharsets.UTF_8));check(req.getURL().toString().endsWith("/chat/completions"),"OpenAI endpoint");check(!payload.getBoolean("stream")&&!payload.has("max_tokens"),"non-stream request uses the provider output default");check(("Bearer "+SecureCredentialsPlugin.credential).equals(req.headers.get("Authorization")),"credential only in header");check(!payload.toString().contains("avatar")&&!payload.toString().contains(SecureCredentialsPlugin.credential),"request omits avatar and key");
 RESPONSES.add("{\"content\":[{\"type\":\"text\",\"text\":\"Claude正文\"}],\"usage\":{\"input_tokens\":3,\"output_tokens\":4}}");JSONObject ar=run(context,task("anthropic"),"anthropic");req=latest;payload=new JSONObject(req.body.toString(StandardCharsets.UTF_8));check(req.getURL().toString().endsWith("/messages")&&req.headers.containsKey("x-api-key"),"Anthropic endpoint/key");check(payload.has("system")&&!payload.getBoolean("stream")&&payload.getInt("max_tokens")==131072,"Anthropic uses the model capacity required by its protocol");check(!MODEL_REQUESTS.isEmpty()&&"GET".equals(MODEL_REQUESTS.get(0).getRequestMethod())&&MODEL_REQUESTS.get(0).headers.containsKey("x-api-key"),"Anthropic model capacity is read through an authenticated GET");check("Claude正文".equals(ar.getJSONArray("messages").getJSONObject(1).getString("content")),"Anthropic body");
 RESPONSES.add("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"秘密思考\",\"thought\":true},{\"text\":\"Gemini正文\"}]},\"finishReason\":\"STOP\"}]}");JSONObject gr=run(context,task("gemini"),"gemini");req=latest;payload=new JSONObject(req.body.toString(StandardCharsets.UTF_8));check(req.getURL().toString().endsWith(":generateContent")&&req.headers.containsKey("x-goog-api-key"),"Gemini endpoint/key");check(payload.has("systemInstruction")&&payload.has("contents")&&!payload.getJSONObject("generationConfig").has("maxOutputTokens"),"Gemini protocol uses its output default");check("Gemini正文".equals(gr.getJSONArray("messages").getJSONObject(1).getString("content")),"Gemini thought excluded");
 for(int legacyBudget:new int[]{0,1}){REQUESTS.clear();t=group("round_robin");if(legacyBudget>0)t.getJSONObject("space").put("maxOutputTokens",legacyBudget);JSONObject groupResult=run(context,t,"group-"+legacyBudget);check(groupResult.getJSONArray("messages").length()==3,"round-robin generates each member without a group output budget");check("p2".equals(groupResult.getJSONArray("messages").getJSONObject(2).getString("senderPersonaId")),"second member identity retained");check(groupResult.getJSONArray("notificationMessages").length()==3,"notification payload uses real replies");check("🌙".equals(t.getJSONArray("personas").getJSONObject(1).getString("avatar")),"avatar preserved for native notification lookup");for(FakeHttp groupRequest:REQUESTS)check(!new JSONObject(groupRequest.body.toString(StandardCharsets.UTF_8)).has("max_tokens"),"ordinary group requests ignore legacy persona and group output limits");}
 RESPONSES.add(open("{\"personaId\":\"p2\",\"done\":false}"));RESPONSES.add(open("月亮发言"));RESPONSES.add(open("{\"personaId\":\"p1\",\"done\":true}"));RESPONSES.add(open("主持总结"));JSONObject moderator=run(context,group("moderator"),"moderator");check("success".equals(moderator.getJSONObject("run").getString("status")),"moderator completes");check(moderator.getJSONArray("messages").length()==3,"internal routing not shown");check("p2".equals(moderator.getJSONArray("messages").getJSONObject(1).getString("senderPersonaId")),"moderator routing honored");check("主持总结".equals(moderator.getJSONObject("conversation").getString("summary")),"moderator summary maintained");
 t=group("mention");t.getJSONObject("schedule").put("prompt","@月亮 你好");JSONObject mention=run(context,t,"mention");check(mention.getJSONArray("messages").length()==2&&"p2".equals(mention.getJSONArray("messages").getJSONObject(1).getString("senderPersonaId")),"explicit mention targets one member");t.getJSONArray("personas").getJSONObject(0).put("name","月亮");check("CONFIGURATION".equals(run(context,t,"ambiguous").getJSONObject("run").getString("errorCode")),"duplicate mention name rejected");
 t=task("openai");t.getJSONObject("settings").put("historyEnabled",false);JSONObject noHistory=run(context,t,"private");check(noHistory.getJSONArray("messages").length()==0&&noHistory.getJSONArray("notificationMessages").length()==2,"no history still notifies without persisting replies");
 int before=REQUESTS.size();t=task("openai");t.getJSONArray("connections").getJSONObject(0).put("baseUrl","http://provider.example/v1");check("INVALID_URL".equals(run(context,t,"http").getJSONObject("run").getString("errorCode"))&&REQUESTS.size()==before,"HTTP rejected without network");SecureCredentialsPlugin.credential=null;check("CREDENTIAL_LOCKED".equals(run(context,task("openai"),"locked").getJSONObject("run").getString("errorCode")),"missing native key classified");SecureCredentialsPlugin.credential="TEST_TRANSIENT_CREDENTIAL";
 RESPONSES.add("BLOCK");final JSONObject[] cancelled=new JSONObject[1];Thread worker=new Thread(()->{try{cancelled[0]=run(context,task("openai"),"cancel");}catch(Exception e){throw new RuntimeException(e);}});FakeHttp previous=latest;worker.start();long until=System.currentTimeMillis()+3000;while(latest==previous&&System.currentTimeMillis()<until)Thread.sleep(5);Thread.sleep(20);NativeTaskRunner.cancel("cancel");worker.join(3000);check(!worker.isAlive()&&"CANCELLED".equals(cancelled[0].getJSONObject("run").getString("errorCode")),"native cancellation closes blocked request");
 JSONObject timing=task("openai").getJSONObject("schedule").put("scheduleType","daily").put("timezone","America/New_York").put("localTime","02:30");check(NativeTaskStore.nextOccurrence(timing,Instant.parse("2026-03-08T05:00:00Z").toEpochMilli())==Instant.parse("2026-03-08T07:30:00Z").toEpochMilli(),"DST gap shifts forward");timing.put("localTime","01:30");check(NativeTaskStore.nextOccurrence(timing,Instant.parse("2026-11-01T04:00:00Z").toEpochMilli())==Instant.parse("2026-11-01T05:30:00Z").toEpochMilli(),"DST repeat first occurrence");timing.put("timezone","Australia/Lord_Howe").put("localTime","01:45");check(NativeTaskStore.nextOccurrence(timing,Instant.parse("2026-04-04T13:00:00Z").toEpochMilli())==Instant.parse("2026-04-04T14:45:00Z").toEpochMilli(),"30-minute DST repeat chooses first");timing.put("timezone","Asia/Shanghai").put("scheduleType","weekly").put("localTime","10:00").put("weekdays",new JSONArray().put(0));check(NativeTaskStore.nextOccurrence(timing,Instant.parse("2026-10-24T00:00:00Z").toEpochMilli())==Instant.parse("2026-10-25T02:00:00Z").toEpochMilli(),"Sunday index matches JS");
 REQUESTS.clear();RESPONSES.clear();RESPONSES.add(open(""));RESPONSES.add(open("修复后的第一位回复"));RESPONSES.add(open("第二位正常回复"));JSONObject retryGroup=run(context,group("round_robin"),"retry-group");
 check("success".equals(retryGroup.getJSONObject("run").getString("status"))&&REQUESTS.size()==3,"round-robin retries failed member before advancing");
 check(retryGroup.getJSONArray("messages").length()==3&&"修复后的第一位回复".equals(retryGroup.getJSONArray("messages").getJSONObject(1).getString("content")),"successful retry replaces same message instead of adding failed bubbles");
 check("p2".equals(retryGroup.getJSONArray("messages").getJSONObject(2).getString("senderPersonaId")),"retry keeps later member order");
 check(!retryGroup.getJSONArray("messages").getJSONObject(1).has("errorCode"),"successful retry clears old failure metadata");
 REQUESTS.clear();RESPONSES.add(open(""));RESPONSES.add(open(""));RESPONSES.add(open(""));JSONObject exhausted=run(context,group("round_robin"),"retry-exhausted");
 check(REQUESTS.size()==4&&"failed".equals(exhausted.getJSONObject("run").getString("status")),"member has at most two retries and discussion continues");
 check(exhausted.getJSONArray("messages").length()==3&&"failed".equals(exhausted.getJSONArray("messages").getJSONObject(1).getString("status")),"exhausted retries retain one failed message for manual retry");
 REQUESTS.clear();t=group("round_robin");t.getJSONObject("space").put("maxCalls",1);RESPONSES.add(open(""));run(context,t,"retry-budget");check(REQUESTS.size()==1,"retries obey shared call budget");
 REQUESTS.clear();STATUSES.add(429);RETRY_AFTER.add("60");RESPONSES.add("{\"error\":{\"code\":\"rate_limit_exceeded\"}}");JSONObject longBackoff=run(context,group("round_robin"),"long-backoff");check(REQUESTS.size()==2&&"RATE_LIMIT".equals(longBackoff.getJSONObject("run").getString("errorCode")),"long Retry-After leaves failure without blocking whole group");
 REQUESTS.clear();STATUSES.add(401);RESPONSES.add("{\"error\":{\"code\":\"invalid_api_key\"}}");run(context,group("round_robin"),"retry-auth");check(REQUESTS.size()==2,"authentication failure is never automatically resent");
 REQUESTS.clear();STATUSES.add(500);RESPONSES.add("{\"error\":{\"type\":\"server_error\"}}");JSONObject serverRetry=run(context,group("round_robin"),"retry-server");check(REQUESTS.size()==3&&"success".equals(serverRetry.getJSONObject("run").getString("status")),"temporary provider error retries same turn successfully");
 REQUESTS.clear();RESPONSES.add(open(""));final JSONObject[] waiting=new JSONObject[1];Thread retryWorker=new Thread(()->{try{waiting[0]=run(context,group("round_robin"),"cancel-retry");}catch(Exception e){throw new RuntimeException(e);}});retryWorker.start();until=System.currentTimeMillis()+3000;while(REQUESTS.size()==0&&System.currentTimeMillis()<until)Thread.sleep(5);NativeTaskRunner.cancel("cancel-retry");retryWorker.join(3000);check(!retryWorker.isAlive()&&REQUESTS.size()==1&&"CANCELLED".equals(waiting[0].getJSONObject("run").getString("errorCode")),"cancelling retry wait never sends another provider request");
 NativeTaskStore.clear(context);t=task("openai");JSONObject second=new JSONObject(t.toString());second.getJSONObject("schedule").put("id","s2");second.getJSONObject("conversation").put("id","conversation2");sync(context,1,new JSONArray().put(t).put(second));JSONObject firstClaim=NativeTaskStore.claim(context,"s1",t.getJSONObject("schedule").getLong("nextRunAt"),"first-recovery");Thread.sleep(5);JSONObject secondClaim=NativeTaskStore.claim(context,"s2",second.getJSONObject("schedule").getLong("nextRunAt"),"second-recovery");
 check(NativeTaskStore.recoveryAt(context,600000)==firstClaim.getLong("startedAt")+600000,"multiple claims preserve earliest recovery deadline");NativeTaskStore.finish(context,"first-recovery",run(context,firstClaim,"first-recovery"));check(NativeTaskStore.recoveryAt(context,600000)==secondClaim.getLong("startedAt")+600000,"finishing one claim keeps other worker recovery");NativeTaskStore.recoverInterrupted(context);NativeTaskSchedulerPlugin.reschedule(context);check(NativeTaskStore.recoveryAt(context,600000)==0,"interrupted recovery completes all abandoned claims");
 NativeTaskStore.clear(context);t=task("openai");t.getJSONObject("schedule").put("scheduleType","daily");sync(context,1,new JSONArray().put(t));NativeTaskStore.claim(context,"s1",t.getJSONObject("schedule").getLong("nextRunAt"),"recurring-evicted");int beforeRecurringRecovery=REQUESTS.size();NativeTaskStore.recoverInterrupted(context);NativeTaskSchedulerPlugin.reschedule(context);JSONObject resumed=NativeTaskStore.getTasks(context).getJSONObject(0).getJSONObject("schedule");check(resumed.getBoolean("enabled")&&resumed.getLong("nextRunAt")>System.currentTimeMillis(),"evicted recurring worker advances to next occurrence without opening app");check(REQUESTS.size()==beforeRecurringRecovery&&android.app.AlarmManager.instance.alarms.keySet().stream().anyMatch(k->k.startsWith(NativeTaskSchedulerPlugin.ACTION_DUE)),"recurring recovery registers next alarm without resending unknown request");
 // Reproduce a task delivered on time but queued behind a slow AI for over a minute.
 NativeTaskStore.clear(context);REQUESTS.clear();RESPONSES.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.statuses.clear();t=task("openai");long queuedOccurrence=System.currentTimeMillis()-120000;t.getJSONObject("schedule").put("nextRunAt",queuedOccurrence).put("missedPolicy","skip");sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",queuedOccurrence).putExtra("deliveredAt",queuedOccurrence+1000),0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.bodies.size()==1&&"success".equals(NativeTaskStore.drainResults(context).getJSONObject(0).getJSONObject("run").getString("status")),"time spent queued never triggers missed-alarm skip policy");
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.statuses.clear();sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",queuedOccurrence).putExtra("deliveredAt",System.currentTimeMillis()),0,1);awaitService(service);
 check(REQUESTS.isEmpty()&&TaskNotificationsPlugin.bodies.isEmpty()&&TaskNotificationsPlugin.statuses.size()==1&&TaskNotificationsPlugin.statuses.get(0).contains("已跳过"),"genuinely missed skip sends a system status without fabricating an AI reply");
 check("skipped".equals(NativeTaskStore.drainResults(context).getJSONObject(0).getJSONObject("run").getString("status")),"late system delivery preserves the configured skip policy");
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.statuses.clear();SecureCredentialsPlugin.credential=null;t=task("openai");sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);SecureCredentialsPlugin.credential="TEST_TRANSIENT_CREDENTIAL";
 check(REQUESTS.isEmpty()&&TaskNotificationsPlugin.bodies.isEmpty()&&TaskNotificationsPlugin.statuses.size()==1&&TaskNotificationsPlugin.statuses.get(0).contains("凭据"),"provider failure is reported by a separate task-status notification");
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.statuses.clear();TaskNotificationsPlugin.names.clear();TaskNotificationsPlugin.avatars.clear();TaskNotificationsPlugin.failPosts=1;TaskNotificationsPlugin.attempts=0;t=task("openai");t.getJSONObject("settings").put("historyEnabled",false);t.getJSONArray("personas").getJSONObject(0).put("avatar",IMAGE_AVATAR);sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.bodies.size()==1&&TaskNotificationsPlugin.attempts==2,"transient notification failure retries only notification, never the AI request");
 check(TaskNotificationsPlugin.names.equals(Collections.singletonList("小星"))&&TaskNotificationsPlugin.avatars.equals(Collections.singletonList(IMAGE_AVATAR)),"notification-only replies preserve the AI sender image avatar when chat history is disabled");
 check(NativeTaskStore.drainResults(context).getJSONObject(0).getJSONArray("messages").length()==0&&!NativeTaskStore.drainResults(context).getJSONObject(0).has("notificationMessages"),"notification retry never persists text when history is disabled");
 android.content.SharedPreferences diagnostics=context.getSharedPreferences("stellatalk_native_task_status",0);long lastPosted=diagnostics.getLong("lastNotificationAt",0);check(lastPosted>0&&diagnostics.getLong("lastStartedAt",0)>0&&diagnostics.getLong("lastCompletedAt",0)>0,"accepted execution and posted notification have durable stage timestamps");
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.statuses.clear();TaskNotificationsPlugin.attempts=0;TaskNotificationsPlugin.visible=true;t=task("openai");sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.attempts==0&&TaskNotificationsPlugin.bodies.isEmpty(),"foreground task completion saves the reply without a system notification or retry");
 check("success".equals(NativeTaskStore.drainResults(context).getJSONObject(0).getJSONObject("run").getString("status")),"foreground silence preserves successful task results");TaskNotificationsPlugin.visible=false;
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.bodies.clear();TaskNotificationsPlugin.failPosts=2;TaskNotificationsPlugin.attempts=0;t=task("openai");sync(context,1,new JSONArray().put(t));
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.attempts==2&&TaskNotificationsPlugin.bodies.isEmpty(),"persistent notification failure is bounded to two post attempts");
 check("NOTIFICATION_DELIVERY_FAILED".equals(diagnostics.getString("lastError",""))&&diagnostics.getLong("lastErrorAt",0)>0&&diagnostics.getLong("lastNotificationAt",0)==lastPosted,"failed notification is visible and never recorded as delivered");
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.bodies.clear();t=task("openai");t.getJSONObject("schedule").put("scheduleType","daily");sync(context,1,new JSONArray().put(t));afterProviderResponse=()->android.app.AlarmManager.instance.failNextSet=true;
 service=new NativeTaskService();service.onCreate();service.onStartCommand(new android.content.Intent(context,NativeTaskService.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt")),0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.bodies.size()==1,"next-alarm failure never suppresses the completed reply notification");
 check("RESCHEDULE_FAILED".equals(diagnostics.getString("lastError","")),"future alarm failure has a persistent error instead of being swallowed");
 NativeTaskStore.clear(context);REQUESTS.clear();TaskNotificationsPlugin.bodies.clear();t=task("openai");sync(context,1,new JSONArray().put(t));android.app.AlarmManager.instance.failNextSet=true;androidx.core.content.ContextCompat.started=null;due=new android.content.Intent(context,NativeTaskAlarmReceiver.class).setAction(NativeTaskSchedulerPlugin.ACTION_DUE).putExtra("taskId","s1").putExtra("occurrence",t.getJSONObject("schedule").getLong("nextRunAt"));new NativeTaskAlarmReceiver().onReceive(context,due);
 check(androidx.core.content.ContextCompat.started!=null&&androidx.core.content.ContextCompat.started.getLongExtra("deliveredAt",0)>0,"recovery alarm failure still dispatches the already-delivered task with its receipt time");
 service=new NativeTaskService();service.onCreate();service.onStartCommand(androidx.core.content.ContextCompat.started,0,1);awaitService(service);
 check(REQUESTS.size()==1&&TaskNotificationsPlugin.bodies.size()==1&&diagnostics.getLong("lastAlarmAt",0)>0,"due alarm still executes and notifies when recovery registration transiently fails");
 NativeTaskStore.clear(context);t=task("openai");t.getJSONObject("schedule").put("scheduleType","daily");sync(context,1,new JSONArray().put(t));NativeTaskSchedulerPlugin bridge=new NativeTaskSchedulerPlugin();android.app.AlarmManager.instance.failNextSet=true;BridgeCall statusCall=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT));bridge.getStatus(statusCall);statusCall.await();
 check(statusCall.error==null&&statusCall.result!=null&&"RESCHEDULE_FAILED".equals(statusCall.result.optString("lastError"))&&statusCall.result.optLong("lastErrorAt")>0,"alarm restoration failure still resolves readable diagnostics");
 NativeTaskSchedulerPlugin.recordError(context,"NOTIFICATION_DELIVERY_FAILED");BridgeCall syncCall=new BridgeCall(new JSONObject().put("accountId",HARNESS_ACCOUNT).put("revision",2).put("tasks",new JSONArray().put(t)));bridge.sync(syncCall);syncCall.await();bridge.handleOnDestroy();
 check(syncCall.error==null&&"NOTIFICATION_DELIVERY_FAILED".equals(syncCall.result.optString("lastError")),"successful configuration sync never erases an execution or notification failure");
 NativeTaskStore.clear(context);t=task("openai");long todayUtc=java.time.LocalDate.now(java.time.ZoneOffset.UTC).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();t.getJSONObject("schedule").put("scheduleType","daily").put("timezone","UTC").put("localTime","00:00").put("nextRunAt",todayUtc-2L*86400000).put("missedPolicy","latest");sync(context,1,new JSONArray().put(t));
 check(NativeTaskStore.claim(context,"s1",todayUtc-86400000,"queue-crosses-midnight",todayUtc-1)!=null,"latest policy validates against alarm receipt even when queue crosses the next occurrence");
 System.out.println("PASS native Java scheduler/receiver/service/store/runner host harness: "+assertions+" assertions (Android/Keystore/network adapters; no real provider request)");NativeTaskStore.clear(context);
 }
}`,
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/NativeTaskStore.java",
  ),
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/NativeTaskRunner.java",
  ),
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/NativeTimeContext.java",
  ),
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/NativeTaskSchedulerPlugin.java",
  ),
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/NativeTaskAlarmReceiver.java",
  ),
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/NativeTaskService.java",
  ),
);
const classes = join(work, "classes");
mkdirSync(classes, { recursive: true });
for (const [command, args] of [
  ["javac", ["-encoding", "UTF-8", "-cp", gson, "-d", classes, ...sources]],
  [
    "java",
    [
      "-cp",
      `${classes}${process.platform === "win32" ? ";" : ":"}${gson}`,
      "com.stellatalk.app.NativeTaskHarness",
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
