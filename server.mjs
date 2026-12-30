import { createServer } from "http";
import { readFile } from "fs/promises";
import { extname, join, normalize } from "path";
import { fileURLToPath } from "url";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const HOST = process.argv[3] || process.env.HOST || "0.0.0.0";

wisp.options.port_whitelist = [80, 443];

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".ico": "image/x-icon", ".map": "application/json",
};

const HOP = new Set(["host", "connection", "content-length", "accept-encoding", "transfer-encoding"]);

function cors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type,x-swf-method,x-swf-headers");
  res.setHeader("access-control-expose-headers", "x-swf-status,x-swf-status-text,x-swf-headers");
}

async function relay(req, res, target) {
  const method = req.headers["x-swf-method"] || "GET";
  let reqHeaders = {};
  try { reqHeaders = Object.fromEntries((JSON.parse(req.headers["x-swf-headers"] || "[]"))); } catch {}
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;

  const headers = {};
  for (const [k, v] of Object.entries(reqHeaders)) if (!HOP.has(k.toLowerCase())) headers[k] = v;
  if (!headers["user-agent"]) headers["user-agent"] = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  try {
    const upstream = await fetch(target, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body, redirect: "manual" });
    const buf = Buffer.from(await upstream.arrayBuffer());
    const outHeaders = [];
    upstream.headers.forEach((v, k) => outHeaders.push([k, v]));
    cors(res);
    res.setHeader("x-swf-status", String(upstream.status));
    res.setHeader("x-swf-status-text", upstream.statusText || "");
    res.setHeader("x-swf-headers", JSON.stringify(outHeaders));
    res.setHeader("content-type", "application/octet-stream");
    res.writeHead(200);
    res.end(buf);
  } catch (e) {
    cors(res);
    res.setHeader("x-swf-status", "502");
    res.setHeader("x-swf-status-text", "Bad Gateway");
    res.setHeader("x-swf-headers", "[]");
    res.writeHead(200);
    res.end(String(e && e.message || e));
  }
}

async function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400); res.end("bad path"); return; }
  if (/(^|[\\/])\./.test(rel)) { res.writeHead(404); res.end("not found"); return; }
  if (rel === "/") rel = "/example/index.html";
  const full = normalize(join(ROOT, rel));
  if (!full.startsWith(ROOT)) { res.writeHead(403); res.end("forbidden"); return; }
  try {
    const data = await readFile(full);
    cors(res);
    res.setHeader("content-type", MIME[extname(full)] || "application/octet-stream");
    res.writeHead(200);
    res.end(data);
  } catch {
    res.writeHead(404); res.end("not found");
  }
}

async function handle(req, res) {
  const u = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  if (req.method === "OPTIONS") { cors(res); res.writeHead(204); res.end(); return; }
  if (u.pathname === "/__fetch") {
    const target = u.searchParams.get("url");
    if (!target) { res.writeHead(400); res.end("missing url"); return; }
    return relay(req, res, target);
  }
  return serveStatic(req, res, u.pathname);
}

const httpServer = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  });
});

httpServer.on("upgrade", (req, socket, head) => {
  const path = (req.url || "").split("?")[0].replace(/\/+$/, "");
  if (path === "/wisp") { wisp.routeRequest(req, socket, head); return; }
  socket.destroy();
});

httpServer.listen(PORT, HOST, () => {
  console.log("swfree demo server on http://" + HOST + ":" + PORT + "  (open /)");
  console.log("wisp endpoint   ws://" + HOST + ":" + PORT + "/wisp  (epoxy-transport)");
});
