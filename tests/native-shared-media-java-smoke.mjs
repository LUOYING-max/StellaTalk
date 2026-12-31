import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Runs the real plugin with host Intent/ContentResolver adapters. This proves
// import/queue policies; actual QQ/WeChat sharing and Android grants need a device.
const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache/native-shared-media-java-harness");
const sources = [];
function source(name, value) {
  const path = join(work, "src", name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
  sources.push(path);
}
source(
  "android/net/Uri.java",
  `package android.net; public class Uri {final String value;Uri(String s){value=s;}public static Uri parse(String s){return new Uri(s);}public String getScheme(){return value.split(":",2)[0];}public String toString(){return value;}public boolean equals(Object o){return o instanceof Uri&&value.equals(o.toString());}public int hashCode(){return value.hashCode();}}`,
);
source(
  "android/content/Intent.java",
  `package android.content;import java.util.*;public class Intent {public static final String ACTION_SEND="send",ACTION_SEND_MULTIPLE="multiple",EXTRA_STREAM="stream";public static final int FLAG_GRANT_READ_URI_PERMISSION=1;final Map<String,Object> extras=new HashMap<>();String action,type;ClipData clip;public boolean malformedExtras;public Intent(String action){this.action=action;}public String getAction(){return action;}public String getType(){return type;}public Intent setType(String v){type=v;return this;}public Intent putExtra(String k,Object v){extras.put(k,v);return this;}public boolean getBooleanExtra(String k,boolean d){if(malformedExtras)throw new IllegalArgumentException("bad parcelable");return extras.get(k) instanceof Boolean?(Boolean)extras.get(k):d;}@SuppressWarnings("unchecked")public <T>T getParcelableExtra(String k){return (T)extras.get(k);}@SuppressWarnings("unchecked")public <T>ArrayList<T> getParcelableArrayListExtra(String k){return (ArrayList<T>)extras.get(k);}public void removeExtra(String k){extras.remove(k);}public Intent replaceExtras(android.os.Bundle value){extras.clear();malformedExtras=false;return this;}public void setClipData(ClipData c){clip=c;}public ClipData getClipData(){return clip;}}`,
);
source(
  "android/content/ClipData.java",
  `package android.content;import android.net.Uri;public class ClipData {final Uri[] uris;public ClipData(Uri... u){uris=u;}public int getItemCount(){return uris.length;}public Item getItemAt(int i){return new Item(uris[i]);}public static class Item {final Uri uri;Item(Uri u){uri=u;}public Uri getUri(){return uri;}}}`,
);
source(
  "android/database/Cursor.java",
  `package android.database;public class Cursor implements AutoCloseable {final String name;final Long size;public Cursor(String n,Long s){name=n;size=s;}public boolean moveToFirst(){return true;}public int getColumnIndex(String k){return "name".equals(k)?0:1;}public boolean isNull(int i){return i==0?name==null:size==null;}public String getString(int i){return name;}public long getLong(int i){return size;}public void close(){}}`,
);
source(
  "android/provider/OpenableColumns.java",
  `package android.provider;public class OpenableColumns {public static final String DISPLAY_NAME="name",SIZE="size";}`,
);
source(
  "android/content/ContentResolver.java",
  `package android.content;import java.util.*;import java.io.*;import android.net.Uri;import android.database.Cursor;public class ContentResolver {public final Map<String,byte[]> files=new HashMap<>();public final Map<String,Long> sizes=new HashMap<>();public final Map<String,String> names=new HashMap<>();public int opens,closes;public boolean metadataUnavailable;public Cursor query(Uri u,String[] p,Object a,Object b,Object c){if(metadataUnavailable)throw new IllegalArgumentException();return new Cursor(names.get(u.toString()),sizes.get(u.toString()));}public InputStream openInputStream(Uri u)throws Exception{opens++;byte[] b=files.get(u.toString());if(b==null)throw new FileNotFoundException();return new ByteArrayInputStream(b){public void close(){closes++;}};}}`,
);
source(
  "android/content/Context.java",
  `package android.content;import android.net.Uri;public class Context {public final ContentResolver resolver=new ContentResolver();public int released;public ContentResolver getContentResolver(){return resolver;}public String getPackageName(){return "test";}public void revokeUriPermission(String p,Uri u,int f){released++;}public void revokeUriPermission(Uri u,int f){released++;}}`,
);
source(
  "android/app/Activity.java",
  `package android.app;import android.content.*;public class Activity extends Context {public Intent intent;public Intent getIntent(){return intent;}public void runOnUiThread(Runnable r){r.run();}}`,
);
source(
  "android/os/Build.java",
  `package android.os;public class Build {public static class VERSION {public static int SDK_INT=35;}public static class VERSION_CODES {public static final int O=26;}}`,
);
source("android/os/Bundle.java", `package android.os;public class Bundle {}`);
source(
  "android/util/Base64.java",
  `package android.util;public class Base64 {public static final int NO_WRAP=2;public static String encodeToString(byte[] b,int f){return java.util.Base64.getEncoder().encodeToString(b);}}`,
);
source(
  "com/getcapacitor/JSObject.java",
  `package com.getcapacitor;public class JSObject extends java.util.LinkedHashMap<String,Object> {public JSObject put(String k,Object v){super.put(k,v);return this;}}`,
);
source(
  "com/getcapacitor/JSArray.java",
  `package com.getcapacitor;public class JSArray extends java.util.ArrayList<Object> {public JSArray put(Object v){add(v);return this;}}`,
);
source(
  "com/getcapacitor/Plugin.java",
  `package com.getcapacitor;import android.app.Activity;import android.content.*;public class Plugin {public static Activity activity;public static final java.util.List<String> events=new java.util.concurrent.CopyOnWriteArrayList<>();public Activity getActivity(){return activity;}public Context getContext(){return activity;}public void load(){}protected void handleOnNewIntent(Intent i){}protected void notifyListeners(String n,JSObject d,boolean retained){events.add(n);}}`,
);
source(
  "com/getcapacitor/PluginCall.java",
  `package com.getcapacitor;public class PluginCall {final java.util.concurrent.CompletableFuture<JSObject> result=new java.util.concurrent.CompletableFuture<>();public void resolve(JSObject r){result.complete(r);}public JSObject await()throws Exception{return result.get(5,java.util.concurrent.TimeUnit.SECONDS);}}`,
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
  "com/stellatalk/app/SharedImagesHarness.java",
  String.raw`package com.stellatalk.app;
import android.app.Activity;import android.content.*;import android.net.Uri;import com.getcapacitor.*;import java.util.*;import java.nio.charset.StandardCharsets;
public class SharedImagesHarness {
 static int checks;static void check(boolean ok,String message){checks++;if(!ok)throw new AssertionError(message);}
 static JSObject consume(SharedImagesPlugin plugin)throws Exception{PluginCall call=new PluginCall();plugin.consumeSharedImages(call);return call.await();}
 static JSArray images(JSObject result){return (JSArray)result.get("images");}static JSArray errors(JSObject result){return (JSArray)result.get("errors");}
 static Intent send(Uri uri){return new Intent(Intent.ACTION_SEND).setType("image/gif").putExtra(Intent.EXTRA_STREAM,uri);}
 static Intent many(ArrayList<Uri> uris){return new Intent(Intent.ACTION_SEND_MULTIPLE).setType("image/*").putExtra(Intent.EXTRA_STREAM,uris);}
 static Uri file(Activity activity,String id,byte[] data){Uri uri=Uri.parse("content://sender/"+id);activity.resolver.files.put(uri.toString(),data);return uri;}
 public static void main(String[] args){try{run();System.out.println("PASS shared image Java plugin host harness: "+checks+" assertions (Intent/ContentResolver adapters; device integration not simulated)");System.exit(0);}catch(Throwable error){error.printStackTrace();System.exit(1);}}
 static void run()throws Exception {
  Activity activity=new Activity();Plugin.activity=activity;SharedImagesPlugin plugin=new SharedImagesPlugin();
  Uri gif=file(activity,"cold","GIF89a".getBytes(StandardCharsets.US_ASCII));activity.resolver.names.put(gif.toString(),"../可爱.gif");activity.intent=send(gif);activity.intent.setClipData(new ClipData(gif));plugin.load();JSObject result=consume(plugin);
  check(images(result).size()==1,"cold start deduplicates EXTRA_STREAM and ClipData");JSObject image=(JSObject)images(result).get(0);check("image/gif".equals(image.get("mimeType")),"sniffs true GIF MIME");check(".._可爱.gif".equals(image.get("name")),"strips filename path separators");check("R0lGODlh".equals(image.get("base64")),"passes raw base64 without data URL");check(activity.intent.getParcelableExtra(Intent.EXTRA_STREAM)==null&&activity.intent.getClipData()==null,"foreign URI removed from launch Intent");check(activity.resolver.opens==1&&activity.resolver.closes==1&&activity.released==1,"stream closed and temporary grant released after copying");check(Plugin.events.contains("sharedImagesReceived"),"notifies JS when queue is ready");check(images(consume(plugin)).isEmpty(),"consumption clears images atomically");plugin.load();check(images(consume(plugin)).isEmpty(),"handled cold Intent cannot be delivered twice");
  Uri jpeg=file(activity,"warm",new byte[]{(byte)255,(byte)216,(byte)255});plugin.handleOnNewIntent(many(new ArrayList<>(Arrays.asList(jpeg,gif))));result=consume(plugin);check(images(result).size()==2,"warm SEND_MULTIPLE imports two images");check("image/jpeg".equals(((JSObject)images(result).get(0)).get("mimeType")),"ignores declared GIF MIME for real JPEG bytes");
  Intent clipOnly=new Intent(Intent.ACTION_SEND).setType("image/*");clipOnly.setClipData(new ClipData(gif));plugin.handleOnNewIntent(clipOnly);check(images(consume(plugin)).size()==1,"ClipData-only share imports");
  activity.resolver.metadataUnavailable=true;plugin.handleOnNewIntent(send(gif));check(images(consume(plugin)).size()==1,"optional metadata query failure still reads the stream");activity.resolver.metadataUnavailable=false;
  plugin.handleOnNewIntent(send(Uri.parse("file:///private/qq/sticker.gif")));result=consume(plugin);check(images(result).isEmpty()&&!errors(result).isEmpty(),"rejects file/private storage URIs");
  plugin.handleOnNewIntent(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM,gif));check(images(consume(plugin)).isEmpty(),"does not fetch text links");
  Uri svg=file(activity,"svg","<svg/>".getBytes(StandardCharsets.US_ASCII));plugin.handleOnNewIntent(send(svg));result=consume(plugin);check(images(result).isEmpty()&&!errors(result).isEmpty(),"rejects SVG or fake image MIME");
  int before=activity.resolver.opens;activity.resolver.sizes.put(gif.toString(),(long)SharedImagesPlugin.MAX_IMAGE_BYTES+1);plugin.handleOnNewIntent(send(gif));result=consume(plugin);check(images(result).isEmpty()&&activity.resolver.opens==before,"rejects known oversized files before opening");activity.resolver.sizes.clear();
  Uri large=file(activity,"large",new byte[SharedImagesPlugin.MAX_IMAGE_BYTES+1]);before=activity.resolver.closes;plugin.handleOnNewIntent(send(large));result=consume(plugin);check(images(result).isEmpty()&&activity.resolver.closes==before+1,"bounded read rejects unknown oversized streams and closes them");
  ArrayList<Uri> ten=new ArrayList<>();for(int i=0;i<10;i++)ten.add(file(activity,"many"+i,"GIF89a".getBytes(StandardCharsets.US_ASCII)));plugin.handleOnNewIntent(many(ten));result=consume(plugin);check(images(result).size()==9&&!errors(result).isEmpty(),"caps incoming image count at nine with visible warning");
  byte[] raw=new byte[9*1024*1024];raw[0]=(byte)255;raw[1]=(byte)216;raw[2]=(byte)255;ArrayList<Uri> huge=new ArrayList<>();for(int i=0;i<4;i++)huge.add(file(activity,"huge"+i,raw));plugin.handleOnNewIntent(many(huge));result=consume(plugin);check(images(result).size()==3&&!errors(result).isEmpty(),"aggregate decoded bytes stay below thirty MiB");
  plugin.handleOnNewIntent(send(gif));SharedImagesPlugin recreated=new SharedImagesPlugin();check(images(consume(recreated)).size()==1,"pending queue survives plugin/Activity recreation in this process");check(images(consume(plugin)).isEmpty(),"recreated consumers cannot duplicate an imported share");
  check(activity.resolver.opens==activity.resolver.closes,"all opened streams are closed on success and failures");
  Intent broken=send(gif);broken.malformedExtras=true;broken.setClipData(new ClipData(gif));activity.intent=broken;plugin.load();result=consume(plugin);
  check(images(result).isEmpty()&&!errors(result).isEmpty(),"malformed Bundle cannot interrupt cold-start plugin loading");
  check(broken.getParcelableExtra(Intent.EXTRA_STREAM)==null&&broken.getClipData()==null,"malformed external extras and URI clip are discarded without unparcelling");
  Intent brokenWarm=send(gif);brokenWarm.malformedExtras=true;plugin.handleOnNewIntent(brokenWarm);check(!errors(consume(plugin)).isEmpty(),"malformed warm share also produces a visible error without crashing");
  plugin.handleOnNewIntent(send(gif));check(images(consume(plugin)).size()==1,"valid sharing continues after malformed external Intents");
 }
}`,
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/SharedImagesPlugin.java",
  ),
);
const classes = join(work, "classes");
mkdirSync(classes, { recursive: true });
const compiled = spawnSync(
  "javac",
  ["-encoding", "UTF-8", "-d", classes, ...sources],
  { encoding: "utf8" },
);
if (compiled.stdout) process.stdout.write(compiled.stdout);
if (compiled.stderr) process.stderr.write(compiled.stderr);
if (compiled.status !== 0) process.exit(compiled.status ?? 1);
const result = spawnSync(
  "java",
  ["-cp", classes, "com.stellatalk.app.SharedImagesHarness"],
  { encoding: "utf8", timeout: 30000 },
);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
