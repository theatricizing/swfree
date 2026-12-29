import { installShims } from "./client/shims.js";
import { makeBridge } from "./client/bridge.js";
import { makeFetch, makeXHR, makeWebSocket, makeEventSource } from "./client/net.js";
import { installDom } from "./client/dom.js";
import { makeWorker, makeImportScripts } from "./client/worker.js";
import { installNativeHide } from "./client/nativehide.js";
import { rewriteJs, findModuleSources } from "./rewrite/js.js";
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

  const SWF_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  function forgeHeaders(opts) {
    const h = (opts && opts.headers) ? opts.headers.slice() : [];
    const has = (n) => h.some((p) => String(p[0]).toLowerCase() === n);
    const dest = (opts && opts.dest) || "document";
    if (!has("user-agent")) h.push(["user-agent", SWF_UA]);
    if (!has("accept-language")) h.push(["accept-language", "en-US,en;q=0.9"]);
    if (!has("accept")) {
      h.push(["accept",
        dest === "style" ? "text/css,*/*;q=0.1" :
        dest === "script" ? "*/*" :
        dest === "image" ? "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8" :
        dest === "font" ? "application/font-woff2,font/woff2,*/*;q=0.8" :
        dest === "fetch" ? "*/*" :
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7"]);
    }
    if (!has("sec-ch-ua")) {
      h.push(["sec-ch-ua", '"Google Chrome";v="131", "Chromium";v="131", "Not(A:Brand";v="24"'], ["sec-ch-ua-mobile", "?0"], ["sec-ch-ua-platform", '"Windows"']);
    }
    if (dest === "document" && !has("sec-fetch-mode")) {
      h.push(["sec-fetch-dest", "document"], ["sec-fetch-mode", "navigate"], ["sec-fetch-site", "none"], ["sec-fetch-user", "?1"], ["upgrade-insecure-requests", "1"]);
    }
    return h;
  }
  const rawRequest = bridge.request.bind(bridge);
  bridge.request = (url, opts = {}) => rawRequest(url, Object.assign({}, opts, { headers: forgeHeaders(opts) }));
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

  const moduleBlobs = new Map();
  const importMap = { imports: {}, scopes: {} };
  core.setImportMap = (m) => {
    if (!m) return;
    if (m.imports) Object.assign(importMap.imports, m.imports);
    if (m.scopes) Object.assign(importMap.scopes, m.scopes);
  };
  function resolveSpecifier(spec, base) {
    if (/^(blob:|data:)/i.test(spec)) return spec;
    const bare = !/^(\.?\.?\/|[a-z][a-z0-9+.-]*:)/i.test(spec);
    if (bare) {
      if (importMap.imports[spec]) return core.resolve(importMap.imports[spec]);
      for (const k in importMap.imports) {
        if (k.endsWith("/") && spec.startsWith(k)) return core.resolve(importMap.imports[k] + spec.slice(k.length));
      }
      return null;
    }
    try { return new URL(spec, base || currentUrlVal).href; } catch { return null; }
  }
  async function rewriteModuleImports(code, base, chain) {
    chain = chain || new Set();
    let edits;
    try { edits = findModuleSources(code); } catch { edits = []; }
    if (!edits.length) return code;
    const resolved = await Promise.all(edits.map(async (e) => {
      const target = resolveSpecifier(e.value, base);
      if (!target) return null;
      if (/^(blob:|data:)/i.test(target)) return { start: e.start, end: e.end, url: target };
      if (!/^https?:/i.test(target)) return null;
      if (chain.has(target)) return null;
      try { return { start: e.start, end: e.end, url: await loadModuleBlob(target, chain) }; } catch { return null; }
    }));
    const live = resolved.filter(Boolean).sort((a, b) => b.start - a.start);
    for (const r of live) code = code.slice(0, r.start) + JSON.stringify(r.url) + code.slice(r.end);
    return code;
  }
  function loadModuleBlob(abs, chain) {
    if (moduleBlobs.has(abs)) return moduleBlobs.get(abs);
    const promise = (async () => {
      const res = await bridge.request(abs, { dest: "script" });
      let src = core.rewrite(new TextDecoder().decode(new Uint8Array(res.body || new ArrayBuffer(0))));
      const next = new Set(chain); next.add(abs);
      src = await rewriteModuleImports(src, abs, next);
      return win.URL.createObjectURL(new win.Blob([src], { type: "text/javascript" }));
    })();
    moduleBlobs.set(abs, promise);
    return promise;
  }
  core.moduleBlobFor = loadModuleBlob;
  core.rewriteModuleImports = rewriteModuleImports;
  core.importModule = async (spec) => {
    const abs = resolveSpecifier(spec, currentUrlVal) || core.resolve(spec);
    const url = await loadModuleBlob(abs);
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
    const { doc, scripts, importmap } = rewriteHtmlDoc(html, core);
    core.setImportMap(importmap);
    if (core.dom) core.dom.resetFouc();
    const newRoot = win.document.importNode(doc.documentElement, true);
    win.document.replaceChild(newRoot, win.document.documentElement);
    core.processTree(win.document.documentElement);
    if (core.dom) { core.dom.holdScripts(); core.dom.revealWhenStyled(); }
    for (const s of scripts) await runScript(s);
    notify();
    win.document.dispatchEvent(new win.Event("DOMContentLoaded", { bubbles: true }));
    win.dispatchEvent(new win.Event("load"));
    if (core.dom) core.dom.releaseScripts();
  }

  function execModule(url) {
    return new Promise((resolve) => {
      const el = win.document.createElement("script");
      el.type = "module";
      el.addEventListener("load", resolve, { once: true });
      el.addEventListener("error", resolve, { once: true });
      el.src = url;
      (win.document.head || win.document.documentElement).appendChild(el);
    });
  }

  function execScript(s, rewritten) {
    const el = win.document.createElement("script");
    el.textContent = rewritten;
    if (s.external && s.src) { try { win.Object.defineProperty(el, "src", { get() { return s.src; }, configurable: true }); } catch {} }
    (win.document.head || win.document.documentElement).appendChild(el);
    try { el.parentNode && el.parentNode.removeChild(el); } catch {}
    return Promise.resolve();
  }

  async function runScript(s) {
    try {
      if (s.module) {
        let url;
        if (s.external && s.src) url = await core.moduleBlobFor(core.resolve(s.src));
        else {
          let src = await core.rewriteModuleImports(core.rewrite(s.text || ""), currentUrlVal);
          url = win.URL.createObjectURL(new win.Blob([src], { type: "text/javascript" }));
        }
        await execModule(url);
        return;
      }
      let src = s.text;
      if (s.external && s.src) {
        const res = await bridge.request(s.src, { dest: "script" });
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
