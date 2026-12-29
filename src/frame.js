import { resolveTransport } from "./transports.js";
import { transportRequest } from "./client.js";
import { RUNTIME_SRC } from "./_runtime_src.js";

let SEQ = 0;

function esc(v) {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function bootstrapHtml(boot) {
  return "<!doctype html><html><head><meta charset=utf-8><script>window.__swfBoot=" + esc(boot) +
    ";window.__swfRuntimeSrc=" + esc(RUNTIME_SRC) +
    ";(0,eval)(window.__swfRuntimeSrc);swfree.boot();</scr" + "ipt></head><body></body></html>";
}

export class Frame {
  constructor(target, opts = {}) {
    this.transport = resolveTransport(opts.transport);
    this.emulateServiceWorker = !!opts.emulateServiceWorker;
    this.secret = "swf_" + Math.random().toString(36).slice(2) + "_" + ++SEQ;
    this.listeners = Object.create(null);
    this.booted = false;
    this._ws = new Map();

    if (target && target.tagName === "IFRAME") this.iframe = target;
    else {
      this.iframe = document.createElement("iframe");
      this.iframe.style.cssText = "border:0;width:100%;height:100%";
      if (target && target.appendChild) target.appendChild(this.iframe);
    }
    this.iframe.setAttribute("allow", "autoplay; fullscreen; clipboard-read; clipboard-write; microphone; camera");

    this._onMessage = this._onMessage.bind(this);
    window.addEventListener("message", this._onMessage);
  }

  get frame() { return this.iframe; }

  on(type, cb) { (this.listeners[type] = this.listeners[type] || []).push(cb); return this; }
  off(type, cb) { if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter((f) => f !== cb); return this; }
  _emit(type, ...a) { (this.listeners[type] || []).forEach((cb) => { try { cb(...a); } catch {} }); }

  _cmd(cmd, extra) { const w = this.iframe.contentWindow; if (w) w.postMessage(Object.assign({ __swf: this.secret, kind: "cmd", cmd }, extra), "*"); }

  go(url) {
    const abs = /^[a-z]+:\/\//i.test(url) ? url : "https://" + url;
    if (!this.booted) { this.booted = true; this.iframe.src = URL.createObjectURL(new Blob([bootstrapHtml({ secret: this.secret, start: abs, isTop: true, emulateServiceWorker: this.emulateServiceWorker })], { type: "text/html" })); }
    else this._cmd("navigate", { url: abs });
    return this;
  }
  back() { this._cmd("back"); return this; }
  forward() { this._cmd("forward"); return this; }
  reload() { this._cmd("reload"); return this; }
  destroy() { window.removeEventListener("message", this._onMessage); for (const c of this._ws.values()) try { c.close(1001, ""); } catch {} this._ws.clear(); }

  _onMessage(e) {
    const d = e.data;
    if (!d || d.__swf !== this.secret) return;
    if (d.kind === "request") this._serveRequest(d, e.source);
    else if (d.kind === "ws-open") this._serveWs(d, e.source);
    else if (d.kind === "ws-send") { const c = this._ws.get(d.id); if (c) try { c.send(d.data); } catch {} }
    else if (d.kind === "ws-close") { const c = this._ws.get(d.id); if (c) { try { c.close(d.code, d.reason); } catch {} this._ws.delete(d.id); } }
    else if (d.kind === "navigated") { this._emit("navigate", d.url, d.title); }
  }

  async _serveRequest(d, source) {
    try {
      const res = await transportRequest(this.transport, { url: d.url, method: d.method, headers: d.headers, body: d.body });
      source.postMessage({ __swf: this.secret, kind: "response", id: d.id, status: res.status, statusText: res.statusText, headers: res.headers, body: res.body }, "*", res.body instanceof ArrayBuffer ? [res.body] : []);
    } catch (err) {
      source.postMessage({ __swf: this.secret, kind: "error", id: d.id, message: String(err && err.message || err) }, "*");
    }
  }

  _serveWs(d, source) {
    const post = (event, extra) => source.postMessage(Object.assign({ __swf: this.secret, kind: "ws-event", id: d.id, event }, extra), "*", extra && extra.data instanceof ArrayBuffer ? [extra.data] : []);
    try {
      const [send, close] = this.transport.connect(
        new URL(d.url), d.protocols || [], [],
        (protocol, extensions) => post("open", { protocol, extensions }),
        (data) => post("message", { data }),
        (code, reason) => { post("close", { code, reason }); this._ws.delete(d.id); },
        (error) => post("error", { error })
      );
      this._ws.set(d.id, { send, close });
    } catch (err) {
      post("error", { error: String(err) });
    }
  }
}

export function createFrame(target, opts) {
  return new Frame(target, opts);
}
