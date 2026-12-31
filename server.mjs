import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 4173);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };
const maxBodyBytes = 1024 * 1024;

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBodyBytes) { const error = new Error('请求体过大'); error.status = 413; throw error; }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const error = new Error('请求体不是有效 JSON'); error.status = 400; throw error; }
}

function getChatUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (!/^https?:$/.test(url.protocol)) return '';
  if (!/\/chat\/completions\/?$/i.test(url.pathname)) url.pathname = `${url.pathname.replace(/\/$/, '')}/chat/completions`;
  return url.toString();
}

async function proxyChat(req, res) {
  let body;
  try { body = await readJsonBody(req); }
  catch (error) { sendJson(res, error.status || 400, { error: { message: error.message || '请求无效' } }); return; }
  const target = getChatUrl(body.endpoint || body.baseUrl);
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!target) { sendJson(res, 400, { error: { message: '请填写有效的 API 地址' } }); return; }
  if (!apiKey) { sendJson(res, 400, { error: { message: '请填写 API 密钥' } }); return; }
  if (!Array.isArray(body.messages)) { sendJson(res, 400, { error: { message: 'messages 必须是数组' } }); return; }
  const requestBody = { model: String(body.model || 'deepseek-chat'), messages: body.messages, stream: false };
  if (body.temperature !== undefined) requestBody.temperature = body.temperature;
  if (body.max_tokens !== undefined) requestBody.max_tokens = body.max_tokens;
  let upstream;
  try {
    upstream = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(requestBody) });
  } catch { sendJson(res, 502, { error: { message: '无法连接到模型服务，请检查 API 地址和网络' } }); return; }
  const text = await upstream.text();
  let payload;
  try { payload = text ? JSON.parse(text) : {}; }
  catch { payload = { error: { message: '模型服务返回了无法解析的响应', status: upstream.status } }; }
  if (!upstream.ok) {
    const upstreamMessage = payload?.error?.message || payload?.message;
    sendJson(res, upstream.status, { error: { message: upstreamMessage || `模型服务请求失败（${upstream.status}）`, status: upstream.status } });
    return;
  }
  sendJson(res, 200, payload);
}

createServer(async (req, res) => {
  const pathname = (req.url || '/').split('?')[0];
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
    res.end();
    return;
  }
  if (req.method === 'POST' && pathname === '/api/chat') { await proxyChat(req, res); return; }
  const requestPath = decodeURIComponent(pathname);
  const safePath = normalize(requestPath === '/' ? '/index.html' : requestPath);
  const filePath = join(root, safePath);
  if (!filePath.startsWith(root)) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('Not a file');
    res.writeHead(200, { 'Content-Type': types[extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(await readFile(filePath));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}).listen(port, () => console.log(`星语庭 MVP running at http://localhost:${port}`));
