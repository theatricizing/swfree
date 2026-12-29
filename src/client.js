import { isProxyTransport } from "./transports.js";

export async function transportRequest(transport, { url, method = "GET", headers = [], body = null, signal } = {}) {
  if (!isProxyTransport(transport)) throw new Error("swfree: invalid transport");
  if (!transport.ready && typeof transport.init === "function") await transport.init();
  const remote = new URL(url);
  const res = await transport.request(remote, method, body, headers, signal);
  const buf = await bodyToArrayBuffer(res.body);
  return { status: res.status, statusText: res.statusText, headers: res.headers || [], body: buf };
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
