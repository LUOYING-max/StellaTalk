import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

// Compile the real Activity against isolated Android/Capacitor host adapters.
// This does not change a connected device's system rotation or build an APK.
const root = resolve(import.meta.dirname, '..')
const work = join(root, '.cache/native-orientation-java-harness')
const sources = []
function source(name, text) {
  const path = join(work, 'src', name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  sources.push(path)
}

const manifest = readFileSync(join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
if (/android:screenOrientation\s*=/.test(manifest)) throw new Error('Do not lock tablets through a manifest-wide orientation.')
if (!manifest.includes('smallestScreenSize')) throw new Error('MainActivity must receive fold/unfold size changes.')

source('android/content/pm/ActivityInfo.java', `package android.content.pm;
public class ActivityInfo {public static final int SCREEN_ORIENTATION_UNSPECIFIED=-1,SCREEN_ORIENTATION_PORTRAIT=1,SCREEN_ORIENTATION_SENSOR=4;}`)
source('android/content/res/Configuration.java', `package android.content.res;
public class Configuration {public int smallestScreenWidthDp;public Configuration(int width){smallestScreenWidthDp=width;}}`)
source('android/content/res/Resources.java', `package android.content.res;
public class Resources {public Configuration configuration=new Configuration(360);public Configuration getConfiguration(){return configuration;}}`)
source('android/os/Bundle.java', 'package android.os;public class Bundle {}')
source('android/view/View.java', 'package android.view;public class View {public static final int OVER_SCROLL_NEVER=2;}')
source('android/webkit/WebSettings.java', `package android.webkit;
public class WebSettings {public static final int MIXED_CONTENT_NEVER_ALLOW=1;public int mixedContentMode;public void setMixedContentMode(int value){mixedContentMode=value;}}`)
source('com/getcapacitor/BridgeActivity.java', `package com.getcapacitor;
public class BridgeActivity {
 public int requestedOrientation=-1,orientationRequests,createCalls,configurationCalls,startCalls,stopCalls,destroyCalls,detachCalls;
 public final android.content.res.Resources resources=new android.content.res.Resources();
 public final java.util.List<Class<?>> registeredPlugins=new java.util.ArrayList<>();public final Bridge bridge=new Bridge();
 public void registerPlugin(Class<?> plugin){registeredPlugins.add(plugin);}
 public void onCreate(android.os.Bundle state){createCalls++;}
 public void onConfigurationChanged(android.content.res.Configuration value){configurationCalls++;resources.configuration=value;}
 public void onStart(){startCalls++;}public void onStop(){stopCalls++;}public void onDestroy(){destroyCalls++;}public void onDetachedFromWindow(){detachCalls++;}
 public int getRequestedOrientation(){return requestedOrientation;}public void setRequestedOrientation(int value){requestedOrientation=value;orientationRequests++;}
 public android.content.res.Resources getResources(){return resources;}public Object getApplicationContext(){return this;}public Bridge getBridge(){return bridge;}
 public static class Bridge {public final WebView webView=new WebView();public WebView getWebView(){return webView;}}
 public static class WebView {public int overScrollMode;public final android.webkit.WebSettings settings=new android.webkit.WebSettings();public void setOverScrollMode(int value){overScrollMode=value;}public android.webkit.WebSettings getSettings(){return settings;}}
}`)
source('com/stellatalk/app/OrientationHarness.java', `package com.stellatalk.app;
import android.content.pm.ActivityInfo;import android.content.res.Configuration;
class SecureCredentialsPlugin {}class TaskNotificationsPlugin {}class NativeTaskSchedulerPlugin {}class BackgroundExecutionPlugin {}class GlmHttpPlugin {}class SharedImagesPlugin {}class DshHostPlugin {}class SystemBarsPlugin {}class AppUpdaterPlugin {}
class ProactiveInboxPlugin {static boolean foreground;}
class BackgroundExecutionService {static java.util.List<String> stops=new java.util.ArrayList<>();static void stopForLifecycle(Object c,String reason){stops.add(reason);}}
public class OrientationHarness {
 static int assertions;static void check(boolean value,String label){assertions++;if(!value)throw new AssertionError(label);}
 static MainActivity create(int width,int baseline){MainActivity activity=new MainActivity();activity.resources.configuration=new Configuration(width);activity.requestedOrientation=baseline;activity.onCreate(null);return activity;}
 static void resize(MainActivity activity,int width){activity.onConfigurationChanged(new Configuration(width));}
 public static void main(String[] args) {
  MainActivity phone=create(360,-1);
  check(phone.requestedOrientation==ActivityInfo.SCREEN_ORIENTATION_PORTRAIT&&phone.orientationRequests==1,"phone requests portrait on startup");
  check(phone.createCalls==1&&phone.registeredPlugins.size()==10,"existing Capacitor startup and all plugins are preserved");
  check(phone.bridge.webView.overScrollMode==2&&phone.bridge.webView.settings.mixedContentMode==1,"existing WebView settings remain unchanged");
  resize(phone,360);resize(phone,360);
  check(phone.orientationRequests==1&&phone.configurationCalls==2,"rotation/configuration callbacks do not repeat orientation requests");
  MainActivity edgePhone=create(599,-1);check(edgePhone.requestedOrientation==1,"599dp is a phone");
  MainActivity edgeTablet=create(600,-1);check(edgeTablet.requestedOrientation==-1&&edgeTablet.orientationRequests==0,"600dp retains tablet orientation behavior");
  MainActivity tablet=create(840,ActivityInfo.SCREEN_ORIENTATION_SENSOR);
  check(tablet.requestedOrientation==4&&tablet.orientationRequests==0,"large-screen startup preserves its original orientation policy");
  resize(tablet,599);check(tablet.requestedOrientation==1&&tablet.orientationRequests==1,"folding a tablet-sized display applies the phone policy");
  resize(tablet,840);check(tablet.requestedOrientation==4&&tablet.orientationRequests==2,"unfolding restores the original tablet policy");
  resize(tablet,840);check(tablet.orientationRequests==2,"unfolded configuration changes are idempotent");
  resize(phone,840);check(phone.requestedOrientation==-1&&phone.orientationRequests==2,"unfolding an initially phone-sized display restores automatic orientation");
  resize(phone,599);check(phone.requestedOrientation==1&&phone.orientationRequests==3,"folding back reapplies portrait");
  resize(phone,0);check(phone.requestedOrientation==1&&phone.orientationRequests==3,"an unknown transient width does not undo the current policy");
  MainActivity unknown=create(0,-1);check(unknown.requestedOrientation==-1&&unknown.orientationRequests==0,"unknown initial size leaves the original orientation unchanged");
  resize(unknown,360);check(unknown.requestedOrientation==1,"known phone size applies after unknown startup");
  MainActivity portrait=create(360,1);check(portrait.orientationRequests==0,"already portrait phones need no redundant request");
  phone.onStart();check(ProactiveInboxPlugin.foreground&&phone.startCalls==1,"foreground tracking and superclass start are preserved");
  phone.onStop();check(!ProactiveInboxPlugin.foreground&&phone.stopCalls==1,"background tracking and superclass stop are preserved");
  phone.onDestroy();phone.onDetachedFromWindow();
  check(phone.destroyCalls==1&&phone.detachCalls==1&&BackgroundExecutionService.stops.equals(java.util.Arrays.asList("activity_destroyed","bridge_detached")),"background-service lifecycle cleanup remains intact");
  System.out.println("PASS native MainActivity orientation host harness: "+assertions+" assertions (Android/Capacitor adapters; no device orientation change)");
 }
}`)

sources.push(join(root, 'android/app/src/main/java/com/stellatalk/app/MainActivity.java'))
const classes = join(work, 'classes')
mkdirSync(classes, { recursive: true })
for (const [command, args] of [
  ['javac', ['-encoding', 'UTF-8', '-d', classes, ...sources]],
  ['java', ['-cp', classes, 'com.stellatalk.app.OrientationHarness']],
]) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 30000 })
  process.stdout.write(result.stdout || '')
  process.stderr.write(result.stderr || '')
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
