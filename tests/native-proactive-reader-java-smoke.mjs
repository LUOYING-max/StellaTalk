import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Only test-side Android/JSON adapters use Gson. The actual Android helper has
// no new runtime dependency, and this harness does not use shared task classes.
const root = resolve(import.meta.dirname, "..");
const work = join(root, ".cache/native-proactive-reader-harness");
const sources = [];
function source(name, content) {
  const file = join(work, "src", name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  sources.push(file);
}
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
if (!gson)
  throw new Error(
    "The locally cached Gson JAR is required; no downloads are performed.",
  );

// Export these small source adapters so the inbox harness can compile the same
// production reader without importing or regenerating another harness's files.
export const androidJsonReaderAdapters = {
  "android/util/JsonToken.java": `package android.util;
public enum JsonToken { BEGIN_ARRAY, END_ARRAY, BEGIN_OBJECT, END_OBJECT, NAME, STRING, NUMBER, BOOLEAN, NULL, END_DOCUMENT }`,
  "android/util/JsonReader.java": `package android.util;
import java.io.*;
public final class JsonReader implements Closeable {
 private final com.google.gson.stream.JsonReader reader;
 private String cached;private JsonToken cachedToken;
 public JsonReader(Reader input){reader=new com.google.gson.stream.JsonReader(input);}
 public void setLenient(boolean value){reader.setLenient(value);}
 public JsonToken peek()throws IOException{if(cachedToken!=null)return cachedToken;JsonToken token=JsonToken.valueOf(reader.peek().name());if(token==JsonToken.STRING||token==JsonToken.NUMBER){cached=reader.nextString();cachedToken=token;}else if(token==JsonToken.NAME){cached=reader.nextName();cachedToken=token;}return token;}
 public void beginObject()throws IOException{reader.beginObject();}public void endObject()throws IOException{reader.endObject();}
 public void beginArray()throws IOException{reader.beginArray();}public void endArray()throws IOException{reader.endArray();}
 public boolean hasNext()throws IOException{JsonToken token=peek();return token!=JsonToken.END_ARRAY&&token!=JsonToken.END_OBJECT&&token!=JsonToken.END_DOCUMENT;}
 public String nextName()throws IOException{if(cachedToken==JsonToken.NAME){String result=cached;cached=null;cachedToken=null;return result;}return reader.nextName();}public String nextString()throws IOException{if(cachedToken==JsonToken.STRING||cachedToken==JsonToken.NUMBER){String result=cached;cached=null;cachedToken=null;return result;}return reader.nextString();}
 public boolean nextBoolean()throws IOException{return reader.nextBoolean();}public void nextNull()throws IOException{reader.nextNull();}
 public void skipValue()throws IOException{if(cachedToken!=null){cached=null;cachedToken=null;}else reader.skipValue();}public void close()throws IOException{reader.close();}
}`,
};
for (const [name, content] of Object.entries(androidJsonReaderAdapters))
  source(name, content);
source(
  "org/json/JSONException.java",
  `package org.json;public class JSONException extends RuntimeException {public JSONException(String value){super(value);}}`,
);
source(
  "org/json/JSONObject.java",
  `package org.json;
import com.google.gson.*;
public class JSONObject {
 public static final Object NULL=new Object();final JsonObject value;
 public JSONObject(){value=new JsonObject();}JSONObject(JsonObject input){value=input;}
 static JsonElement element(Object input){if(input==null||input==NULL)return JsonNull.INSTANCE;if(input instanceof JSONObject)return ((JSONObject)input).value;if(input instanceof JSONArray)return ((JSONArray)input).value;if(input instanceof Boolean)return new JsonPrimitive((Boolean)input);if(input instanceof Number)return new JsonPrimitive((Number)input);return new JsonPrimitive(input.toString());}
 static Object item(JsonElement input){if(input==null||input.isJsonNull())return NULL;if(input.isJsonObject())return new JSONObject(input.getAsJsonObject());if(input.isJsonArray())return new JSONArray(input.getAsJsonArray());JsonPrimitive p=input.getAsJsonPrimitive();return p.isBoolean()?p.getAsBoolean():p.isNumber()?p.getAsNumber():p.getAsString();}
 public JSONObject put(String name,Object input){value.add(name,element(input));return this;}
 public Object get(String name){if(!value.has(name))throw new JSONException("Missing field");return item(value.get(name));}
 public String getString(String name){return value.get(name).getAsString();}public long getLong(String name){return value.get(name).getAsLong();}
 public boolean getBoolean(String name){return value.get(name).getAsBoolean();}public boolean isNull(String name){return !value.has(name)||value.get(name).isJsonNull();}
 public JSONArray getJSONArray(String name){return new JSONArray(value.getAsJsonArray(name));}public JSONObject getJSONObject(String name){return new JSONObject(value.getAsJsonObject(name));}
 public String toString(){return value.toString();}
}`,
);
source(
  "org/json/JSONArray.java",
  `package org.json;
import com.google.gson.*;
public class JSONArray {
 final JsonArray value;public JSONArray(){value=new JsonArray();}JSONArray(JsonArray input){value=input;}
 public JSONArray put(Object input){value.add(JSONObject.element(input));return this;}public int length(){return value.size();}
 public JSONObject getJSONObject(int index){return new JSONObject(value.get(index).getAsJsonObject());}
 public Object get(int index){return JSONObject.item(value.get(index));}public String toString(){return value.toString();}
}`,
);
source(
  "com/stellatalk/app/ProactiveReaderHarness.java",
  `package com.stellatalk.app;
import java.io.*;import java.nio.charset.StandardCharsets;import java.util.*;import org.json.*;
public final class ProactiveReaderHarness {
 static int assertions;
 static void check(boolean value,String label){assertions++;if(!value)throw new AssertionError(label);}
 static InputStream stream(String value){return new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8));}
 static JSONArray parse(String value,int limit,ProactiveInboxResponseReader.Retain filter)throws IOException{return ProactiveInboxResponseReader.read(stream(value),limit,filter,()->false);}
 interface Read {void run()throws Exception;}
 static void rejected(Read read,String label)throws Exception{boolean rejected=false;try{read.run();}catch(IOException expected){rejected=true;}check(rejected,label);}
 static String repeat(char character,int count){char[] buffer=new char[count];Arrays.fill(buffer,character);return new String(buffer);}
 static String message(String id,String avatar,String content,String readAt,long createdAt){return "{\\"id\\":\\""+id+"\\",\\"avatar\\":\\""+avatar+"\\",\\"content\\":\\""+content+"\\",\\"readAt\\":"+readAt+",\\"createdAt\\":"+createdAt+"}";}
 // Supplies huge skipped metadata without constructing a huge byte[] or String.
 static final class RepeatedInput extends InputStream {
  private final byte[] prefix="{\\"metadata\\":[\\"".getBytes(StandardCharsets.UTF_8),suffix="\\"],\\"data\\":[]}".getBytes(StandardCharsets.UTF_8),separator="\\",\\"".getBytes(StandardCharsets.UTF_8);private long repeated;private int start,end,chunk,split;long bytes;
  RepeatedInput(long repeated){this.repeated=repeated;}
  public int read(){int value;if(start<prefix.length)value=prefix[start++];else if(repeated>0){if(chunk==16*1024){value=separator[split++];if(split==separator.length){chunk=0;split=0;}}else{repeated--;chunk++;value='x';}}else if(end<suffix.length)value=suffix[end++];else return -1;bytes++;return value;}
  public int read(byte[] buffer,int offset,int length){int count=0;while(count<length){int value=read();if(value<0)return count==0?-1:count;buffer[offset+count++]=(byte)value;}return count;}
 }
 public static void main(String[] args)throws Exception {
  long now=System.currentTimeMillis();String avatar="data:image/png;base64,"+repeat('A',200*1024-22),content=repeat('x',32000);
  StringBuilder large=new StringBuilder("{\\"data\\":[");
  for(int i=0;i<32;i++){if(i>0)large.append(',');large.append(message("read-"+i,avatar,content,"1",now));}
  large.append(',').append(message("seen",avatar,"old","null",now));
  large.append(',').append(message("expired",avatar,"old","null",now-86400001L));
  large.append(',').append(message("tail",avatar,content,"null",now)).append("]}");
  check(large.length()>5*1024*1024,"fixture crosses the former full-response limit");
  final int[] inspected={0};JSONArray result=parse(large.toString(),100,entry->{inspected[0]++;return entry.isNull("readAt")&&!"seen".equals(entry.getString("id"))&&now-entry.getLong("createdAt")<86400000L;});
  check(inspected[0]==35&&result.length()==1,"stream visits the final unread message while dropping old avatars");
  check("tail".equals(result.getJSONObject(0).getString("id")),"final eligible message survives history");
  check(avatar.equals(result.getJSONObject(0).getString("avatar"))&&content.equals(result.getJSONObject(0).getString("content")),"eligible avatar and body are preserved exactly");
  String unicodeBody=repeat('星',32000);check(unicodeBody.equals(parse(new JSONObject().put("data",new JSONArray().put(new JSONObject().put("content",unicodeBody))).toString(),100,null).getJSONObject(0).getString("content")),"maximum-length Unicode body remains within field and byte budgets");
  JSONArray policy=parse("{\\"ignored\\":{\\"nested\\":[false,null,3]},\\"data\\":[{\\"enabled\\":true,\\"createdAt\\":1794400000001,\\"ratio\\":0.25,\\"values\\":[1,false,null,{\\"title\\":\\"星星✨\\"}]}]}",20,null);
  JSONObject p=policy.getJSONObject(0);check(p.getBoolean("enabled")&&p.getLong("createdAt")==1794400000001L,"policy booleans and epoch milliseconds retain types and precision");
  check(((Number)p.get("ratio")).doubleValue()==0.25&&p.getJSONArray("values").length()==4&&p.getJSONArray("values").get(2)==JSONObject.NULL,"nested arrays decimals and JSON null remain usable");
  check("星星✨".equals(((JSONObject)p.getJSONArray("values").get(3)).getString("title")),"UTF-8 values survive streaming");
  StringBuilder hundred=new StringBuilder("{\\"data\\":[");for(int i=0;i<100;i++){if(i>0)hundred.append(',');hundred.append("{}");}hundred.append("]}");
  check(parse(hundred.toString(),100,null).length()==100,"exactly one hundred inbox records are accepted");
  rejected(()->parse(hundred.toString().replace("]}",",{}]}"),100,null),"one hundred and one records are rejected even when well-formed");
  rejected(()->parse(hundred.toString(),20,null),"policy-specific entry bound is enforced");
  RepeatedInput oversized=new RepeatedInput(32L*1024*1024);rejected(()->ProactiveInboxResponseReader.read(oversized,()->false),"oversized unknown metadata is rejected by total byte budget");
  check(oversized.bytes==32L*1024*1024+1,"byte budget stops after one overflow probe without buffering the package");
  RepeatedInput nearLimit=new RepeatedInput(31L*1024*1024);check(ProactiveInboxResponseReader.read(nearLimit,()->false).length()==0,"unknown metadata below total byte budget is skipped without retaining strings");
  for(String malformed:new String[]{"{\\"data\\":[{\\"id\\":\\"cut", "{\\"data\\":[{}]", "{\\"data\\":[{}]}{}", "{\\"data\\":null}", "{\\"data\\":[],\\"data\\":[]}", "{\\"data\\":[1]}", "{}"})rejected(()->parse(malformed,100,null),"incomplete or unexpected API shape is rejected");
  rejected(()->parse("{\\"data\\":[{\\"value\\":\\""+repeat('x',256*1024+1)+"\\"}]}",100,null),"oversized string field is rejected");
  StringBuilder entry=new StringBuilder("{\\"data\\":[{");for(int i=0;i<3;i++){if(i>0)entry.append(',');entry.append('"').append(i).append("\\":\\"").append(repeat('x',200*1024)).append('"');}entry.append("}]}");
  rejected(()->parse(entry.toString(),100,null),"large individual object is bounded independently of package size");
  String deep="0";for(int i=0;i<15;i++)deep="["+deep+"]";final String deepValue="{\\"data\\":[{\\"deep\\":"+deep+"}]}";rejected(()->parse(deepValue,100,null),"excessive JSON nesting is rejected");
  final String deepMetadata="{\\"metadata\\":"+deep+",\\"data\\":[]}";rejected(()->parse(deepMetadata,100,null),"skipped metadata cannot bypass the nesting budget");
  rejected(()->parse("{\\"metadata\\":\\""+repeat('x',256*1024+1)+"\\",\\"data\\":[]}",100,null),"skipped metadata cannot bypass the individual token budget");
  byte[] rawLiteral=("{\\"data\\":["+repeat('1',1024*1024)+"]}").getBytes(StandardCharsets.UTF_8);ByteArrayInputStream literalInput=new ByteArrayInputStream(rawLiteral);
  rejected(()->ProactiveInboxResponseReader.read(literalInput,()->false),"unquoted scalar tokens are bounded before eager array lookahead");
  check(literalInput.available()>rawLiteral.length-16384,"oversized literal is rejected before the parser can buffer the complete token");
  String manyValues="{\\"data\\":[{\\"values\\":["+repeat('0',1);StringBuilder values=new StringBuilder(manyValues);for(int i=0;i<1024;i++)values.append(",0");values.append("]}]}");rejected(()->parse(values.toString(),100,null),"single-entry node count is bounded");
  rejected(()->ProactiveInboxResponseReader.read(stream("{\\"data\\":[]}"),()->true),"already-cancelled reads do not return success");
  final boolean[] cancel={false};rejected(()->ProactiveInboxResponseReader.read(stream("{\\"data\\":[{},{}]}"),100,object->{cancel[0]=true;return true;},()->cancel[0]),"mid-array cancellation never returns partial results");
  final int[] checks={0};RepeatedInput cancelledInput=new RepeatedInput(1024*1024);rejected(()->ProactiveInboxResponseReader.read(cancelledInput,()->++checks[0]>10),"cancellation is checked while skipping large metadata");
  check(cancelledInput.bytes<1024*1024,"cancelled stream stops reading promptly");
  System.out.println("PASS proactive production streaming reader: "+assertions+" assertions (host adapters; no device delivery claim)");
 }
}`,
);
sources.push(
  join(
    root,
    "android/app/src/main/java/com/stellatalk/app/ProactiveInboxResponseReader.java",
  ),
);
const classes = join(work, "classes");
mkdirSync(classes, { recursive: true });
const separator = process.platform === "win32" ? ";" : ":";
for (const [command, args] of [
  ["javac", ["-encoding", "UTF-8", "-cp", gson, "-d", classes, ...sources]],
  [
    "java",
    [
      "-Xmx128m",
      "-cp",
      [classes, gson].join(separator),
      "com.stellatalk.app.ProactiveReaderHarness",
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
