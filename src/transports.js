export function fetchTransport(opts = {}) {
  const mode = opts.mode || "cors";
  const credentials = opts.credentials || "omit";
  return {
    ready: true,
    async init() {
      this.ready = true;
    },
    async request(remote, method, body, headers, signal) {
      const h = new Headers();
      for (const [k, v] of headers || []) {
        const lk = String(k).toLowerCase();
        if (lk === "host" || lk === "content-length" || lk === "origin" || lk === "referer" || lk.startsWith("sec-fetch") || lk === "cookie") continue;
        try { h.append(k, v); } catch {}
      }
      const res = await fetch(remote.href, {
        method: method || "GET",
        body: body == null ? undefined : body,
        headers: h,
        signal,
        mode,
        credentials,
        redirect: "follow",
      });
      const buf = await res.arrayBuffer();
      const rh = [];
      res.headers.forEach((v, k) => rh.push([k, v]));
      return { body: buf, headers: rh, status: res.status, statusText: res.statusText };
    },
    connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror) {
      const ws = new WebSocket(url.href, protocols && protocols.length ? protocols : undefined);
      ws.binaryType = "arraybuffer";
      ws.addEventListener("open", () => onopen(ws.protocol || "", ws.extensions || ""));
      ws.addEventListener("message", (e) => onmessage(e.data));
      ws.addEventListener("close", (e) => onclose(e.code, e.reason));
      ws.addEventListener("error", () => onerror("websocket error"));
      return [(data) => ws.send(data), (code, reason) => ws.close(code, reason)];
    },
  };
}

export function isProxyTransport(t) {
  return !!t && typeof t.request === "function" && typeof t.connect === "function";
}

export function resolveTransport(t) {
  if (!t || t === "fetch") return fetchTransport();
  if (isProxyTransport(t)) return t;
  throw new Error("swfree: transport must be a ProxyTransport (init/ready/connect/request) or the string \"fetch\"");
}
