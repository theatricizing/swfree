import { installShims } from "./client/shims.js";
import { makeBridge } from "./client/bridge.js";
import { makeFetch, makeXHR, makeWebSocket, makeEventSource, makeRequest } from "./client/net.js";
import { installDom } from "./client/dom.js";
import { makeWorker, makeImportScripts } from "./client/worker.js";
import { installSwEmu } from "./client/swemu.js";
import { installStorage } from "./client/storage.js";
import { installNativeHide } from "./client/nativehide.js";
import { rewriteJs, findModuleSources } from "./rewrite/js.js";
import { rewriteCss } from "./rewrite/css.js";
import { rewriteHtmlDoc } from "./rewrite/html.js";
import { decodeHtml } from "./charset.js";

function ctype(headers) {
  for (const [k, v] of headers || []) if (String(k).toLowerCase() === "content-type") return v;
  return "";
}

export function boot() {
  const win = window;
  const cfg = win.__swfBoot || {};
  const secret = cfg.secret;
  const RUNTIME_SRC = win.__swfRuntimeSrc || "";
  try { delete win.__swfBoot; } catch { win.__swfBoot = undefined; }
  try { delete win.__swfRuntimeSrc; } catch { win.__swfRuntimeSrc = undefined; }
  try { delete win.swfree; } catch { win.swfree = undefined; }
  let currentUrlVal = cfg.start || "about:blank";
  let lastUrlVal = "";
  const cookies = [];
  const historyStack = [];
  let historyIdx = -1;
  let docBase = null;
  let navSeq = 0;
  let committedNav = 0;

  const core = { realWindow: win, sf: {}, nested: !!cfg.nested };
  const realAEL = win.addEventListener.bind(win);
  const bridge = makeBridge(win, win.parent, secret);

  function defaultCookiePath(pathname) {
    if (!pathname || pathname[0] !== "/") return "/";
    const idx = pathname.lastIndexOf("/");
    return idx <= 0 ? "/" : pathname.slice(0, idx);
  }

  function domainMatches(reqHost, cookieDomain, hostOnly) {
    if (hostOnly) return reqHost === cookieDomain;
    return reqHost === cookieDomain || reqHost.endsWith("." + cookieDomain);
  }

  function pathMatches(reqPath, cookiePath) {
    const p = reqPath || "/";
    if (p === cookiePath) return true;
    if (cookiePath.endsWith("/")) return p.startsWith(cookiePath);
    return p.startsWith(cookiePath + "/");
  }

  function storeCookie(rawStr, sourceUrl, fromHttp) {
    let u;
    try { u = new URL(sourceUrl || currentUrlVal); } catch { return; }
    const reqHost = u.hostname.toLowerCase();
    if (!reqHost) return;
    const parts = String(rawStr || "").split(";");
    const first = parts.shift() || "";
    const eq = first.indexOf("=");
    if (eq <= 0) return;
    const name = first.slice(0, eq).trim();
    if (!name) return;
    const value = first.slice(eq + 1).trim();

    let domain = reqHost;
    let hostOnly = true;
    let path = defaultCookiePath(u.pathname);
    let expiresAt = Infinity;
    let secure = false;
    let httpOnly = false;

    for (const rawAttr of parts) {
      const attr = rawAttr.trim();
      if (!attr) continue;
      const aeq = attr.indexOf("=");
      const ak = (aeq < 0 ? attr : attr.slice(0, aeq)).trim().toLowerCase();
      const av = aeq < 0 ? "" : attr.slice(aeq + 1).trim();
      if (ak === "domain" && av) {
        const cleanDom = av.replace(/^\.+/, "").toLowerCase();
        if (!cleanDom || !domainMatches(reqHost, cleanDom, false)) return;
        domain = cleanDom;
        hostOnly = false;
      } else if (ak === "path" && av && av[0] === "/") {
        path = av;
      } else if (ak === "max-age" && av) {
        const sec = Number(av);
        if (Number.isFinite(sec)) expiresAt = sec <= 0 ? 0 : Date.now() + sec * 1000;
      } else if (ak === "expires" && av && expiresAt === Infinity) {
        const ts = Date.parse(av);
        if (!Number.isNaN(ts)) expiresAt = ts;
      } else if (ak === "secure") {
        secure = true;
      } else if (ak === "httponly" && fromHttp) {
        httpOnly = true;
      }
    }

    if (secure && u.protocol !== "https:" && u.protocol !== "wss:") return;

    const existingIdx = cookies.findIndex((c) => c.name === name && c.domain === domain && c.path === path);
    if (existingIdx >= 0 && !fromHttp && cookies[existingIdx].httpOnly) return;

    if (expiresAt <= Date.now()) {
      if (existingIdx >= 0) { cookies.splice(existingIdx, 1); schedulePersist(); }
      return;
    }

    const entry = { name, value, domain, hostOnly, path, expiresAt, secure, httpOnly, createdAt: existingIdx >= 0 ? cookies[existingIdx].createdAt : Date.now() };
    if (existingIdx >= 0) cookies[existingIdx] = entry;
    else {
      if (cookies.length >= 400) cookies.shift();
      cookies.push(entry);
    }
    try { schedulePersist(); } catch {}
  }

  function cookieHeaderFor(targetUrl, forJs) {
    let u;
    try { u = new URL(targetUrl || currentUrlVal); } catch { return ""; }
    const reqHost = u.hostname.toLowerCase();
    if (!reqHost) return "";
    const isSecure = u.protocol === "https:" || u.protocol === "wss:";
    const reqPath = u.pathname || "/";
    const now = Date.now();
    const matched = [];
    for (let i = cookies.length - 1; i >= 0; i--) {
      const c = cookies[i];
      if (c.expiresAt <= now) { cookies.splice(i, 1); continue; }
      if (forJs && c.httpOnly) continue;
      if (c.secure && !isSecure) continue;
      if (!domainMatches(reqHost, c.domain, c.hostOnly)) continue;
      if (!pathMatches(reqPath, c.path)) continue;
      matched.push(c);
    }
    matched.sort((a, b) => (b.path.length - a.path.length) || (a.createdAt - b.createdAt));
    return matched.map((c) => c.name + "=" + c.value).join("; ");
  }

  function ingestResponseCookies(headers, respUrl) {
    for (const [k, v] of headers || []) {
      if (String(k).toLowerCase() === "set-cookie" && v) storeCookie(v, respUrl, true);
    }
  }

  const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
  function headerVal(headers, name) {
    const low = name.toLowerCase();
    for (const [k, v] of headers || []) if (String(k).toLowerCase() === low) return v;
    return null;
  }

  const SWF_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  function forgeHeaders(targetUrl, opts) {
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
    if (!has("cookie")) {
      const ck = cookieHeaderFor(targetUrl, false);
      if (ck) h.push(["cookie", ck]);
    }
    return h;
  }
  const rawRequest = bridge.request.bind(bridge);
  bridge.request = async (url, opts = {}) => {
    let curUrl = String(url);
    let curMethod = String(opts.method || "GET").toUpperCase();
    let curBody = opts.body != null ? opts.body : null;
    let baseHeaders = (opts.headers || []).slice();
    const manual = opts.redirect === "manual";
    const maxHops = 10;

    for (let hop = 0; hop <= maxHops; hop++) {
      const sendBody = (curBody instanceof ArrayBuffer && hop < maxHops) ? curBody.slice(0) : curBody;
      const res = await rawRequest(curUrl, Object.assign({}, opts, {
        method: curMethod,
        body: sendBody,
        headers: forgeHeaders(curUrl, Object.assign({}, opts, { headers: baseHeaders })),
      }));
      ingestResponseCookies(res.headers, curUrl);

      if (!manual && REDIRECT_CODES.has(res.status) && hop < maxHops) {
        const loc = headerVal(res.headers, "location");
        if (loc) {
          let nextUrl;
          try { nextUrl = new URL(loc, curUrl).href; } catch { nextUrl = ""; }
          if (nextUrl && /^https?:/i.test(nextUrl)) {
            let prevOrigin = "", nextOrigin = "";
            try { prevOrigin = new URL(curUrl).origin; nextOrigin = new URL(nextUrl).origin; } catch {}
            const switchToGet = res.status === 303 || ((res.status === 301 || res.status === 302) && curMethod === "POST");
            if (switchToGet) {
              curMethod = "GET";
              curBody = null;
              baseHeaders = baseHeaders.filter(([k]) => !/^(content-type|content-length|transfer-encoding)$/i.test(String(k)));
            }
            if (prevOrigin !== nextOrigin) {
              baseHeaders = baseHeaders.filter(([k]) => !/^(authorization|cookie|host|origin)$/i.test(String(k)));
            } else {
              baseHeaders = baseHeaders.filter(([k]) => !/^(cookie|host)$/i.test(String(k)));
            }
            curUrl = nextUrl;
            continue;
          }
        }
      }

      res.url = curUrl;
      res.redirected = hop > 0;
      return res;
    }

    throw new Error("swfree: too many redirects");
  };
  core.bridge = bridge;

  core.currentUrl = () => currentUrlVal;
  core.baseUrl = () => docBase || currentUrlVal;
  core.setDocBase = (href) => {
    if (docBase) return;
    try { const u = new URL(href, currentUrlVal); if (/^https?:$/.test(u.protocol)) docBase = u.href; } catch {}
  };

  core.storage = installStorage(core);
  try {
    const now = Date.now();
    for (const c of core.storage.loadCookies()) {
      if (!c || !c.name) continue;
      if (c.expiresAt == null) c.expiresAt = Infinity;
      if (c.expiresAt > now) cookies.push(c);
    }
  } catch {}
  let persistT = null;
  function schedulePersist() {
    if (persistT) return;
    persistT = setTimeout(() => { persistT = null; try { core.storage.saveCookies(cookies); } catch {} }, 400);
  }

  core.referrer = () => lastUrlVal;
  core.resolve = (ref, asWs) => {
    try {
      const u = new URL(ref, core.baseUrl());
      if (asWs) {
        if (u.protocol === "http:") u.protocol = "ws:";
        else if (u.protocol === "https:") u.protocol = "wss:";
      }
      return u.href;
    } catch { return String(ref); }
  };

  core.getCookie = () => cookieHeaderFor(currentUrlVal, true);
  core.setCookie = (str) => storeCookie(str, currentUrlVal, false);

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

  const RealResponse = win.Response;
  core.encodeBody = async (b) => {
    const r = new RealResponse(b);
    return { type: r.headers.get("content-type"), buffer: await r.arrayBuffer() };
  };

  core.makeXHR = () => makeXHR(core);
  core.makeWebSocket = () => makeWebSocket(core);
  core.makeEventSource = () => makeEventSource(core);
  core.makeWorker = (shared) => makeWorker(core, shared);
  core.makeImportScripts = () => makeImportScripts(core);
  core.makeRequest = () => makeRequest(core);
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
    try { return new URL(spec, base || core.baseUrl()).href; } catch { return null; }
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
    const abs = resolveSpecifier(spec) || core.resolve(spec);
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
    render(historyStack[i], { back: true });
  };

  function notify() {
    try { win.parent.postMessage({ __swf: secret, kind: "navigated", url: currentUrlVal, title: win.document.title }, "*"); } catch {}
  }

  core.navigate = (url, opts = {}) => render(url, opts);

  function htmlEsc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
  function errorPage(url, opts) {
    opts = opts || {};
    const status = opts.status || 0;
    const raw = String(opts.message || "").trim();
    let glyph = "⚠\uFE0F", heading, detail;
    if (status === 404) { glyph = "🔍"; heading = "Page not found"; detail = "The server couldn't find this page (404)."; }
    else if (status === 401 || status === 403) { glyph = "⛔"; heading = "Access blocked"; detail = "The site refused this request (" + status + "). It may be blocking the transport's exit IP — a cleaner exit could get through."; }
    else if (status === 429) { glyph = "⏳"; heading = "Rate limited"; detail = "The site is rate-limiting requests (429). Give it a moment and retry."; }
    else if (status >= 500 && status < 600) { glyph = "🛠\uFE0F"; heading = "Server error"; detail = "The site returned an error (" + status + (opts.statusText ? " " + opts.statusText : "") + ")."; }
    else if (status >= 400) { glyph = "⛔"; heading = "Request failed"; detail = "The site returned " + status + (opts.statusText ? " " + opts.statusText : "") + "."; }
    else { glyph = "🌐"; heading = "Couldn't reach this page"; detail = /fetch failed|connect|hyper|refused|closed|reset|timed out|timeout|network|wisp|socket/i.test(raw) ? "The site couldn't be reached through the proxy — it may be down, blocking the exit, or the connection dropped." : "Something went wrong loading this page."; }
    const htmlDoc =
      '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + htmlEsc(heading) + '</title><style>' +
      ':root{color-scheme:light dark}*{box-sizing:border-box}html,body{height:100%;margin:0}' +
      'body{display:flex;align-items:center;justify-content:center;min-height:100%;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f1115;color:#e8eaed;padding:24px}' +
      '@media(prefers-color-scheme:light){body{background:#f6f7f9;color:#1a1c20}}' +
      '.card{max-width:520px;width:100%;text-align:center}.glyph{font-size:52px;line-height:1;margin-bottom:14px}' +
      'h1{font-size:22px;margin:0 0 8px;font-weight:650}p{margin:0 0 18px;color:#9aa0aa}@media(prefers-color-scheme:light){p{color:#5a6069}}' +
      '.url{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:rgba(127,127,127,.15);padding:6px 10px;border-radius:7px;margin-bottom:20px;vertical-align:bottom}' +
      '.btns{display:flex;gap:10px;justify-content:center}button{font:14px inherit;border:0;border-radius:8px;padding:9px 18px;cursor:pointer;background:#2a6ff0;color:#fff}' +
      'button.sec{background:rgba(127,127,127,.2);color:inherit}button:hover{filter:brightness(1.08)}' +
      '.brand{margin-top:26px;font-size:11px;letter-spacing:1px;color:#6b7280;text-transform:uppercase}.detail{font:11px ui-monospace,monospace;color:#6b7280;margin-top:14px;word-break:break-word}' +
      '</style></head><body><div class="card"><div class="glyph">' + glyph + '</div><h1>' + htmlEsc(heading) + '</h1><p>' + htmlEsc(detail) + '</p>' +
      '<div class="url">' + htmlEsc(url) + '</div><div class="btns"><button id="swf-retry">Retry</button><button class="sec" id="swf-back">Go back</button></div>' +
      (raw && !status ? '<div class="detail">' + htmlEsc(raw.slice(0, 200)) + '</div>' : '') +
      '<div class="brand">swfree</div></div></body>';
    docBase = null;
    try {
      if (core.dom) core.dom.resetFouc();
      win.document.documentElement.innerHTML = htmlDoc;
      const r = win.document.getElementById("swf-retry");
      if (r) r.addEventListener("click", () => core.navigate(url, { replace: true }));
      const b = win.document.getElementById("swf-back");
      if (b) b.addEventListener("click", () => core.go(-1));
    } catch {}
  }

  async function render(url, opts) {
    const nav = ++navSeq;
    const abs = opts.initial ? url : core.resolve(url);
    if (!abs || abs === "about:blank" || /^about:/i.test(abs)) {
      committedNav = nav;
      docBase = null;
      const blankUrl = abs || "about:blank";
      if (!opts.back) setUrl(blankUrl, opts.replace);
      else { currentUrlVal = blankUrl; if (historyIdx >= 0) historyStack[historyIdx] = blankUrl; }
      try {
        const parsed = rewriteHtmlDoc("<!DOCTYPE html><html><head></head><body></body></html>", core);
        core.setImportMap(parsed.importmap);
        if (core.dom) core.dom.resetFouc();
        const root = win.document.importNode(parsed.doc.documentElement, true);
        win.document.replaceChild(root, win.document.documentElement);
        core.processTree(win.document.documentElement);
        if (core.dom) core.dom.revealWhenStyled();
        win.document.dispatchEvent(new win.Event("DOMContentLoaded", { bubbles: true }));
        win.dispatchEvent(new win.Event("load"));
      } catch {}
      notify();
      return;
    }
    let headers = [];
    let body = null;
    if (opts.method === "POST") {
      const encoded = opts.body != null ? await core.encodeBody(opts.body) : {};
      if (encoded.type) headers.push(["content-type", encoded.type]);
      body = encoded.buffer || null;
    }
    let res;
    try { res = await bridge.request(abs, { method: opts.method || "GET", headers, body }); }
    catch (e) {
      if (nav !== navSeq) return;
      committedNav = nav;
      if (!opts.back) setUrl(abs, opts.replace);
      errorPage(abs, { message: String(e && e.message || e) });
      notify();
      return;
    }
    if (nav !== navSeq) return;
    committedNav = nav;
    docBase = null;
    const finalUrl = (res && res.url) || abs;
    if (!opts.back) setUrl(finalUrl, opts.replace);
    else { currentUrlVal = finalUrl; if (historyIdx >= 0) historyStack[historyIdx] = finalUrl; }
    const bytes = new Uint8Array(res.body || new ArrayBuffer(0));
    const type = ctype(res.headers);
    if (res.status >= 400 && bytes.length < 512 && !(type && /text\/html|application\/xhtml/i.test(type) && bytes.length > 0)) {
      errorPage(finalUrl, { status: res.status, statusText: res.statusText });
      notify();
      return;
    }
    if (type && !/text\/html|application\/xhtml/i.test(type)) {
      const b = win.URL.createObjectURL(new win.Blob([bytes], { type }));
      win.location.replace(b);
      return;
    }
    const html = decodeHtml(bytes, type);
    const { doc, scripts, importmap } = rewriteHtmlDoc(html, core);
    core.setImportMap(importmap);
    if (core.dom) core.dom.resetFouc();
    const newRoot = win.document.importNode(doc.documentElement, true);
    win.document.replaceChild(newRoot, win.document.documentElement);
    core.processTree(win.document.documentElement);
    if (core.dom) { core.dom.holdScripts(); core.dom.revealWhenStyled(); }
    for (const s of scripts) {
      if (s.module || !s.external || !s.src) continue;
      s.fetched = bridge.request(s.src, { dest: "script" });
      s.fetched.catch(() => {});
    }
    for (const s of scripts) {
      await runScript(s);
      if (committedNav !== nav) return;
    }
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
    if (s.external && s.src) {
      const abs = core.resolve(s.src);
      el.textContent = rewritten + "\n//# sourceURL=" + abs;
      try { win.Object.defineProperty(el, "src", { get() { return abs; }, configurable: true }); } catch {}
      try { const realGA = el.getAttribute; el.getAttribute = function (n) { return String(n).toLowerCase() === "src" ? abs : realGA.call(this, n); }; } catch {}
    } else {
      el.textContent = rewritten;
    }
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
          let src = await core.rewriteModuleImports(core.rewrite(s.text || ""), core.baseUrl());
          url = win.URL.createObjectURL(new win.Blob([src], { type: "text/javascript" }));
        }
        await execModule(url);
        return;
      }
      let src = s.text;
      if (s.external && s.src) {
        const res = await (s.fetched || bridge.request(s.src, { dest: "script" }));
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
    const b = { secret, start, isTop: false, nested: !!nested, emulateServiceWorker: !!cfg.emulateServiceWorker };
    return "<!doctype html><html><head><meta charset=utf-8><script>window.__swfBoot=" + esc(b) +
      ";window.__swfRuntimeSrc=" + esc(RUNTIME_SRC) + ";(0,eval)(window.__swfRuntimeSrc);swfree.boot();</scr" + "ipt></head><body></body></html>";
  }
  core.bootUrlFor = (abs, nested) => win.URL.createObjectURL(new win.Blob([bootstrapHtml(abs, !!nested)], { type: "text/html" }));
  core.injectChild = (iframe) => { try { iframe.srcdoc = bootstrapHtml("about:blank", true); } catch {} };

  const native = installNativeHide(core);
  core.native = native;

  installShims(core);

  try {
    win.Object.defineProperty(win, "$sf", { value: core.sf, enumerable: false, configurable: true, writable: false });
    win.Object.defineProperty(win, "fetch", { value: core.sf.fetch, configurable: true, writable: true });
    win.XMLHttpRequest = core.sf.XMLHttpRequest;
    win.WebSocket = core.sf.WebSocket;
    win.EventSource = core.sf.EventSource;
    win.Worker = core.sf.Worker;
    if (core.sf.SharedWorker) win.SharedWorker = core.sf.SharedWorker;
    if (core.sf.Request) win.Request = core.sf.Request;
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
  try {
    win.Object.defineProperty(win.document, "location", {
      configurable: true,
      get() { return core.sf.location; },
      set(v) { core.navigate(String(v)); },
    });
  } catch {}
  try { win.Object.defineProperty(win.document, "baseURI", { configurable: true, get() { return core.baseUrl(); } }); } catch {}
  for (const k of ["URL", "documentURI"]) {
    try { win.Object.defineProperty(win.document, k, { configurable: true, get() { return core.currentUrl(); } }); } catch {}
  }

  const dom = installDom(core);
  core.dom = dom;
  core.processTree = dom.processTree;

  try {
    if (win.ServiceWorkerContainer) {
      if (cfg.emulateServiceWorker) {
        const swemu = installSwEmu(core);
        core.swemu = swemu;
        win.ServiceWorkerContainer.prototype.register = native.label(function register(scriptURL) { return swemu.register(scriptURL); }, "register");
        win.ServiceWorkerContainer.prototype.getRegistration = native.label(function getRegistration() { return Promise.resolve(swemu.registration || undefined); }, "getRegistration");
        win.ServiceWorkerContainer.prototype.getRegistrations = native.label(function getRegistrations() { return Promise.resolve(swemu.registration ? [swemu.registration] : []); }, "getRegistrations");
        try { win.Object.defineProperty(win.navigator.serviceWorker, "controller", { configurable: true, get() { return swemu.controller || null; } }); } catch {}
        try { win.Object.defineProperty(win.navigator.serviceWorker, "ready", { configurable: true, get() { return swemu.ready; } }); } catch {}
      } else {
        const stubReg = () => Promise.resolve({ installing: null, waiting: null, active: null, scope: core.currentUrl(), update() { return Promise.resolve(); }, unregister() { return Promise.resolve(true); }, addEventListener() {}, removeEventListener() {} });
        win.ServiceWorkerContainer.prototype.register = native.label(function register() { return stubReg(); }, "register");
        win.ServiceWorkerContainer.prototype.getRegistration = native.label(function getRegistration() { return Promise.resolve(undefined); }, "getRegistration");
        win.ServiceWorkerContainer.prototype.getRegistrations = native.label(function getRegistrations() { return Promise.resolve([]); }, "getRegistrations");
      }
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

  realAEL("message", (e) => {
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
      bridge.request(d.url, { method: d.method, headers: d.headers, body: d.body, redirect: "manual" }).then(
        (res) => e.source.postMessage({ __swf: secret, kind: "response", id: d.id, status: res.status, statusText: res.statusText, headers: res.headers, body: res.body }, "*", res.body instanceof ArrayBuffer ? [res.body] : []),
        (err) => e.source.postMessage({ __swf: secret, kind: "error", id: d.id, message: String(err) }, "*")
      );
    }
  });

  render(currentUrlVal, { initial: true });
  core.sf.history = core.makeHistory();
  return core;
}
