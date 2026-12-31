import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import http from "node:http";
import https from "node:https";
import * as tls from "node:tls";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { afterEach, beforeEach, test } from "node:test";
import { WebSocketServer } from "ws";
import { createDshTransport, validateDshOptions, DSH_LIMITS } from "../desktop/dsh-transport.mjs";

let server;
let websocket;
let baseUrl;
let transport;
let mode;
let calls;
let upgrades;
let events;

beforeEach(async () => {
  calls = []; upgrades = []; events = []; mode = "normal";
  server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    calls.push({ path: request.url, headers: request.headers, body });
    if (mode === "hang") return;
    if (request.url.startsWith("/?token=")) {
      response.writeHead(303, { "Set-Cookie": ["dsh-auth-local=private; HttpOnly; Path=/"], Location: "/redirected" });
      response.end(); return;
    }
    if (request.url === "/__verify") {
      response.writeHead(202, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ ok: false, code: "pending", requestId: "req-fixture-123", pairCode: "123456" })); return;
    }
    if (request.url === "/__verify/status") {
      response.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": [
        "dsh-gw=fixture.epoch.signature; HttpOnly; Path=/", "dsh-device=install_fixture-123; HttpOnly; Path=/",
      ] });
      response.end(JSON.stringify({ ok: true, approved: true })); return;
    }
    if (mode === "large") { response.writeHead(200, { "Content-Length": DSH_LIMITS.responseBytes + 1 }); response.end(); return; }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: true, value: { text: "电脑回复" } }));
  });
  websocket = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    upgrades.push({ path: request.url, headers: request.headers });
    websocket.handleUpgrade(request, socket, head, (client) => {
      websocket.emit("connection", client, request);
      client.on("message", (data) => client.send(data.toString()));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  transport = createDshTransport((event) => events.push(event));
});

afterEach(async () => {
  transport.dispose();
  for (const client of websocket.clients) client.terminate();
  websocket.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

test("login captures HttpOnly cookies without following the redirect or sending Origin", async () => {
  const result = await transport.request({ baseUrl, method: "GET", path: "/?token=private-launch-token", hostHeader: "localhost:3080" });
  assert.equal(result.status, 303);
  assert.match(result.setCookies[0], /^dsh-auth-local=private;/u);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.host, "localhost:3080");
  assert.equal(calls[0].headers.origin, undefined);
});

test("RPC transmits only the DSH endpoint with the configured cookie", async () => {
  const result = await transport.request({ baseUrl, method: "POST", path: "/api/session/prompt", cookie: "dsh-auth-local=private", body: '{"request":{"text":"你好"}}' });
  assert.equal(result.status, 200);
  assert.match(result.body, /电脑回复/u);
  assert.equal(calls[0].headers.cookie, "dsh-auth-local=private");
  assert.equal(calls[0].headers.origin, undefined);
  assert.match(calls[0].body, /你好/u);
});

test("gateway authentication sends a ticket and polls approval with the same temporary device cookie", async () => {
  const cookie = "dsh-device=install_fixture-123";
  const start = await transport.request({ baseUrl, method: "POST", path: "/__verify", cookie,
    body: JSON.stringify({ ticket: "one-time-fixture", password: "可选密码" }) });
  assert.equal(start.status, 202);
  assert.equal(JSON.parse(start.body).requestId, "req-fixture-123");
  const approved = await transport.request({ baseUrl, method: "POST", path: "/__verify/status", cookie,
    body: JSON.stringify({ requestId: "req-fixture-123" }) });
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.setCookies, ["dsh-gw=fixture.epoch.signature; HttpOnly; Path=/", "dsh-device=install_fixture-123; HttpOnly; Path=/"]);
  assert.deepEqual(calls.map((call) => [call.path, call.headers.cookie, call.headers.origin]), [
    ["/__verify", cookie, undefined], ["/__verify/status", cookie, undefined],
  ]);
  assert.deepEqual(JSON.parse(calls[0].body), { ticket: "one-time-fixture", password: "可选密码" });
  assert.deepEqual(JSON.parse(calls[1].body), { requestId: "req-fixture-123" });
  assert.match(calls[0].headers["content-type"], /application\/json/u);
});

test("gateway session and device cookies are accepted together for RPC and WebSocket in either order", async () => {
  for (const [index, cookie] of [
    "dsh-gw=fixture.epoch.signature; dsh-device=install_fixture-123",
    "dsh-device=install_fixture-123; dsh-gw=fixture.epoch.signature",
  ].entries()) {
    assert.equal((await transport.request({ baseUrl, method: "POST", path: "/api/session/list", cookie, body: "{}" })).status, 200);
    await transport.openSocket({ baseUrl, id: `gateway-${index}`, cookie });
    assert.equal(calls[index].headers.cookie, cookie);
    assert.equal(upgrades[index].headers.cookie, cookie);
    await transport.closeSocket({ id: `gateway-${index}` });
  }
});

test("authentication has an exact endpoint and body whitelist without leaking supplied credentials in errors", async () => {
  const secret = "private-ticket-must-not-appear";
  for (const invalid of [
    { method: "GET", path: "/__verify", body: '{"ticket":"x"}' },
    { path: "/__verify/extra", body: '{"ticket":"x"}' },
    { path: "/__verify?next=/api/session/list", body: '{"ticket":"x"}' },
    { path: "/__verify/status/", body: '{"requestId":"x"}' },
    ...[undefined, "{}", "[]", "null", '{"ticket":null}', '{"password":7}', '{"ticket":""}',
      '{"ticket":"bad\\nvalue"}', '{"ticket":"x","requestId":"x"}',
      JSON.stringify({ ticket: secret, url: "http://other.example" }),
      JSON.stringify({ ticket: "t".repeat(1025) }), JSON.stringify({ password: "p".repeat(4097) }),
    ].map((body) => ({ path: "/__verify", body })),
    ...["{}", '{"ticket":"x"}', '{"requestId":null}', '{"requestId":""}', '{"requestId":"x","password":"p"}',
      JSON.stringify({ requestId: "r".repeat(1025) }),
    ].map((body) => ({ path: "/__verify/status", body })),
  ]) await assert.rejects(transport.request({ baseUrl, method: "POST", ...invalid }), (error) => {
    assert.equal(error.code, "DSH_INVALID");
    assert.equal(error.message.includes(secret), false);
    return true;
  });
  assert.equal(calls.length, 0);
});

test("authentication bounds raw UTF8 bytes separately from field lengths", async () => {
  for (const body of [JSON.stringify({ ticket: "t".repeat(1024) }), JSON.stringify({ password: "中".repeat(4096) })]) {
    assert.equal(validateDshOptions({ baseUrl, method: "POST", path: "/__verify", body }).body, body);
  }
  const escaped = '{"password":"' + "\\u4e2d".repeat(3000) + '"}';
  assert.ok(Buffer.byteLength(escaped) > DSH_LIMITS.authBytes);
  await assert.rejects(transport.request({ baseUrl, method: "POST", path: "/__verify", body: escaped }), (error) => error.code === "DSH_TOO_LARGE");
  assert.equal(calls.length, 0);
});

test("cookies reject extra names, duplicates and attributes; temporary device identity is authentication-only", async () => {
  for (const cookie of [
    "other=private", "dsh-gw=fixture.epoch.signature", "dsh-device=short", "dsh-device=install_fixture-123",
    "dsh-gw=fixture.epoch.signature; dsh-device=install_fixture-123; other=private",
    "dsh-gw=fixture; dsh-gw=duplicate; dsh-device=install_fixture-123",
    "dsh-auth-local=private; Path=/", "dsh-auth-local=private\n", "dsh-device=install_fixture-123\r\nHost: fake",
    "dsh-gw=fixture; dsh-device=install_fixture-123,other=private",
  ]) await assert.rejects(transport.request({ baseUrl, method: "POST", path: "/api/session/list", body: "{}", cookie }), (error) => error.code === "DSH_INVALID");
  await assert.rejects(transport.openSocket({ baseUrl, id: "pending-cannot-open", cookie: "dsh-device=install_fixture-123" }), (error) => error.code === "DSH_INVALID");
  assert.equal(calls.length, 0);
  assert.equal(upgrades.length, 0);
});

test("rejects arbitrary routes, protocols and header injection before network I/O", async () => {
  for (const invalid of [
    { method: "POST", path: "/api/arbitrary/execute" }, { method: "GET", path: "/api/session/list" },
    { method: "POST", path: "/api/session/../list" }, { method: "POST", path: "/api/session/list?token=x" },
    { method: "GET", path: "//other.example/?token=x" }, { method: "GET", path: "/?token=x", cookie: "x\r\nOrigin: fake" },
    { method: "GET", path: "/?token=x", hostHeader: "other.example/steal" },
    { method: "GET", path: "/?token=x", hostHeader: "host:99999" },
    { method: "GET", path: "/?token=x", baseUrl: "file:///etc/passwd" },
    { method: "GET", path: "/?token=x", baseUrl: `${baseUrl}/private` },
    { method: "GET", path: "/?token=x", baseUrl: "https://user:password@example.com" },
  ]) await assert.rejects(transport.request({ baseUrl, ...invalid }), /DSH/u);
  assert.equal(calls.length, 0);
});

test("bounds request and response sizes, including multibyte request bodies", async () => {
  await assert.rejects(transport.request({ baseUrl, method: "POST", path: "/api/session/prompt", body: "中".repeat(DSH_LIMITS.requestBytes / 3 + 1) }), /大小上限/u);
  mode = "large";
  await assert.rejects(transport.request({ baseUrl, method: "POST", path: "/api/session/list", body: "{}" }), /大小上限/u);
});

test("WebSocket opens before resolving, omits Origin and emits bounded text events", async () => {
  await transport.openSocket({ id: "connection-1", baseUrl, hostHeader: "localhost:3080", cookie: "dsh-auth-local=private" });
  assert.equal(events[0].type, "open");
  assert.equal(upgrades[0].path, "/api/remote.mux");
  assert.equal(upgrades[0].headers.origin, undefined);
  assert.equal(upgrades[0].headers.host, "localhost:3080");
  assert.equal(upgrades[0].headers.cookie, "dsh-auth-local=private");
  await transport.sendSocket({ id: "connection-1", data: '{"type":"open","endpoint":"$events"}' });
  for (let attempt = 0; attempt < 100 && !events.some((event) => event.type === "message"); attempt++) await new Promise((done) => setTimeout(done, 5));
  assert.equal(events.find((event) => event.type === "message")?.data, '{"type":"open","endpoint":"$events"}');
  await assert.rejects(transport.sendSocket({ id: "connection-1", data: "x".repeat(DSH_LIMITS.requestBytes + 1) }), /大小上限/u);
  await assert.rejects(transport.openSocket({ id: "connection-1", baseUrl }));
  await transport.closeSocket({ id: "connection-1" });
  await assert.rejects(transport.sendSocket({ id: "connection-1", data: "x" }));
});

test("disposing closes pending work and prevents reuse", async () => {
  mode = "hang";
  const pending = transport.request({ baseUrl, method: "POST", path: "/api/session/list", body: "{}" });
  transport.dispose();
  await assert.rejects(pending, /DSH/u);
  await assert.rejects(transport.openSocket({ id: "connection-1", baseUrl }), /DSH/u);
});

test("validates IPv6 origins and explicit forwarded Host without altering TLS identity", () => {
  const result = validateDshOptions({ baseUrl: "https://[::1]:3080", hostHeader: "127.0.0.1:3080", method: "POST", path: "/api/session/list" });
  assert.equal(result.url.hostname, "[::1]");
  assert.equal(result.headers.Host, "127.0.0.1:3080");
});

test("HTTPS and WSS verify the URL identity even when Host is overridden", async () => {
  // Generate a one-day localhost identity solely for this test.
  const dir = await mkdtemp(join(tmpdir(), "stella-tls-"));
  const certFile = join(dir, "cert.pem");
  const keyFile = join(dir, "key.pem");
  let cert, key;
  try {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
      "-keyout", keyFile, "-out", certFile,
    ], { stdio: "pipe" });
    cert = await readFile(certFile, "utf8");
    key = await readFile(keyFile, "utf8");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const originalTrust = tls.getCACertificates("default");
  const hosts = [];
  const servernames = [];
  const secureSockets = new WebSocketServer({ noServer: true });
  const secure = https.createServer({ cert, key }, (request, response) => {
    hosts.push(request.headers.host);
    response.end("{}");
  });
  secure.on("secureConnection", (socket) => servernames.push(socket.servername));
  secure.on("upgrade", (request, socket, head) => {
    hosts.push(request.headers.host);
    secureSockets.handleUpgrade(request, socket, head, (client) => secureSockets.emit("connection", client));
  });
  secure.listen(0, "127.0.0.1");
  await once(secure, "listening");
  const origin = `https://localhost:${secure.address().port}`;
  const hostHeader = "forwarded.internal:3080";
  try {
    await assert.rejects(transport.request({ baseUrl: origin, hostHeader, method: "POST", path: "/api/session/list", body: "{}" }));
    tls.setDefaultCACertificates([...originalTrust, cert]);
    assert.equal((await transport.request({ baseUrl: origin, hostHeader, method: "POST", path: "/api/session/list", body: "{}" })).status, 200);
    await transport.openSocket({ id: "tls-forwarded", baseUrl: origin, hostHeader });
    assert.deepEqual(hosts, [hostHeader, hostHeader]);
    assert.deepEqual(servernames, ["localhost", "localhost"]);
    // A DNS-only localhost certificate must fail for an IP URL, even if Host matches its DNS SAN.
    const wrongIdentity = `https://127.0.0.1:${secure.address().port}`;
    await assert.rejects(transport.request({ baseUrl: wrongIdentity, hostHeader: "localhost", method: "POST", path: "/api/session/list", body: "{}" }));
    await assert.rejects(transport.openSocket({ id: "tls-wrong-identity", baseUrl: wrongIdentity, hostHeader: "localhost" }));
    await transport.closeSocket({ id: "tls-forwarded" });
  } finally {
    tls.setDefaultCACertificates(originalTrust);
    for (const client of secureSockets.clients) client.terminate();
    secureSockets.close();
    secure.closeAllConnections();
    await new Promise((done) => secure.close(done));
  }
});
