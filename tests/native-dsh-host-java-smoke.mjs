import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve, delimiter } from "node:path";
import { spawn } from "node:child_process";
import http from "node:http";
import { once } from "node:events";
import { WebSocketServer } from "ws";

const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache/native-dsh-host-java");
const classes = join(work, "classes");
await mkdir(classes, { recursive: true });
const gradle = process.env.GRADLE_USER_HOME || join(root, ".cache/android/gradle-home");
async function jars(path) {
  const result = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const value = join(path, entry.name);
    if (entry.isDirectory()) result.push(...await jars(value));
    else if (entry.name.endsWith(".jar")) result.push(value);
  }
  return result;
}
const artifacts = join(gradle, "caches/modules-2/files-2.1");
const dependencies = [
  ...(await jars(join(artifacts, "com.squareup.okhttp3/okhttp/4.12.0"))),
  ...(await jars(join(artifacts, "com.squareup.okio/okio-jvm/3.6.0"))),
  ...(await jars(join(artifacts, "org.jetbrains.kotlin/kotlin-stdlib/1.9.25"))),
  ...(await jars(join(artifacts, "com.google.code.gson/gson"))),
];
const sources = [];
async function source(name, content) {
  const file = join(work, "src", name);
  await mkdir(resolve(file, ".."), { recursive: true });
  await writeFile(file, content);
  sources.push(file);
}
// JSON is an Android host adapter; HTTP/WebSocket use the actual production
// OkHttp transport. Keep this harness isolated from the task scheduler fixtures.
await source("org/json/JSONObject.java", `package org.json;
public class JSONObject {public static final Object NULL=new Object();private final com.google.gson.JsonObject value;
 public JSONObject(String raw){value=com.google.gson.JsonParser.parseString(raw).getAsJsonObject();}
 public java.util.Iterator<String> keys(){return value.keySet().iterator();}
 public Object opt(String key){com.google.gson.JsonElement item=value.get(key);if(item==null||item.isJsonNull())return NULL;if(item.isJsonPrimitive()&&item.getAsJsonPrimitive().isString())return item.getAsString();return item;}
 public String toString(){return value.toString();}
}`);
await source("com/getcapacitor/JSObject.java", "package com.getcapacitor; public class JSObject extends java.util.LinkedHashMap<String,Object> { public JSObject put(String key,Object value){super.put(key,value);return this;}public Object opt(String key){return get(key);} }");
await source("com/getcapacitor/JSArray.java", "package com.getcapacitor; public class JSArray extends java.util.ArrayList<Object> { public JSArray(java.util.Collection<?> values){super(values);} }");
await source("com/getcapacitor/Plugin.java", "package com.getcapacitor; public class Plugin { public final java.util.List<JSObject> events=new java.util.concurrent.CopyOnWriteArrayList<>();protected void handleOnDestroy(){}public void removeAllListeners(){events.clear();}public void notifyListeners(String event,JSObject value){events.add(value);} }");
await source("com/getcapacitor/PluginMethod.java", "package com.getcapacitor; public @interface PluginMethod {}");
await source("com/getcapacitor/annotation/CapacitorPlugin.java", "package com.getcapacitor.annotation; public @interface CapacitorPlugin {String name();}");
await source("com/getcapacitor/PluginCall.java", `package com.getcapacitor;
public class PluginCall {public final JSObject data=new JSObject();public volatile JSObject result;public volatile String code,message;public final java.util.concurrent.atomic.AtomicInteger completions=new java.util.concurrent.atomic.AtomicInteger();private final java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);public JSObject getData(){return data;}public void resolve(){resolve(new JSObject());}public void resolve(JSObject value){result=value;completions.incrementAndGet();done.countDown();}public void reject(String value,String error){message=value;code=error;completions.incrementAndGet();done.countDown();}public void await()throws Exception{if(!done.await(15,java.util.concurrent.TimeUnit.SECONDS))throw new AssertionError("timeout");}}
`);
await source("com/stellatalk/app/DshHostHarness.java", String.raw`package com.stellatalk.app;
import com.getcapacitor.*;import java.util.*;
public class DshHostHarness {
static int checks;static void check(boolean value,String name){checks++;if(!value)throw new AssertionError(name);}
static PluginCall request(String base,String method,String path){PluginCall call=new PluginCall();call.data.put("baseUrl",base);call.data.put("method",method);call.data.put("path",path);return call;}
static PluginCall run(DshHostPlugin plugin,PluginCall call)throws Exception{plugin.request(call);call.await();check(call.completions.get()==1,"request settles once");return call;}
public static void main(String[] args)throws Exception{
String base=args[0];DshHostPlugin plugin=new DshHostPlugin();
try{
for(String bad:new String[]{"file:///private","https://user:secret@example.com","http://localhost/private","http://localhost:0","http://localhost/?token=secret"}){PluginCall call=run(plugin,request(bad,"GET","/?token=secret"));check("DSH_INVALID".equals(call.code),"reject bad origin");}
for(String path:new String[]{"/api/arbitrary/method","/api/session/../list","/api/session/list?x=1","//other.example/","/api/remote.mux"}){PluginCall call=run(plugin,request(base,"POST",path));check("DSH_INVALID".equals(call.code),"reject bad route");}
for(String path:new String[]{"/__verify/extra","/__verify?next=/api/session/list","/__verify/status/"}){PluginCall call=run(plugin,request(base,"POST",path));check("DSH_INVALID".equals(call.code),"reject auth route extensions");}
PluginCall wrongMethod=run(plugin,request(base,"GET","/__verify"));check("DSH_INVALID".equals(wrongMethod.code),"auth endpoints are POST only");
for(String body:new String[]{null,"{}","[]","null","{\"ticket\":null}","{\"password\":7}","{\"ticket\":\"\"}","{\"ticket\":\"bad\\nvalue\"}","{\"ticket\":\"x\",\"requestId\":\"x\"}","{\"ticket\":\"private-ticket-must-not-appear\",\"url\":\"http://other.example\"}","{\"ticket\":\""+"t".repeat(1025)+"\"}","{\"password\":\""+"p".repeat(4097)+"\"}","{\"password\":\""+"\\u4e2d".repeat(3000)+"\"}"}){
 PluginCall bad=request(base,"POST","/__verify");if(body!=null)bad.data.put("body",body);run(plugin,bad);
 check("DSH_INVALID".equals(bad.code)&&!bad.message.contains("private-ticket-must-not-appear"),"invalid auth body is rejected with a sanitized error");
}
for(String body:new String[]{"{}","{\"ticket\":\"x\"}","{\"requestId\":null}","{\"requestId\":\"\"}","{\"requestId\":\"x\",\"password\":\"p\"}","{\"requestId\":\""+"r".repeat(1025)+"\"}"}){
 PluginCall bad=request(base,"POST","/__verify/status");bad.data.put("body",body);run(plugin,bad);check("DSH_INVALID".equals(bad.code),"status only accepts a nonempty bounded requestId");
}
check(DshHostPolicy.body("POST","/__verify","{\"ticket\":\""+"t".repeat(1024)+"\"}").length>1024,"ticket boundary remains usable");
check(DshHostPolicy.body("POST","/__verify","{\"password\":\""+"中".repeat(4096)+"\"}").length>4096,"Unicode password boundary remains usable");
for(String cookie:new String[]{"other=private","dsh-gw=fixture.epoch.signature","dsh-device=short","dsh-device=install_fixture-123","dsh-gw=fixture.epoch.signature; dsh-device=install_fixture-123; other=private","dsh-gw=fixture; dsh-gw=duplicate; dsh-device=install_fixture-123","dsh-auth-local=private; Path=/","dsh-auth-local=private\n","dsh-device=install_fixture-123\r\nHost: fake","dsh-gw=fixture; dsh-device=install_fixture-123,other=private"}){
 PluginCall bad=request(base,"POST","/api/session/list");bad.data.put("cookie",cookie);run(plugin,bad);check("DSH_INVALID".equals(bad.code),"cookie names, pairing and control characters are constrained");
}
PluginCall pendingSocket=new PluginCall();pendingSocket.data.put("baseUrl",base);pendingSocket.data.put("id","pending-cannot-open");pendingSocket.data.put("cookie","dsh-device=install_fixture-123");plugin.openSocket(pendingSocket);pendingSocket.await();check("DSH_INVALID".equals(pendingSocket.code),"temporary device identity cannot open a session socket");
PluginCall login=request(base,"GET","/?token=secret");login.data.put("hostHeader","localhost:3080");run(plugin,login);check(login.code==null&&((Number)login.result.get("status")).intValue()==303,"return redirect without following");check(login.result.get("setCookies").toString().contains("dsh-auth-local=private"),"return HttpOnly cookie");
PluginCall rpc=request(base,"POST","/api/session/list");rpc.data.put("body","{\"request\":{\"text\":\"你好\"}}");rpc.data.put("cookie","dsh-auth-local=private");run(plugin,rpc);check(rpc.code==null&&rpc.result.get("body").toString().contains("电脑回复"),"real HTTP UTF8 RPC");
PluginCall injection=request(base,"GET","/?token=secret");injection.data.put("cookie","x\r\nOrigin: evil");run(plugin,injection);check("DSH_INVALID".equals(injection.code),"header injection refused");
PluginCall verify=request(base,"POST","/__verify");verify.data.put("body","{\"ticket\":\"one-time-fixture\",\"password\":\"可选密码\"}");verify.data.put("cookie","dsh-device=install_fixture-123");run(plugin,verify);check(verify.code==null&&((Number)verify.result.get("status")).intValue()==202&&verify.result.get("body").toString().contains("req-fixture-123"),"real gateway ticket exchange returns pending approval");
PluginCall poll=request(base,"POST","/__verify/status");poll.data.put("body","{\"requestId\":\"req-fixture-123\"}");poll.data.put("cookie","dsh-device=install_fixture-123");run(plugin,poll);check(poll.code==null&&((Number)poll.result.get("status")).intValue()==200&&poll.result.get("setCookies").toString().contains("dsh-gw=fixture.epoch.signature")&&poll.result.get("setCookies").toString().contains("dsh-device=install_fixture-123"),"real gateway approval returns both HttpOnly cookies");
PluginCall gatewayRpc=request(base,"POST","/api/session/list");gatewayRpc.data.put("body","{}");gatewayRpc.data.put("cookie","dsh-gw=fixture.epoch.signature; dsh-device=install_fixture-123");run(plugin,gatewayRpc);check(gatewayRpc.code==null&&((Number)gatewayRpc.result.get("status")).intValue()==200,"paired gateway cookies authenticate RPC");
check(DshHostPolicy.origin("https://[::1]:3080").getHost()!=null,"IPv6 accepted");
PluginCall socket=new PluginCall();socket.data.put("baseUrl",base);socket.data.put("id","socket-1");socket.data.put("cookie","dsh-auth-local=private");plugin.openSocket(socket);socket.await();check(socket.code==null,"socket open before resolve");
PluginCall send=new PluginCall();send.data.put("id","socket-1");send.data.put("data","{\"type\":\"open\"}");plugin.sendSocket(send);send.await();check(send.code==null,"send native WebSocket frame");
long until=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(5);while(plugin.events.stream().noneMatch(event->"message".equals(event.get("type")))&&System.nanoTime()<until)Thread.sleep(5);check(plugin.events.stream().anyMatch(event->"{\"type\":\"open\"}".equals(event.get("data"))),"receive native WebSocket text event");
PluginCall duplicate=new PluginCall();duplicate.data.put("baseUrl",base);duplicate.data.put("id","socket-1");plugin.openSocket(duplicate);duplicate.await();check("DSH_BUSY".equals(duplicate.code),"duplicate socket refused");
plugin.removeAllListeners();check(plugin.events.isEmpty(),"page reset removes old listeners and events");
PluginCall staleSend=new PluginCall();staleSend.data.put("id","socket-1");staleSend.data.put("data","old document");plugin.sendSocket(staleSend);staleSend.await();check("DSH_NETWORK".equals(staleSend.code),"page reset closes prior document socket");
PluginCall reopened=new PluginCall();reopened.data.put("baseUrl",base);reopened.data.put("id","socket-1");reopened.data.put("cookie","dsh-device=install_fixture-123; dsh-gw=fixture.epoch.signature");plugin.openSocket(reopened);reopened.await();check(reopened.code==null,"same socket ID can reconnect with paired gateway cookies after page reset");
PluginCall close=new PluginCall();close.data.put("id","socket-1");plugin.closeSocket(close);close.await();check(close.code==null,"close socket");
}finally{plugin.handleOnDestroy();}
PluginCall closed=run(plugin,request(base,"POST","/api/session/list"));check("DSH_BUSY".equals(closed.code),"destroyed plugin rejects new work");
System.out.println("PASS DshHost production Java + real HTTP/WebSocket: "+checks+" assertions");
}
}`);
sources.push(join(root, "android/app/src/main/java/com/stellatalk/app/DshHostPolicy.java"), join(root, "android/app/src/main/java/com/stellatalk/app/DshHostPlugin.java"));
function run(command, args) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? done() : reject(new Error(`${command} failed: ${code}`)));
  });
}
await run("javac", ["-encoding", "UTF-8", "-cp", dependencies.join(delimiter), "-d", classes, ...sources]);
const requests = [];
const server = http.createServer(async (request, response) => {
  let body = "";for await (const chunk of request) body += chunk;
  requests.push({ url: request.url, headers: request.headers, body });
  if (request.url.startsWith("/?token=")) {
    response.writeHead(303, { "Set-Cookie": "dsh-auth-local=private; HttpOnly; Path=/", Location: "/redirected" });response.end();
  } else if (request.url === "/__verify") {
    response.writeHead(202, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify({ ok: false, code: "pending", requestId: "req-fixture-123", pairCode: "123456" }));
  } else if (request.url === "/__verify/status") {
    response.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": ["dsh-gw=fixture.epoch.signature; HttpOnly; Path=/", "dsh-device=install_fixture-123; HttpOnly; Path=/"] });
    response.end(JSON.stringify({ ok: true, approved: true }));
  } else { response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });response.end('{"ok":true,"text":"电脑回复"}'); }
});
const websocket = new WebSocketServer({ noServer: true });
server.on("upgrade", (request, socket, head) => {
  assert.equal(request.url, "/api/remote.mux");
  assert.equal(request.headers.origin, undefined);
  assert.ok(["dsh-auth-local=private", "dsh-device=install_fixture-123; dsh-gw=fixture.epoch.signature"].includes(request.headers.cookie));
  websocket.handleUpgrade(request, socket, head, (client) => client.on("message", (data) => client.send(data.toString())));
});
server.listen(0, "127.0.0.1");await once(server, "listening");
try {
  await run("java", ["-cp", [classes, ...dependencies].join(delimiter), "com.stellatalk.app.DshHostHarness", `http://127.0.0.1:${server.address().port}`]);
  assert.equal(requests.length, 5);
  assert.equal(requests[0].headers.host, "localhost:3080");
  assert.equal(requests[0].headers.origin, undefined);
  assert.equal(requests[1].headers.cookie, "dsh-auth-local=private");
  assert.match(requests[1].body, /你好/u);
  assert.deepEqual(requests.slice(2).map((request) => [request.url, request.headers.cookie, request.headers.origin]), [
    ["/__verify", "dsh-device=install_fixture-123", undefined],
    ["/__verify/status", "dsh-device=install_fixture-123", undefined],
    ["/api/session/list", "dsh-gw=fixture.epoch.signature; dsh-device=install_fixture-123", undefined],
  ]);
  assert.deepEqual(JSON.parse(requests[2].body), { ticket: "one-time-fixture", password: "可选密码" });
  assert.deepEqual(JSON.parse(requests[3].body), { requestId: "req-fixture-123" });
  assert.match(requests[2].headers["content-type"], /application\/json/u);
  const manifest = await readFile(join(root, "android/app/src/main/AndroidManifest.xml"), "utf8");
  assert.doesNotMatch(manifest, /android:host="bridge"/u);
} finally {
  for (const client of websocket.clients) client.terminate();
  websocket.close();server.closeAllConnections();await new Promise((done) => server.close(done));
}
