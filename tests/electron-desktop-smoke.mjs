import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { once } from "node:events";
import { _electron as electron, expect } from "@playwright/test";
import { WebSocketServer } from "ws";
import { SESSION_PARTITION, SITE_URL } from "../desktop/config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
await mkdir(join(root, ".cache"), { recursive: true });
const evidence = await mkdtemp(join(root, ".cache", "desktop-smoke-"));
const profile = join(evidence, "profile");
const packaged = process.argv.includes("--packaged");
const live = process.argv.includes("--live");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
let application;
let failNextLoad = false;
const dshRequests = [];
const dshUpgrades = [];
const dshServer = http.createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  dshRequests.push({ path: request.url, headers: request.headers, body });
  if (request.url.startsWith("/?token=")) {
    response.writeHead(303, { Location: "/redirected", "Set-Cookie": "dsh-auth-fixture=private; HttpOnly; Path=/" });
    response.end();
  } else {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end('{"ok":true,"value":{"text":"电脑回复"}}');
  }
});
const dshSockets = new WebSocketServer({ noServer: true });
dshServer.on("upgrade", (request, socket, head) => {
  dshUpgrades.push({ path: request.url, headers: request.headers });
  dshSockets.handleUpgrade(request, socket, head, (client) => {
    dshSockets.emit("connection", client, request);
    client.on("message", (data) => client.send(data.toString()));
  });
});
if (!live) {
  dshServer.listen(0, "127.0.0.1");
  await once(dshServer, "listening");
}

async function launch() {
  application = await electron.launch({
    executablePath: process.env.STELLATALK_DESKTOP_TEST_EXECUTABLE || (packaged ? join(root, "artifacts", `stellatalk-desktop-${version}`, "win-unpacked", "樱绊.exe") : undefined),
    args: [...(packaged ? [] : [join(root, "desktop", "main.mjs")]), `--user-data-dir=${profile}`],
    env, cwd: root, timeout: 60000,
  });
  const page = await application.firstWindow();
  if (!live) {
    await application.context().route(`${SITE_URL}**`, async (route) => {
      if (failNextLoad) {
        failNextLoad = false;
        await route.abort("internetdisconnected");
      } else {
        await route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><title>樱绊 fixture</title>
          <h1>Desktop fixture</h1>
          <a href="https://example.com/help" id="external">外部链接</a>
          <a href="${SITE_URL}?desktop-fixture=1" target="_blank" id="internal">本站链接</a>` });
      }
    });
  }
  await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  return page;
}

try {
  let page = await launch();
  const prefs = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.webSecurity, true);
  assert.equal(prefs.webviewTag, false);
  assert.equal(await application.evaluate(({ BrowserWindow, session }, partition) =>
    BrowserWindow.getAllWindows()[0].webContents.session === session.fromPartition(partition), SESSION_PARTITION), true);
  assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process]), ["undefined", "undefined"]);
  assert.equal(await page.evaluate(() => typeof window.stellaDshHost?.request), "function");

  if (live) {
    await page.locator("#app > *").first().waitFor({ state: "visible", timeout: 30000 });
    assert.equal(new URL(page.url()).origin, new URL(SITE_URL).origin);
    assert.equal(await page.title(), "樱绊");
    await page.screenshot({ path: join(evidence, "live-desktop.png"), fullPage: true });
    console.log(JSON.stringify({ result: "passed", packaged, live, url: page.url(), title: await page.title(), evidence }));
  } else {
    await expect(page.getByRole("heading", { name: "Desktop fixture" })).toBeVisible();
    const baseUrl = `http://127.0.0.1:${dshServer.address().port}`;
    const login = await page.evaluate((baseUrl) => window.stellaDshHost.request({ baseUrl,
      method: "GET", path: "/?token=fixture-launch", hostHeader: "localhost:3080" }), baseUrl);
    assert.equal(login.status, 303);
    assert.match(login.setCookies[0], /^dsh-auth-fixture=private;/u);
    const reply = await page.evaluate((baseUrl) => window.stellaDshHost.request({ baseUrl,
      method: "POST", path: "/api/session/list", cookie: "dsh-auth-fixture=private", body: '{"request":{"text":"你好"}}' }), baseUrl);
    assert.equal(reply.status, 200);
    assert.match(reply.body, /电脑回复/u);
    assert.equal(dshRequests.length, 2);
    assert.equal(dshRequests[0].headers.host, "localhost:3080");
    assert.equal(dshRequests[0].headers.origin, undefined);
    assert.equal(dshRequests[1].headers.cookie, "dsh-auth-fixture=private");
    assert.match(dshRequests[1].body, /你好/u);
    await page.evaluate(async (baseUrl) => {
      window.__dshEvents = [];
      window.__dshListener = await window.stellaDshHost.addListener("socketEvent", (event) => window.__dshEvents.push(event));
      await window.stellaDshHost.openSocket({ baseUrl, id: "smoke", cookie: "dsh-auth-fixture=private" });
      await window.stellaDshHost.sendSocket({ id: "smoke", data: '{"type":"open","endpoint":"$events"}' });
    }, baseUrl);
    await expect.poll(() => page.evaluate(() => window.__dshEvents.some((event) => event.type === "message"
      && event.data === '{"type":"open","endpoint":"$events"}'))).toBe(true);
    assert.equal(dshUpgrades[0].path, "/api/remote.mux");
    assert.equal(dshUpgrades[0].headers.origin, undefined);
    assert.equal(dshUpgrades[0].headers.cookie, "dsh-auth-fixture=private");
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.srcdoc = "<!doctype html><title>Untrusted subframe</title>";
      document.body.append(frame);
    });
    await expect.poll(() => page.frames().length).toBe(2);
    assert.equal(await page.frames()[1].evaluate(() => typeof window.stellaDshHost), "undefined");
    await page.evaluate(() => window.__dshListener.remove());
    await application.evaluate(({ shell }) => {
      globalThis.__desktopExternalLinks = [];
      shell.openExternal = async (url) => { globalThis.__desktopExternalLinks.push(url); };
    });
    await page.locator("#external").click({ noWaitAfter: true });
    await expect.poll(() => application.evaluate(() => globalThis.__desktopExternalLinks)).toEqual(["https://example.com/help"]);
    assert.equal(page.url(), SITE_URL);
    // Electron prevents the external navigation; reset Playwright's pending navigation tracker.
    await page.goto(SITE_URL, { waitUntil: "domcontentloaded" });
    await page.locator("#internal").click({ noWaitAfter: true });
    await expect(page).toHaveURL(`${SITE_URL}?desktop-fixture=1`);
    await expect.poll(() => dshSockets.clients.size).toBe(0);
    await page.evaluate(() => { window.open("file:///C:/Windows/win.ini"); });
    assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    assert.deepEqual(await application.evaluate(() => globalThis.__desktopExternalLinks), ["https://example.com/help"]);

    await page.evaluate(async () => {
      localStorage.setItem("desktop-smoke", "persistent");
      const request = indexedDB.open("desktop-smoke", 1);
      await new Promise((resolveDB, reject) => {
        request.onupgradeneeded = () => request.result.createObjectStore("messages");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolveDB();
      });
      const database = request.result;
      const transaction = database.transaction("messages", "readwrite");
      transaction.objectStore("messages").put("saved message", "fixture");
      await new Promise((done, reject) => {
        transaction.oncomplete = done;
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();
    });

    failNextLoad = true;
    await application.evaluate(({ BrowserWindow }, url) => {
      void BrowserWindow.getAllWindows()[0].loadURL(url).catch(() => {});
    }, SITE_URL);
    await expect(page.getByRole("heading", { name: "暂时无法连接" })).toBeVisible();
    assert.match(await page.evaluate(async (baseUrl) => {
      try {
        await window.stellaDshHost.request({ baseUrl, method: "POST", path: "/api/session/list", body: "{}" });
        return "unexpected success";
      } catch (error) { return String(error); }
    }, baseUrl), /DSH_FORBIDDEN/u);
    await page.screenshot({ path: join(evidence, "offline-desktop.png"), fullPage: true });
    await page.getByRole("link", { name: "重新连接" }).click();
    await expect(page.getByRole("heading", { name: "Desktop fixture" })).toBeVisible();
    await application.close();
    application = undefined;

    page = await launch();
    assert.equal(await page.evaluate(() => localStorage.getItem("desktop-smoke")), "persistent");
    assert.equal(await page.evaluate(async () => {
      const database = await new Promise((done, reject) => {
        const request = indexedDB.open("desktop-smoke", 1);
        request.onsuccess = () => done(request.result);
        request.onerror = () => reject(request.error);
      });
      const value = await new Promise((done, reject) => {
        const request = database.transaction("messages").objectStore("messages").get("fixture");
        request.onsuccess = () => done(request.result);
        request.onerror = () => reject(request.error);
      });
      database.close();
      return value;
    }), "saved message");
    console.log(JSON.stringify({ result: "passed", packaged, checks: ["sandbox and isolation", "native DSH HTTP and cookie login", "native DSH WebSocket and navigation cleanup", "subframe isolation and offline IPC denial", "external links", "same-site popups", "blocked local protocols", "offline retry", "localStorage and IndexedDB survive restart"], evidence }));
  }
} finally {
  await application?.close();
  for (const client of dshSockets.clients) client.terminate();
  dshSockets.close();
  dshServer.closeAllConnections();
  if (dshServer.listening) await new Promise((done) => dshServer.close(done));
}
