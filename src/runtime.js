import { installShims } from "./client/shims.js";
import { makeBridge } from "./client/bridge.js";
import { makeFetch, makeXHR, makeWebSocket, makeEventSource } from "./client/net.js";
import { installDom } from "./client/dom.js";
import { makeWorker, makeImportScripts } from "./client/worker.js";
import { installNativeHide } from "./client/nativehide.js";
import { rewriteJs } from "./rewrite/js.js";
import { rewriteCss } from "./rewrite/css.js";
import { rewriteHtmlDoc } from "./rewrite/html.js";

function ctype(headers) {
  for (const [k, v] of headers || []) if (String(k).toLowerCase() === "content-type") return v;
  return "";
}

export function boot() {
  const win = window;
  const cfg = win.__swfBoot || {};
  const secret = cfg.secret;
  const RUNTIME_SRC = win.__swfRuntimeSrc || "";
  let currentUrlVal = cfg.start || "about:blank";
  let lastUrlVal = "";
  const cookieJar = new Map();
  const historyStack = [];
  let historyIdx = -1;

  const core = { realWindow: win, sf: {} };
  const bridge = makeBridge(win, win.parent, secret);
  core.bridge = bridge;

  core.currentUrl = () => currentUrlVal;
  core.referrer = () => lastUrlVal;
  core.resolve = (ref) => { try { return new URL(ref, currentUrlVal).href; } catch { return String(ref); } };

  core.getCookie = () => {
    let host = "";
    try { host = new URL(currentUrlVal).host; } catch {}
    const jar = cookieJar.get(host);
    return jar ? [...jar.entries()].map(([k, v]) => k + "=" + v).join("; ") : "";
  };
  core.setCookie = (str) => {
    let host = "";
    try { host = new URL(currentUrlVal).host; } catch {}
    const first = String(str).split(";")[0];
    const eq = first.indexOf("=");
    if (eq < 0) return;
    const k = first.slice(0, eq).trim();
    const v = first.slice(eq + 1).trim();
    if (!cookieJar.has(host)) cookieJar.set(host, new Map());
    cookieJar.get(host).set(k, v);
  };

  core.rewrite = (code) => { try { return rewriteJs(code); } catch { return code; } };
  core.rewriteCss = (css) => rewriteCss(css, core);

  core.headerList = (h) => {
    const out = [];
    if (!h) return out;
    if (Array.isArray(h)) return h.map(([k, v]) => [String(k), String(v)]);
    if (typeof h.forEach === "function" && !(h instanceof win.Object && !h.append)) { h.forEach((v, k) => out.push([String(k), String(v)])); return out; }
    for (const k in h) out.push([String(k), String(h[k])]);
    return out;
  };

  core.bodyToBuffer = async (b) => {
    if (b == null) return null;
    if (b instanceof ArrayBuffer) return b;
    if (ArrayBuffer.isView(b)) return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    if (typeof b === "string") return new TextEncoder().encode(b).buffer;
    if (b instanceof win.URLSearchParams) return new TextEncoder().encode(b.toString()).buffer;
    if (typeof Blob !== "undefined" && b instanceof win.Blob) return await b.arrayBuffer();
    if (b instanceof win.FormData) { const p = new win.URLSearchParams(); for (const [k, v] of b.entries()) p.append(k, typeof v === "string" ? v : ""); return new TextEncoder().encode(p.toString()).buffer; }
    try { return new TextEncoder().encode(String(b)).buffer; } catch { return null; }
  };

  core.makeXHR = () => makeXHR(core);
  core.makeWebSocket = () => makeWebSocket(core);
  core.makeEventSource = () => makeEventSource(core);
  core.makeWorker = (shared) => makeWorker(core, shared);
  core.makeImportScripts = () => makeImportScripts(core);
  core.fetch = makeFetch(core);

  core.importModule = async (spec) => {
    const abs = core.resolve(spec);
    const res = await bridge.request(abs);
    const src = core.rewrite(new TextDecoder().decode(new Uint8Array(res.body || new ArrayBuffer(0))));
    const url = win.URL.createObjectURL(new win.Blob([src], { type: "text/javascript" }));
    return win.import ? win.import(url) : import(url);
  };

  core.openWindow = (u) => { if (u) core.navigate(core.resolve(String(u))); return core.sf.window; };

  core.makeHistory = () => {
    const real = win.history;
    const push = (state, title, url, replace) => {
      if (url != null) { const abs = core.resolve(String(url)); setUrl(abs, replace); notify(); }
      try { replace ? real.replaceState(state, title || "") : real.pushState(state, title || ""); } catch {}
    };
    return {
      get length() { return real.length; },
      get state() { return real.state; },
      get scrollRestoration() { return real.scrollRestoration; },
      set scrollRestoration(v) { try { real.scrollRestoration = v; } catch {} },
      pushState: (s, t, u) => push(s, t, u, false),
      replaceState: (s, t, u) => push(s, t, u, true),
      back: () => core.go(-1),
      forward: () => core.go(1),
      go: (n) => core.go(n || 0),
    };
  };

  function setUrl(u, replace) {
    lastUrlVal = currentUrlVal;
    currentUrlVal = u;
    if (replace && historyIdx >= 0) historyStack[historyIdx] = u;
    else { historyStack.splice(historyIdx + 1); historyStack.push(u); historyIdx = historyStack.length - 1; }
  }
  core.go = (n) => {
    const i = historyIdx + n;
    if (i < 0 || i >= historyStack.length) return;
    historyIdx = i;
    render(historyStack[i], {});
  };

  function notify() {
    try { win.parent.postMessage({ __swf: secret, kind: "navigated", url: currentUrlVal, title: win.document.title }, "*"); } catch {}
  }

  core.navigate = (url, opts = {}) => render(url, opts);

  async function render(url, opts) {
    const abs = opts.initial ? url : core.resolve(url);
    let headers = [];
    let body = null;
    if (opts.method === "POST") { if (opts.contentType) headers.push(["content-type", opts.contentType]); if (opts.body != null) body = (await core.bodyToBuffer(opts.body)); }
    let res;
    try { res = await bridge.request(abs, { method: opts.method || "GET", headers, body }); }
    catch (e) { win.document.body && (win.document.body.innerHTML = "<pre style='font:14px monospace;padding:16px'>swfree: " + String(e) + "</pre>"); return; }
    if (!opts.back) setUrl(abs, opts.replace);
    const bytes = new Uint8Array(res.body || new ArrayBuffer(0));
    const type = ctype(res.headers);
    if (type && !/text\/html|application\/xhtml/i.test(type)) {
      const b = win.URL.createObjectURL(new win.Blob([bytes], { type }));
      win.location.replace(b);
      return;
    }
    const html = new TextDecoder().decode(bytes);
    const { doc, scripts } = rewriteHtmlDoc(html, core);
    if (core.dom) core.dom.resetFouc();
    const newRoot = win.document.importNode(doc.documentElement, true);
    win.document.replaceChild(newRoot, win.document.documentElement);
    core.processTree(win.document.documentElement);
    if (core.dom) core.dom.revealWhenStyled();
    for (const s of scripts) await runScript(s);
    notify();
    win.document.dispatchEvent(new win.Event("DOMContentLoaded", { bubbles: true }));
    win.dispatchEvent(new win.Event("load"));
  }

  function execScript(s, rewritten) {
    const el = win.document.createElement("script");
    if (s.module) {
      el.type = "module";
      const url = win.URL.createObjectURL(new win.Blob([rewritten], { type: "text/javascript" }));
      return new Promise((resolve) => {
        el.addEventListener("load", resolve, { once: true });
        el.addEventListener("error", resolve, { once: true });
        el.src = url;
        (win.document.head || win.document.documentElement).appendChild(el);
      });
    }
    el.textContent = rewritten;
    if (s.external && s.src) { try { win.Object.defineProperty(el, "src", { get() { return s.src; }, configurable: true }); } catch {} }
    (win.document.head || win.document.documentElement).appendChild(el);
    try { el.parentNode && el.parentNode.removeChild(el); } catch {}
    return Promise.resolve();
  }

  async function runScript(s) {
    try {
      let src = s.text;
      if (s.external && s.src) {
        const res = await bridge.request(s.src);
        src = new TextDecoder().decode(new Uint8Array(res.body || new ArrayBuffer(0)));
      }
      const rewritten = core.rewrite(src);
      await execScript(s, rewritten);
    } catch (e) {}
  }

  function esc(v) {
    return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  }
  function bootstrapHtml(start, nested) {
    const b = { secret, start, isTop: false, nested: !!nested };
    return "<!doctype html><html><head><meta charset=utf-8><script>window.__swfBoot=" + esc(b) +
      ";window.__swfRuntimeSrc=" + esc(RUNTIME_SRC) + ";(0,eval)(window.__swfRuntimeSrc);swfree.boot();</scr" + "ipt></head><body></body></html>";
  }
  core.bootUrlFor = (abs) => win.URL.createObjectURL(new win.Blob([bootstrapHtml(abs, false)], { type: "text/html" }));
  core.injectChild = (iframe) => { try { iframe.srcdoc = bootstrapHtml("about:blank", true); } catch {} };

  const native = installNativeHide(core);
  core.native = native;

  installShims(core);

  try {
    win.Object.defineProperty(win, "$sf", { value: core.sf, enumerable: false, configurable: false, writable: false });
    win.Object.defineProperty(win, "fetch", { value: core.sf.fetch, configurable: true, writable: true });
    win.XMLHttpRequest = core.sf.XMLHttpRequest;
    win.WebSocket = core.sf.WebSocket;
    win.EventSource = core.sf.EventSource;
    win.Worker = core.sf.Worker;
    if (core.sf.SharedWorker) win.SharedWorker = core.sf.SharedWorker;
  } catch {}

  try {
    win.Object.defineProperty(win.document, "cookie", {
      configurable: true,
      get() { return core.getCookie(); },
      set(v) { core.setCookie(String(v)); },
    });
  } catch {}
  try {
    win.Object.defineProperty(win.document, "domain", {
      configurable: true,
      get() { try { return new win.URL(core.currentUrl()).hostname; } catch { return ""; } },
      set() {},
    });
  } catch {}
  try {
    win.Object.defineProperty(win.document, "referrer", { configurable: true, get() { return core.referrer(); } });
  } catch {}

  const dom = installDom(core);
  core.dom = dom;
  core.processTree = dom.processTree;

  try {
    if (win.ServiceWorkerContainer) {
      const stubReg = () => Promise.resolve({ installing: null, waiting: null, active: null, scope: core.currentUrl(), update() { return Promise.resolve(); }, unregister() { return Promise.resolve(true); }, addEventListener() {}, removeEventListener() {} });
      win.ServiceWorkerContainer.prototype.register = native.label(function register() { return stubReg(); }, "register");
      win.ServiceWorkerContainer.prototype.getRegistration = native.label(function getRegistration() { return Promise.resolve(undefined); }, "getRegistration");
      win.ServiceWorkerContainer.prototype.getRegistrations = native.label(function getRegistrations() { return Promise.resolve([]); }, "getRegistrations");
    }
  } catch {}

  function swfWrite() {
    const html = Array.prototype.join.call(arguments, "");
    if (!html) return;
    try {
      const parsed = rewriteHtmlDoc("<body>" + html + "</body>", core);
      const body = win.document.body || win.document.documentElement;
      const src = parsed.doc.body || parsed.doc.documentElement;
      while (src.firstChild) body.appendChild(win.document.importNode(src.firstChild, true));
      core.processTree(body);
      for (const s of parsed.scripts) runScript(s);
    } catch {}
  }
  try {
    win.document.write = native.label(swfWrite, "write");
    win.document.writeln = native.label(function writeln() { swfWrite(Array.prototype.join.call(arguments, "") + "\n"); }, "writeln");
  } catch {}

  win.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || d.__swf !== secret) return;
    if (d.kind === "cmd") {
      if (d.cmd === "navigate") core.navigate(d.url, {});
      else if (d.cmd === "back") core.go(-1);
      else if (d.cmd === "forward") core.go(1);
      else if (d.cmd === "go") core.go(d.n || 0);
      else if (d.cmd === "reload") render(currentUrlVal, { replace: true });
      return;
    }
    if (e.source === win.parent) return;
    if (d.kind === "request") {
      bridge.request(d.url, { method: d.method, headers: d.headers, body: d.body }).then(
        (res) => e.source.postMessage({ __swf: secret, kind: "response", id: d.id, status: res.status, statusText: res.statusText, headers: res.headers, body: res.body }, "*", res.body instanceof ArrayBuffer ? [res.body] : []),
        (err) => e.source.postMessage({ __swf: secret, kind: "error", id: d.id, message: String(err) }, "*")
      );
    }
  });

  render(currentUrlVal, { initial: true });
  core.sf.history = core.makeHistory();
  return core;
}
