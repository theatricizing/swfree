import { isProxyTransport } from "./transports.js";

export function normalizeHeaders(raw) {
  const out = [];
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (const pair of raw) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const k = String(pair[0]);
      const v = pair[1];
      if (Array.isArray(v)) { for (const item of v) out.push([k, String(item)]); }
      else if (v !== undefined && v !== null) out.push([k, String(v)]);
    }
    return out;
  }
  if (typeof raw.forEach === "function") {
    raw.forEach((v, k) => out.push([String(k), String(v)]));
    return out;
  }
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (Array.isArray(v)) { for (const item of v) out.push([String(k), String(item)]); }
      else if (v !== undefined && v !== null) out.push([String(k), String(v)]);
    }
  }
  return out;
}

export async function transportRequest(transport, { url, method = "GET", headers = [], body = null, signal } = {}) {
  if (!isProxyTransport(transport)) throw new Error("swfree: invalid transport");
  if (!transport.ready && typeof transport.init === "function") await transport.init();
  const upper = String(method || "GET").toUpperCase();
  let sendBody = (upper === "GET" || upper === "HEAD") ? null : body;
  if (sendBody instanceof ArrayBuffer) sendBody = new Uint8Array(sendBody);
  const remote = new URL(url);
  if (remote.protocol !== "http:" && remote.protocol !== "https:") {
    return { status: 0, statusText: "", headers: [], body: new ArrayBuffer(0), url: String(url), redirected: false };
  }
  const res = await transport.request(remote, upper, sendBody, headers, signal);
  const buf = await bodyToArrayBuffer(res.body);
  const normHeaders = normalizeHeaders(res.rawHeaders && res.rawHeaders.length ? res.rawHeaders : res.headers);
  return { status: res.status, statusText: res.statusText || "", headers: normHeaders, body: buf };
}

export async function bodyToArrayBuffer(body) {
  if (body == null) return new ArrayBuffer(0);
  if (body instanceof ArrayBuffer) return body;
  if (ArrayBuffer.isView(body)) return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
  if (typeof body === "string") return new TextEncoder().encode(body).buffer;
  if (typeof Blob !== "undefined" && body instanceof Blob) return await body.arrayBuffer();
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const chunks = [];
    let len = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      len += value.length;
    }
    const out = new Uint8Array(len);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out.buffer;
  }
  return new ArrayBuffer(0);
}
