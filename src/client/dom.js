import { forEachCssUrl, replaceCssUrls } from "../rewrite/css-urls.js";

function ctype(headers, fallback) {
  for (const [k, v] of headers || []) if (String(k).toLowerCase() === "content-type") return v;
  return fallback;
}

export function installDom(core) {
  const win = core.realWindow;
  const doc = win.document;

  let pending = 0, scriptsPending = 0, revealed = false, quietTimer = null, hardTimer = null;
  const QUIET = 300, HARD = 10000, SHEET_TIMEOUT = 8000;
  const raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : (fn) => win.setTimeout(fn, 16);
  const createdBlobs = [];
  const assetCache = new Map();
  function mark(el, key, val) {
    try { win.Object.defineProperty(el, key, { value: val, writable: true, configurable: true, enumerable: false }); }
    catch { el[key] = val; }
  }
  function makeBlobUrl(parts, type) {
    const u = win.URL.createObjectURL(new win.Blob(parts, { type }));
    createdBlobs.push(u);
    return u;
  }
  function revokeBlobs() {
    while (createdBlobs.length) {
      try { win.URL.revokeObjectURL(createdBlobs.pop()); } catch {}
    }
    assetCache.clear();
  }

  let fontQueue = [];
  function flushFonts() {
    const q = fontQueue; fontQueue = [];
    let i = 0; const CONC = 4;
    const next = () => { if (i >= q.length) return; const fn = q[i++]; Promise.resolve().then(fn).catch(() => {}).then(next); };
    for (let k = 0; k < CONC; k++) next();
  }
  function reveal() { try { const s = win.document.getElementById("swf-fouc"); if (s && s.parentNode) s.parentNode.removeChild(s); } catch {} }
  function clearQuiet() { if (quietTimer) { win.clearTimeout(quietTimer); quietTimer = null; } }
  function doReveal() {
    if (revealed) return;
    revealed = true;
    clearQuiet();
    if (hardTimer) { win.clearTimeout(hardTimer); hardTimer = null; }
    raf(() => raf(() => reveal()));
    win.setTimeout(flushFonts, 250);
  }
  function hasContent() {
    try {
      const b = win.document.body;
      if (!b) return false;
      let n = 0;
      for (const el of b.querySelectorAll("*")) {
        const t = el.tagName;
        if (t !== "SCRIPT" && t !== "STYLE" && t !== "LINK" && t !== "TEMPLATE" && t !== "NOSCRIPT") { if (++n >= 8) return true; }
      }
      return false;
    } catch { return false; }
  }
  function blocked() { return pending > 0 || (scriptsPending > 0 && !hasContent()); }
  function tick() {
    if (revealed) return;
    clearQuiet();
    if (blocked()) return;
    quietTimer = win.setTimeout(() => {
      quietTimer = null;
      if (revealed) return;
      if (blocked()) { tick(); return; }
      doReveal();
    }, QUIET);
  }
  function styleDone() { if (pending > 0) pending--; tick(); }
  function trackSheet(el) {
    if (revealed) return;
    pending++;
    let settled = false;
    const done = () => { if (settled) return; settled = true; styleDone(); };
    try { el.addEventListener("load", done, { once: true }); el.addEventListener("error", done, { once: true }); } catch {}
    win.setTimeout(done, SHEET_TIMEOUT);
    return done;
  }
  function holdScripts() { scriptsPending++; }
  function releaseScripts() { if (scriptsPending > 0) scriptsPending--; tick(); }
  function resetFouc() { pending = 0; scriptsPending = 0; revealed = false; fontQueue = []; clearQuiet(); if (hardTimer) { win.clearTimeout(hardTimer); hardTimer = null; } revokeBlobs(); }
  function revealWhenStyled() { if (hardTimer) win.clearTimeout(hardTimer); hardTimer = win.setTimeout(() => doReveal(), HARD); tick(); }

  const relTo = (u, base) => { try { return new win.URL(u, base || core.baseUrl()).href; } catch { return String(u); } };

  function deferFontFace(body, baseUrl) {
    try {
      const famM = body.match(/font-family\s*:\s*(['"]?)([^;'"}]+)\1/i);
      if (!famM) return false;
      const family = famM[2].trim();
      const urls = [...body.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)(?:\s*format\(\s*(['"]?)([^'")]+)\3\s*\))?/gi)];
      const net = urls.filter((u) => !/^(data:|blob:|about:)/i.test(u[2]));
      if (!net.length) return false;
      const pick = net.find((u) => /woff2/i.test((u[4] || "") + u[2])) || net[0];
      const abs = relTo(pick[2], baseUrl);
      const desc = {};
      const g = (re) => { const m = body.match(re); return m ? m[1].trim() : null; };
      const w = g(/font-weight\s*:\s*([^;}]+)/i); if (w) desc.weight = w;
      const st = g(/font-style\s*:\s*([^;}]+)/i); if (st) desc.style = st;
      const str = g(/font-stretch\s*:\s*([^;}]+)/i); if (str) desc.stretch = str;
      const ur = g(/unicode-range\s*:\s*([^;}]+)/i); if (ur) desc.unicodeRange = ur;
      const di = g(/font-display\s*:\s*([^;}]+)/i); if (di) desc.display = di;
      fontQueue.push(() => core.bridge.request(abs).then((res) => {
        const bytes = new Uint8Array(res.body || new ArrayBuffer(0));
        const type = ctype(res.headers, "font/woff2");
        const blob = makeBlobUrl([bytes], type);
        const ff = new win.FontFace(family.replace(/^['"]|['"]$/g, ""), "url(" + blob + ")", desc);
        return ff.load().then(() => { try { win.document.fonts.add(ff); } catch {} });
      }));
      return true;
    } catch { return false; }
  }

  async function blobifyCss(cssText, baseUrl, depth, fast) {
    if (!cssText || (depth || 0) > 4) return cssText;
    const skip = /^(data:|blob:|about:|#)/i;
    if (win.FontFace && win.document.fonts) {
      cssText = cssText.replace(/@font-face\s*\{([^}]*)\}/gi, (block, body) => (deferFontFace(body, baseUrl) ? "" : block));
    }
    const imports = new Set();
    const absSet = new Set();
    forEachCssUrl(cssText, (raw, kind) => {
      if (skip.test(raw)) return;
      const abs = relTo(raw, baseUrl);
      if (kind === "import") { imports.add(abs); absSet.add(abs); }
      else if (!fast) absSet.add(abs);
    });
    const map = {};
    await Promise.all([...absSet].map(async (abs) => {
      try {
        const res = await core.bridge.request(abs);
        let bytes = new Uint8Array(res.body || new ArrayBuffer(0));
        let type = ctype(res.headers, "application/octet-stream");
        if (imports.has(abs) || /text\/css/i.test(type)) {
          const inner = await blobifyCss(new TextDecoder().decode(bytes), abs, (depth || 0) + 1, fast);
          bytes = new TextEncoder().encode(inner);
          type = "text/css";
        }
        map[abs] = makeBlobUrl([bytes], type);
      } catch { map[abs] = null; }
    }));
    return replaceCssUrls(cssText, (raw, kind) => {
      if (skip.test(raw)) return null;
      if (kind === "url" && fast) return "data:,";
      const b = map[relTo(raw, baseUrl)];
      return b || (kind === "import" ? "data:text/css," : "data:,");
    });
  }

  function blobFor(abs, asCss, asJs, onSwap) {
    if (!asCss && !asJs && !onSwap && assetCache.has(abs)) return assetCache.get(abs);
    const p = (async () => {
      const res = await core.bridge.request(abs, { dest: asCss ? "style" : asJs ? "script" : "fetch" });
      let bytes = new Uint8Array(res.body || new ArrayBuffer(0));
      let type = ctype(res.headers, asJs ? "text/javascript" : asCss ? "text/css" : "application/octet-stream");
      if (asCss) {
        const text = new TextDecoder().decode(bytes);
        bytes = new TextEncoder().encode(await blobifyCss(text, abs, 0, true));
        type = "text/css";
        if (onSwap) fontQueue.push(() => blobifyCss(text, abs, 0, false).then((full) => { try { onSwap(makeBlobUrl([new TextEncoder().encode(full)], "text/css")); } catch {} }));
      }
      else if (asJs) { bytes = new TextEncoder().encode(core.rewrite(new TextDecoder().decode(bytes))); type = "text/javascript"; }
      return makeBlobUrl([bytes], type);
    })();
    if (!asCss && !asJs && !onSwap) {
      assetCache.set(abs, p);
      p.catch(() => { if (assetCache.get(abs) === p) assetCache.delete(abs); });
    }
    return p;
  }

  async function processOne(el) {
    if (!el || el.nodeType !== 1 || el.__swfDone) return;
    const tag = el.tagName.toLowerCase();

    if (tag === "iframe") { mark(el, "__swfDone", 1); hookFrameEl(el); el.removeAttribute("data-swf-src"); return; }

    if (tag === "a" || tag === "area") {
      const h = realGetAttribute.call(el, "href");
      if (h && !/^(javascript:|blob:|data:|mailto:|tel:|#)/i.test(h)) el.setAttribute("href", h);
      return;
    }

    if (tag === "style") {
      if (!el.__swfCss && el.textContent && /url\(|@import/i.test(el.textContent)) {
        mark(el, "__swfCss", 1);
        blobifyCss(el.textContent, core.baseUrl(), 0).then((c) => { el.textContent = c; }).catch(() => {});
      }
      return;
    }

    if (el.getAttribute) {
      const sa = el.getAttribute("style");
      if (sa && !el.__swfStyle && /url\(/i.test(sa)) {
        mark(el, "__swfStyle", 1);
        blobifyCss(sa, core.baseUrl(), 0).then((s) => el.setAttribute("style", s)).catch(() => {});
      }
    }

    const srcset = el.getAttribute && el.getAttribute("data-swf-srcset");
    if (srcset) { el.setAttribute("srcset", srcset); el.removeAttribute("data-swf-srcset"); }

    if (tag === "link") {
      const href = el.getAttribute("data-swf-href");
      const rel = (el.getAttribute("rel") || "").toLowerCase();
      if (href) {
        mark(el, "__swfDone", 1);
        el.removeAttribute("data-swf-href");
        if (rel.includes("stylesheet")) {
          const done = trackSheet(el);
          try { el.href = await blobFor(href, true, false, (u) => { try { el.href = u; } catch {} }); } catch { if (done) done(); }
        }
        else if (!rel.includes("preload") && !rel.includes("modulepreload") && !rel.includes("prefetch")) {
          try { el.href = await blobFor(href, false, false); } catch {}
        }
      }
      return;
    }

    if (tag === "form") return;

    for (const attr of ["src", "poster", "data", "background", "xlink-href"]) {
      const v = el.getAttribute && el.getAttribute("data-swf-" + attr);
      if (!v) continue;
      mark(el, "__swfDone", 1);
      el.removeAttribute("data-swf-" + attr);
      const realAttr = attr === "xlink-href" ? "xlink:href" : attr;
      if (attr === "src") mark(el, "__swfRealUrl", v);
      try {
        if (tag === "script") el.setAttribute(realAttr, await blobFor(v, false, true));
        else el.setAttribute(realAttr, await blobFor(v, false, false));
      } catch {}
      break;
    }
  }

  function processTree(root) {
    processOne(root);
    if (root.querySelectorAll) for (const el of root.querySelectorAll("*")) processOne(el);
  }

  function submitForm(form, submitter) {
    const pick = (name) => (submitter && submitter.getAttribute("form" + name)) || form.getAttribute(name) || "";
    const method = pick("method").toUpperCase();
    if (method === "DIALOG") return false;
    const action = (submitter && submitter.getAttribute("data-swf-formaction")) || pick("action") || form.getAttribute("data-swf-action");
    const target = action ? core.resolve(action) : core.currentUrl();
    if (!/^https?:/i.test(target)) return false;
    const data = submitter ? new win.FormData(form, submitter) : new win.FormData(form);
    if (method === "POST" && pick("enctype").toLowerCase() === "multipart/form-data") {
      core.navigate(target, { method: "POST", body: data });
      return true;
    }
    const params = new win.URLSearchParams();
    for (const [k, v] of data.entries()) params.append(k, typeof v === "string" ? v : v.name);
    if (method === "POST") core.navigate(target, { method: "POST", body: params });
    else {
      const u = new URL(target);
      u.search = params.toString();
      core.navigate(u.href);
    }
    return true;
  }
  function handleSubmit(ev) {
    if (ev.defaultPrevented || !ev.target || ev.target.tagName !== "FORM") return;
    if (submitForm(ev.target, ev.submitter)) ev.preventDefault();
  }
  win.addEventListener("submit", handleSubmit);
  try {
    const realSubmit = win.HTMLFormElement.prototype.submit;
    win.HTMLFormElement.prototype.submit = core.native.label(function submit() {
      if (!submitForm(this, null)) realSubmit.call(this);
    }, "submit");
  } catch {}

  function hookFrameEl(iframe) {
    try {
      if (iframe.__swfRealUrl || realGetAttribute.call(iframe, "src") || realGetAttribute.call(iframe, "srcdoc")) return;
      const abs = realGetAttribute.call(iframe, "data-swf-src");
      if (abs) { realSetAttribute.call(iframe, "src", core.bootUrlFor(abs, true)); return; }
      const sb = realGetAttribute.call(iframe, "sandbox");
      if (sb != null && !/\ballow-scripts\b/i.test(sb)) return;
      if (iframe.__swfTouched) return;
      try {
        const cw = cwOrigGet ? cwOrigGet.call(iframe) : iframe.contentWindow;
        if (cw && (cw.__swfRealmPatched || cw.__$swf)) return;
        const cd = cw && cw.document;
        if (cd && ((cd.body && cd.body.childNodes.length) || (cd.head && cd.head.childNodes.length))) {
          if (cw) patchSameOriginRealm(cw);
          return;
        }
      } catch {}
      core.injectChild(iframe);
    } catch {}
  }

  function defineUrlProp(proto, prop, { js, css } = {}) {
    if (!proto) return;
    const d = win.Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.set) return;
    win.Object.defineProperty(proto, prop, {
      configurable: true,
      enumerable: d.enumerable,
      get() { return this.__swfRealUrl != null ? this.__swfRealUrl : d.get.call(this); },
      set(value) {
        const v = value == null ? "" : String(value);
        if (!v || /^(data:|blob:|about:|javascript:|#)/i.test(v)) { mark(this, "__swfRealUrl", null); return d.set.call(this, value); }
        const abs = core.resolve(v);
        mark(this, "__swfRealUrl", abs);
        if (this.tagName && this.tagName.toLowerCase() === "iframe") { try { this.removeAttribute("srcdoc"); } catch {} d.set.call(this, core.bootUrlFor(abs, true)); return; }
        let done = null;
        const self = this;
        if (css && this.tagName && this.tagName.toLowerCase() === "link" && (this.getAttribute("rel") || "").toLowerCase().includes("stylesheet")) done = trackSheet(this);
        blobFor(abs, css, js, css ? (u) => { try { d.set.call(self, u); } catch {} } : null).then((b) => d.set.call(this, b)).catch(() => { if (done) done(); });
      },
    });
  }

  defineUrlProp(win.HTMLScriptElement && win.HTMLScriptElement.prototype, "src", { js: true });
  defineUrlProp(win.HTMLImageElement && win.HTMLImageElement.prototype, "src", {});
  defineUrlProp(win.HTMLMediaElement && win.HTMLMediaElement.prototype, "src", {});
  defineUrlProp(win.HTMLSourceElement && win.HTMLSourceElement.prototype, "src", {});
  defineUrlProp(win.HTMLLinkElement && win.HTMLLinkElement.prototype, "href", { css: true });
  defineUrlProp(win.HTMLIFrameElement && win.HTMLIFrameElement.prototype, "src", {});

  function patchSameOriginRealm(cw) {
    if (!cw || cw === win) return;
    try {
      if (cw.__swfRealmPatched || cw.__$swf) return;
      win.Object.defineProperty(cw, "__swfRealmPatched", { value: 1, enumerable: false, configurable: true });
      if (core.patchHistory) core.patchHistory(cw);
      if (core.sf && core.sf.fetch) cw.fetch = core.sf.fetch;
      if (core.sf && core.sf.Request) cw.Request = core.sf.Request;
      if (core.sf && core.sf.XMLHttpRequest) cw.XMLHttpRequest = core.sf.XMLHttpRequest;
    } catch {}
  }

  let cwOrigGet = null;
  if (win.HTMLIFrameElement && win.HTMLIFrameElement.prototype) {
    const cwDesc = win.Object.getOwnPropertyDescriptor(win.HTMLIFrameElement.prototype, "contentWindow");
    if (cwDesc && cwDesc.get) {
      cwOrigGet = cwDesc.get;
      win.Object.defineProperty(win.HTMLIFrameElement.prototype, "contentWindow", {
        configurable: true,
        enumerable: cwDesc.enumerable,
        get: core.native.label(function () {
          mark(this, "__swfTouched", 1);
          const cw = cwDesc.get.call(this);
          if (cw) patchSameOriginRealm(cw);
          return cw;
        }, "get contentWindow"),
      });
    }
    const cdDesc = win.Object.getOwnPropertyDescriptor(win.HTMLIFrameElement.prototype, "contentDocument");
    if (cdDesc && cdDesc.get) {
      win.Object.defineProperty(win.HTMLIFrameElement.prototype, "contentDocument", {
        configurable: true,
        enumerable: cdDesc.enumerable,
        get: core.native.label(function () {
          mark(this, "__swfTouched", 1);
          const cd = cdDesc.get.call(this);
          try { if (cd && cd.defaultView) patchSameOriginRealm(cd.defaultView); } catch {}
          return cd;
        }, "get contentDocument"),
      });
    }
  }

  function killAttr(proto, name) {
    if (!proto) return;
    try { win.Object.defineProperty(proto, name, { configurable: true, enumerable: true, get() { return ""; }, set() {} }); } catch {}
  }
  killAttr(win.HTMLScriptElement && win.HTMLScriptElement.prototype, "integrity");
  killAttr(win.HTMLLinkElement && win.HTMLLinkElement.prototype, "integrity");

  const realSetAttribute = win.Element.prototype.setAttribute;
  const realGetAttribute = win.Element.prototype.getAttribute;
  const SRC_TAGS = new Set(["script", "img", "iframe", "video", "audio", "source", "embed", "track", "input"]);
  const HREF_ASSET_TAGS = new Set(["link", "image", "use"]);

  win.Element.prototype.getAttribute = core.native.label(function getAttribute(name) {
    const n = String(name).toLowerCase();
    const tag = this.tagName && this.tagName.toLowerCase();
    if (n === "src" && SRC_TAGS.has(tag) && this.__swfRealUrl != null) return this.__swfRealUrl;
    if ((n === "href" || n === "xlink:href") && HREF_ASSET_TAGS.has(tag) && this.__swfRealUrl != null) return this.__swfRealUrl;
    if (n === "href" && (tag === "a" || tag === "area")) {
      const rawH = this.__swfRawHref != null ? this.__swfRawHref : realGetAttribute.call(this, "data-swf-raw-href");
      if (rawH != null) return rawH;
      const h = this.__swfHref != null ? this.__swfHref : realGetAttribute.call(this, "data-swf-href");
      if (h != null) return h;
    }
    return realGetAttribute.call(this, name);
  }, "getAttribute");

  win.Element.prototype.setAttribute = core.native.label(function setAttribute(name, value) {
    if (this.ownerDocument && this.ownerDocument !== doc) return realSetAttribute.call(this, name, value);
    const n = String(name).toLowerCase();
    if (n === "integrity") return;
    const strVal = value == null ? "" : String(value);
    const tag = this.tagName && this.tagName.toLowerCase();
    if ((tag === "a" || tag === "area") && n === "href" && (!strVal || /^(data:|blob:|about:|javascript:|#|mailto:|tel:)/i.test(strVal))) {
      mark(this, "__swfHref", null);
      mark(this, "__swfRawHref", null);
      try { this.removeAttribute("data-swf-href"); this.removeAttribute("data-swf-raw-href"); } catch {}
      return realSetAttribute.call(this, name, value);
    }
    if (((n === "src" && SRC_TAGS.has(tag)) || ((n === "href" || n === "xlink:href") && HREF_ASSET_TAGS.has(tag))) && (!strVal || /^(data:|blob:|about:|javascript:|#|mailto:|tel:)/i.test(strVal))) {
      mark(this, "__swfRealUrl", null);
      return realSetAttribute.call(this, name, value);
    }
    if ((n === "src" || n === "href" || n === "xlink:href") && strVal && !/^(data:|blob:|about:|javascript:|#|mailto:|tel:)/i.test(strVal)) {
      if ((tag === "a" || tag === "area") && n === "href") {
        const abs = core.resolve(strVal);
        mark(this, "__swfHref", abs);
        mark(this, "__swfRawHref", strVal);
        realSetAttribute.call(this, "data-swf-href", abs);
        realSetAttribute.call(this, "data-swf-raw-href", strVal);
        return realSetAttribute.call(this, "href", "javascript:void(0)");
      }
      if (tag === "iframe" && n === "src") {
        const abs = core.resolve(strVal);
        mark(this, "__swfRealUrl", abs);
        return realSetAttribute.call(this, name, core.bootUrlFor(abs, true));
      }
      if ((n === "src" && SRC_TAGS.has(tag)) || ((n === "href" || n === "xlink:href") && HREF_ASSET_TAGS.has(tag))) {
        const abs = core.resolve(strVal);
        mark(this, "__swfRealUrl", abs);
        const asJs = tag === "script";
        const asCss = tag === "link" && (realGetAttribute.call(this, "rel") || "").toLowerCase().includes("stylesheet");
        let done = asCss ? trackSheet(this) : null;
        const self = this;
        blobFor(abs, asCss, asJs, asCss ? (u) => { try { realSetAttribute.call(self, name, u); } catch {} } : null).then((b) => realSetAttribute.call(this, name, b)).catch(() => { if (done) done(); });
        return;
      }
    }
    return realSetAttribute.call(this, name, value);
  }, "setAttribute");

  try {
    if (win.Navigator && win.Navigator.prototype) {
      win.Navigator.prototype.sendBeacon = core.native.label(function sendBeacon(url, data) {
        try {
          const abs = core.resolve(String(url));
          core.fetch(abs, { method: "POST", body: data == null ? "" : data, keepalive: true, mode: "no-cors" }).catch(() => {});
        } catch {}
        return true;
      }, "sendBeacon");
    }
  } catch {}

  const mo = new win.MutationObserver((muts) => {
    for (const m of muts) for (const node of m.addedNodes) if (node.nodeType === 1) processTree(node);
  });
  mo.observe(doc, { childList: true, subtree: true });

  try {
    const realAttachShadow = win.Element.prototype.attachShadow;
    if (realAttachShadow) {
      win.Element.prototype.attachShadow = core.native.label(function attachShadow(init) {
        const root = realAttachShadow.call(this, init);
        try { processTree(root); } catch {}
        try {
          const smo = new win.MutationObserver((muts) => { for (const m of muts) for (const node of m.addedNodes) if (node.nodeType === 1) processTree(node); });
          smo.observe(root, { childList: true, subtree: true });
        } catch {}
        try { root.addEventListener("submit", handleSubmit); } catch {}
        try { if (core.handleNavClick) root.addEventListener("click", core.handleNavClick, false); } catch {}
        return root;
      }, "attachShadow");
    }
  } catch {}

  function anchorUrl(el) {
    const h = el.__swfHref != null ? el.__swfHref : realGetAttribute.call(el, "data-swf-href");
    if (h != null) return h;
    const raw = realGetAttribute.call(el, "href");
    if (raw && raw[0] === "#") return core.resolve(raw);
    return null;
  }

  function trapAnchor(proto) {
    if (!proto) return;
    const d = win.Object.getOwnPropertyDescriptor(proto, "href");
    if (!d || !d.get || !d.set) return;
    win.Object.defineProperty(proto, "href", {
      configurable: true,
      enumerable: d.enumerable,
      get() { const u = anchorUrl(this); return u != null ? u : d.get.call(this); },
      set(v) {
        const s = String(v);
        if (/^(javascript:|mailto:|tel:|#)/i.test(s)) { mark(this, "__swfHref", null); mark(this, "__swfRawHref", null); try { this.removeAttribute("data-swf-href"); this.removeAttribute("data-swf-raw-href"); } catch {} d.set.call(this, v); return; }
        const abs = core.resolve(s);
        mark(this, "__swfHref", abs);
        mark(this, "__swfRawHref", s);
        try { realSetAttribute.call(this, "data-swf-href", abs); realSetAttribute.call(this, "data-swf-raw-href", s); } catch {}
        d.set.call(this, "javascript:void(0)");
      },
    });
    for (const k of ["protocol", "host", "hostname", "port", "pathname", "search", "hash", "origin"]) {
      const pd = win.Object.getOwnPropertyDescriptor(proto, k);
      if (!pd || !pd.get) continue;
      win.Object.defineProperty(proto, k, {
        configurable: true,
        enumerable: pd.enumerable,
        get() {
          const u = anchorUrl(this);
          if (u != null) { try { return new win.URL(u)[k]; } catch {} }
          return pd.get.call(this);
        },
        set: pd.set ? function (val) {
          const u = anchorUrl(this);
          if (u != null) {
            try {
              const parsed = new win.URL(u);
              parsed[k] = val;
              mark(this, "__swfHref", parsed.href);
              try { realSetAttribute.call(this, "data-swf-href", parsed.href); } catch {}
              return;
            } catch {}
          }
          pd.set.call(this, val);
        } : undefined,
      });
    }
  }
  trapAnchor(win.HTMLAnchorElement && win.HTMLAnchorElement.prototype);
  trapAnchor(win.HTMLAreaElement && win.HTMLAreaElement.prototype);

  const seenClicks = new WeakSet();
  function handleNavClick(ev) {
    if (seenClicks.has(ev) || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    let el = null;
    const path = ev.composedPath ? ev.composedPath() : null;
    if (path) { for (const node of path) { const tn = node && node.tagName; if (tn === "A" || tn === "AREA") { el = node; break; } } }
    if (!el) { el = ev.target; while (el && el.tagName !== "A" && el.tagName !== "AREA") el = el.parentElement || (el.getRootNode && el.getRootNode() && el.getRootNode().host); }
    if (!el || !el.getAttribute) return;
    const rawAttr = realGetAttribute.call(el, "href");
    const isHashOnly = Boolean(rawAttr && rawAttr[0] === "#");
    const isLiveHref = Boolean(rawAttr && !/^(javascript:|mailto:|tel:|#)/i.test(rawAttr));
    const real = el.__swfHref || realGetAttribute.call(el, "data-swf-href");
    const target = isHashOnly ? rawAttr : (real || (isLiveHref ? core.resolve(rawAttr) : null));
    if (!target) return;
    seenClicks.add(ev);
    const isBlank = realGetAttribute.call(el, "target") === "_blank";
    if (isBlank || isHashOnly || isLiveHref) ev.preventDefault();
    win.queueMicrotask(() => {
      if (ev.defaultPrevented && !isBlank && !isHashOnly && !isLiveHref) return;
      if (isBlank) core.openWindow(target);
      else core.navigate(target);
    });
  }
  core.handleNavClick = handleNavClick;
  win.addEventListener("click", handleNavClick, false);

  try { win.open = core.native.label(function open(u, ...rest) { return core.openWindow(u, ...rest); }, "open"); } catch {}

  return { processTree, resetFouc, revealWhenStyled, holdScripts, releaseScripts, mark };
}
