const DROP_RESPONSE_HEADERS = new Set([
  "content-encoding", "content-length", "transfer-encoding", "connection",
  "content-security-policy", "content-security-policy-report-only",
  "x-frame-options", "cross-origin-opener-policy", "cross-origin-embedder-policy",
  "cross-origin-resource-policy", "permissions-policy", "strict-transport-security",
  "set-cookie", "set-cookie2",
]);

function cleanResponseHeaders(raw) {
  const h = new Headers();
  for (const [k, v] of raw || []) {
    if (DROP_RESPONSE_HEADERS.has(String(k).toLowerCase())) continue;
    try { h.append(k, v); } catch {}
  }
  return h;
}

function withContentType(headers, type) {
  if (!type || headers.some(([k]) => String(k).toLowerCase() === "content-type")) return headers;
  return headers.concat([["content-type", type]]);
}

function abortable(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) { promise.catch(() => {}); onAbort(); return; }
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export function makeFetch(core) {
  const RealResponse = core.realWindow.Response;
  const RealRequest = core.realWindow.Request;
  return async function fetch(input, init) {
    init = init || {};
    const signal = init.signal || (input && input.signal);
    if (signal && signal.aborted) throw signal.reason;
    const url = core.resolve(typeof input === "string" ? input : (input && input.url) || String(input));
    const method = (init.method || (input && input.method) || "GET").toUpperCase();
    let headers = core.headerList(init.headers || (input && input.headers));
    let body = null;
    if (init.body != null) {
      const encoded = await core.encodeBody(init.body);
      body = encoded.buffer;
      headers = withContentType(headers, encoded.type);
    } else if (RealRequest && input instanceof RealRequest && method !== "GET" && method !== "HEAD") {
      body = await input.clone().arrayBuffer();
    }
    let res = null;
    if (core.swemu && core.swemu.active) {
      try { res = await core.swemu.handleFetch(url, { method }); } catch { res = null; }
    }
    if (!res) res = await abortable(core.bridge.request(url, { method, headers, body, dest: "fetch", redirect: init.redirect }), signal);
    const finalUrl = res.url || url;
    const resp = new RealResponse(res.status === 204 || res.status === 304 ? null : res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: cleanResponseHeaders(res.headers),
    });
    try { Object.defineProperty(resp, "url", { value: finalUrl }); } catch {}
    try { Object.defineProperty(resp, "redirected", { value: Boolean(res.redirected) }); } catch {}
    return resp;
  };
}

export function makeXHR(core) {
  const Base = core.realWindow.EventTarget;
  const UNSENT = 0, OPENED = 1, HEADERS_RECEIVED = 2, LOADING = 3, DONE = 4;

  class XMLHttpRequest extends Base {
    static UNSENT = UNSENT;
    static OPENED = OPENED;
    static HEADERS_RECEIVED = HEADERS_RECEIVED;
    static LOADING = LOADING;
    static DONE = DONE;
    constructor() {
      super();
      this.readyState = UNSENT;
      this.status = 0;
      this.statusText = "";
      this.response = "";
      this.responseText = "";
      this.responseType = "";
      this.responseURL = "";
      this.timeout = 0;
      this.withCredentials = false;
      this._method = "GET";
      this._url = "";
      this._headers = [];
      this._respHeaders = [];
      this.onreadystatechange = null;
      this.onload = null;
      this.onerror = null;
      this.onloadend = null;
    }
    _emit(type) {
      const h = this["on" + type];
      if (typeof h === "function") h.call(this, new core.realWindow.Event(type));
      this.dispatchEvent(new core.realWindow.Event(type));
    }
    _set(state) { this.readyState = state; this._emit("readystatechange"); }
    open(method, url) { this._method = String(method || "GET").toUpperCase(); this._url = core.resolve(String(url)); this._set(OPENED); }
    setRequestHeader(k, v) { this._headers.push([String(k), String(v)]); }
    getAllResponseHeaders() { return this._respHeaders.map(([k, v]) => k + ": " + v).join("\r\n") + "\r\n"; }
    getResponseHeader(name) { const n = String(name).toLowerCase(); const f = this._respHeaders.find(([k]) => k.toLowerCase() === n); return f ? f[1] : null; }
    abort() {}
    async send(body) {
      try {
        let buf = null;
        let headers = this._headers;
        if (body != null) {
          const encoded = await core.encodeBody(body);
          buf = encoded.buffer;
          headers = withContentType(headers, encoded.type);
        }
        let res = null;
        if (core.swemu && core.swemu.active) {
          try { res = await core.swemu.handleFetch(this._url, { method: this._method }); } catch { res = null; }
        }
        if (!res) res = await core.bridge.request(this._url, { method: this._method, headers, body: buf, dest: "fetch" });
        this.status = res.status;
        this.statusText = res.statusText;
        this.responseURL = res.url || this._url;
        this._respHeaders = (res.headers || []).filter(([k]) => !DROP_RESPONSE_HEADERS.has(String(k).toLowerCase()));
        this._set(HEADERS_RECEIVED);
        this._set(LOADING);
        const bytes = new Uint8Array(res.body || new ArrayBuffer(0));
        if (this.responseType === "arraybuffer") this.response = bytes.buffer;
        else if (this.responseType === "blob") this.response = new core.realWindow.Blob([bytes]);
        else if (this.responseType === "json") { const t = new TextDecoder().decode(bytes); try { this.response = JSON.parse(t); } catch { this.response = null; } }
        else { const t = new TextDecoder().decode(bytes); this.responseText = t; this.response = t; }
        this._set(DONE);
        this._emit("load");
        this._emit("loadend");
      } catch (err) {
        this.status = 0;
        this._set(DONE);
        this._emit("error");
        this._emit("loadend");
      }
    }
  }
  Object.assign(XMLHttpRequest.prototype, { UNSENT, OPENED, HEADERS_RECEIVED, LOADING, DONE });
  return XMLHttpRequest;
}

export function makeWebSocket(core) {
  const Base = core.realWindow.EventTarget;
  const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;
  class WebSocket extends Base {
    static CONNECTING = CONNECTING;
    static OPEN = OPEN;
    static CLOSING = CLOSING;
    static CLOSED = CLOSED;
    constructor(url, protocols) {
      super();
      this.url = core.resolve(String(url), true);
      this.readyState = 0;
      this.bufferedAmount = 0;
      this.protocol = "";
      this.extensions = "";
      this.binaryType = "blob";
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this._conn = core.bridge.wsOpen(this.url, protocols ? [].concat(protocols) : [], (ev) => this._on(ev));
    }
    _fire(type, props) {
      const e = new core.realWindow.Event(type);
      if (props) Object.assign(e, props);
      const h = this["on" + type];
      if (typeof h === "function") h.call(this, e);
      this.dispatchEvent(e);
    }
    _on(ev) {
      if (ev.event === "open") { this.readyState = 1; this.protocol = ev.protocol || ""; this.extensions = ev.extensions || ""; this._fire("open"); }
      else if (ev.event === "message") {
        let data = ev.data;
        if (data instanceof ArrayBuffer && this.binaryType === "blob") data = new core.realWindow.Blob([data]);
        this._fire("message", { data });
      }
      else if (ev.event === "close") { this.readyState = 3; this._fire("close", { code: ev.code, reason: ev.reason, wasClean: true }); }
      else if (ev.event === "error") { this._fire("error"); }
    }
    send(data) {
      if (typeof data === "string" || data instanceof ArrayBuffer) this._conn.send(data);
      else if (ArrayBuffer.isView(data)) this._conn.send(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      else if (data instanceof core.realWindow.Blob) data.arrayBuffer().then((buf) => this._conn.send(buf));
      else this._conn.send(String(data));
    }
    close(code, reason) {
      if (this.readyState >= CLOSING) return;
      this.readyState = CLOSING;
      this._conn.close(code, reason);
    }
  }
  Object.assign(WebSocket.prototype, { CONNECTING, OPEN, CLOSING, CLOSED });
  return WebSocket;
}

export function makeEventSource(core) {
  const Base = core.realWindow.EventTarget;
  return class EventSource extends Base {
    constructor(url) {
      super();
      this.url = core.resolve(String(url));
      this.readyState = 0;
      this.onopen = this.onmessage = this.onerror = null;
      this._start();
    }
    async _start() {
      try {
        const res = await core.bridge.request(this.url, { method: "GET", headers: [["accept", "text/event-stream"]] });
        this.readyState = 1;
        const text = new TextDecoder().decode(new Uint8Array(res.body || new ArrayBuffer(0)));
        if (typeof this.onopen === "function") this.onopen(new core.realWindow.Event("open"));
        for (const block of text.split(/\n\n/)) {
          const line = block.split(/\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
          if (!line) continue;
          const e = new core.realWindow.MessageEvent("message", { data: line });
          if (typeof this.onmessage === "function") this.onmessage(e);
          this.dispatchEvent(e);
        }
      } catch {
        if (typeof this.onerror === "function") this.onerror(new core.realWindow.Event("error"));
      }
    }
    close() { this.readyState = 2; }
  };
}

export function makeRequest(core) {
  const Real = core.realWindow.Request;
  if (!Real) return null;
  return class Request extends Real {
    constructor(input, init) {
      if (input instanceof Real) { super(input, init); return; }
      const ref = input && typeof input === "object" && "url" in input ? String(input.url) : String(input);
      super(core.resolve(ref), init);
    }
  };
}
