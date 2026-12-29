function ctype(headers, fallback) {
  for (const [k, v] of headers || []) if (String(k).toLowerCase() === "content-type") return v;
  return fallback;
}

export function installDom(core) {
  const win = core.realWindow;
  const doc = win.document;

  let pending = 0, scriptsPending = 0, revealed = false, quietTimer = null, hardTimer = null;
  const QUIET = 300, HARD = 6000, SHEET_TIMEOUT = 8000;
  const raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : (fn) => win.setTimeout(fn, 16);

  function reveal() { try { const s = win.document.getElementById("swf-fouc"); if (s && s.parentNode) s.parentNode.removeChild(s); } catch {} }
  function clearQuiet() { if (quietTimer) { win.clearTimeout(quietTimer); quietTimer = null; } }
  function doReveal() {
    if (revealed) return;
    revealed = true;
    clearQuiet();
    if (hardTimer) { win.clearTimeout(hardTimer); hardTimer = null; }
    raf(() => raf(() => reveal()));
  }
  function tick() {
    if (revealed) return;
    clearQuiet();
    if (pending > 0 || scriptsPending > 0) return;
    quietTimer = win.setTimeout(() => {
      quietTimer = null;
      if (revealed) return;
      if (pending > 0 || scriptsPending > 0) { tick(); return; }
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
  function resetFouc() { pending = 0; scriptsPending = 0; revealed = false; clearQuiet(); if (hardTimer) { win.clearTimeout(hardTimer); hardTimer = null; } }
  function revealWhenStyled() { if (hardTimer) win.clearTimeout(hardTimer); hardTimer = win.setTimeout(() => doReveal(), HARD); tick(); }

  const relTo = (u, base) => { try { return new win.URL(u, base || core.currentUrl()).href; } catch { return String(u); } };

  async function blobifyCss(cssText, baseUrl, depth) {
    if (!cssText || (depth || 0) > 4) return cssText;
    const skip = /^(data:|blob:|about:|#)/i;
    const absSet = new Set();
    const collect = (u) => { if (!skip.test(u)) absSet.add(relTo(u, baseUrl)); };
    cssText.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")]+)\1\s*\)?/gi, (m, q, u) => (collect(u), m));
    cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => (collect(u), m));
    const imports = new Set();
    cssText.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")]+)\1\s*\)?/gi, (m, q, u) => (skip.test(u) ? 0 : imports.add(relTo(u, baseUrl)), m));
    const map = {};
    await Promise.all([...absSet].map(async (abs) => {
      try {
        const res = await core.bridge.request(abs);
        let bytes = new Uint8Array(res.body || new ArrayBuffer(0));
        let type = ctype(res.headers, "application/octet-stream");
        if (imports.has(abs) || /text\/css/i.test(type)) {
          const inner = await blobifyCss(new TextDecoder().decode(bytes), abs, (depth || 0) + 1);
          bytes = new TextEncoder().encode(inner);
          type = "text/css";
        }
        map[abs] = win.URL.createObjectURL(new win.Blob([bytes], { type }));
      } catch { map[abs] = null; }
    }));
    let out = cssText.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")]+)\1\s*\)?/gi, (m, q, u) => {
      if (skip.test(u)) return m;
      const b = map[relTo(u, baseUrl)];
      return b ? "@import url(" + b + ")" : m;
    });
    out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => {
      if (skip.test(u)) return m;
      const b = map[relTo(u, baseUrl)];
      return b ? "url(" + b + ")" : m;
    });
    return out;
  }

  async function blobFor(abs, asCss, asJs) {
    const res = await core.bridge.request(abs, { dest: asCss ? "style" : asJs ? "script" : "fetch" });
    let bytes = new Uint8Array(res.body || new ArrayBuffer(0));
    let type = ctype(res.headers, asJs ? "text/javascript" : asCss ? "text/css" : "application/octet-stream");
    if (asCss) { bytes = new TextEncoder().encode(await blobifyCss(new TextDecoder().decode(bytes), abs, 0)); type = "text/css"; }
    else if (asJs) { bytes = new TextEncoder().encode(core.rewrite(new TextDecoder().decode(bytes))); type = "text/javascript"; }
    return win.URL.createObjectURL(new win.Blob([bytes], { type }));
  }

  async function processOne(el) {
    if (!el || el.nodeType !== 1 || el.__swfDone) return;
    const tag = el.tagName.toLowerCase();

    if (tag === "iframe") { el.__swfDone = 1; hookFrameEl(el); return; }

    if (tag === "a" || tag === "area") {
      const h = el.getAttribute("href");
      if (h && !/^(javascript:|blob:|data:|mailto:|tel:|#)/i.test(h)) el.setAttribute("href", h);
      return;
    }

    if (tag === "style") {
      if (!el.__swfCss && el.textContent && /url\(|@import/i.test(el.textContent)) {
        el.__swfCss = 1;
        blobifyCss(el.textContent, core.currentUrl(), 0).then((c) => { el.textContent = c; }).catch(() => {});
      }
      return;
    }

    if (el.getAttribute) {
      const sa = el.getAttribute("style");
      if (sa && !el.__swfStyle && /url\(/i.test(sa)) {
        el.__swfStyle = 1;
        blobifyCss(sa, core.currentUrl(), 0).then((s) => el.setAttribute("style", s)).catch(() => {});
      }
    }

    const srcset = el.getAttribute && el.getAttribute("data-swf-srcset");
    if (srcset) { el.setAttribute("srcset", srcset); el.removeAttribute("data-swf-srcset"); }

    if (tag === "link") {
      const href = el.getAttribute("data-swf-href");
      const rel = (el.getAttribute("rel") || "").toLowerCase();
      if (href) {
        el.__swfDone = 1;
        if (rel.includes("stylesheet")) {
          const done = trackSheet(el);
          try { el.href = await blobFor(href, true, false); } catch { if (done) done(); }
        }
        else if (rel.includes("preload") || rel.includes("modulepreload") || rel.includes("prefetch")) { el.removeAttribute("data-swf-href"); }
        else { try { el.href = await blobFor(href, false, false); } catch {} }
      }
      return;
    }

    if (tag === "form") {
      const action = el.getAttribute("data-swf-action");
      if (action && !el.__swfForm) {
        el.__swfForm = 1;
        el.addEventListener("submit", (ev) => {
          ev.preventDefault();
          const method = (el.getAttribute("method") || "GET").toUpperCase();
          const fd = new win.FormData(el);
          if (method === "GET") {
            const u = new URL(action);
            for (const [k, v] of fd.entries()) u.searchParams.append(k, typeof v === "string" ? v : "");
            core.navigate(u.href);
          } else {
            const params = new win.URLSearchParams();
            for (const [k, v] of fd.entries()) params.append(k, typeof v === "string" ? v : "");
            core.navigate(action, { method: "POST", body: params.toString(), contentType: "application/x-www-form-urlencoded" });
          }
        });
      }
      return;
    }

    for (const attr of ["src", "poster", "data", "background", "xlink-href"]) {
      const v = el.getAttribute && el.getAttribute("data-swf-" + attr);
      if (!v) continue;
      el.__swfDone = 1;
      const realAttr = attr === "xlink-href" ? "xlink:href" : attr;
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

  function hookFrameEl(iframe) {
    try {
      if (iframe.__swfRealUrl || (iframe.getAttribute && iframe.getAttribute("src")) || (iframe.getAttribute && iframe.getAttribute("srcdoc"))) return;
      const abs = iframe.getAttribute && iframe.getAttribute("data-swf-src");
      if (abs) iframe.setAttribute("src", core.bootUrlFor(abs));
      else core.injectChild(iframe);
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
        const v = String(value);
        if (/^(data:|blob:|about:|javascript:|#)/i.test(v)) { this.__swfRealUrl = null; return d.set.call(this, value); }
        const abs = core.resolve(v);
        this.__swfRealUrl = abs;
        if (this.tagName && this.tagName.toLowerCase() === "iframe") { try { this.removeAttribute("srcdoc"); } catch {} d.set.call(this, core.bootUrlFor(abs)); return; }
        let done = null;
        if (css && this.tagName && this.tagName.toLowerCase() === "link" && (this.getAttribute("rel") || "").toLowerCase().includes("stylesheet")) done = trackSheet(this);
        blobFor(abs, css, js).then((b) => d.set.call(this, b)).catch(() => { if (done) done(); });
      },
    });
  }

  defineUrlProp(win.HTMLScriptElement && win.HTMLScriptElement.prototype, "src", { js: true });
  defineUrlProp(win.HTMLImageElement && win.HTMLImageElement.prototype, "src", {});
  defineUrlProp(win.HTMLMediaElement && win.HTMLMediaElement.prototype, "src", {});
  defineUrlProp(win.HTMLSourceElement && win.HTMLSourceElement.prototype, "src", {});
  defineUrlProp(win.HTMLLinkElement && win.HTMLLinkElement.prototype, "href", { css: true });
  defineUrlProp(win.HTMLIFrameElement && win.HTMLIFrameElement.prototype, "src", {});

  function killAttr(proto, name) {
    if (!proto) return;
    try { win.Object.defineProperty(proto, name, { configurable: true, enumerable: true, get() { return ""; }, set() {} }); } catch {}
  }
  killAttr(win.HTMLScriptElement && win.HTMLScriptElement.prototype, "integrity");
  killAttr(win.HTMLLinkElement && win.HTMLLinkElement.prototype, "integrity");

  const realSetAttribute = win.Element.prototype.setAttribute;
  win.Element.prototype.setAttribute = core.native.label(function setAttribute(name, value) {
    const n = String(name).toLowerCase();
    if (n === "integrity") return;
    if ((n === "src" || n === "href") && value && !/^(data:|blob:|about:|javascript:|#|mailto:|tel:)/i.test(String(value))) {
      const tag = this.tagName && this.tagName.toLowerCase();
      if ((tag === "a" || tag === "area") && n === "href") {
        const abs = core.resolve(String(value));
        this.__swfHref = abs;
        realSetAttribute.call(this, "data-swf-href", abs);
        return realSetAttribute.call(this, "href", "javascript:void(0)");
      }
      if (tag === "iframe") return realSetAttribute.call(this, name, core.bootUrlFor(core.resolve(String(value))));
      const abs = core.resolve(String(value));
      const asJs = tag === "script";
      const asCss = tag === "link" && (this.getAttribute("rel") || "").toLowerCase().includes("stylesheet");
      let done = asCss ? trackSheet(this) : null;
      blobFor(abs, asCss, asJs).then((b) => realSetAttribute.call(this, name, b)).catch(() => { if (done) done(); });
      return;
    }
    return realSetAttribute.call(this, name, value);
  }, "setAttribute");

  const mo = new win.MutationObserver((muts) => {
    for (const m of muts) for (const node of m.addedNodes) if (node.nodeType === 1) processTree(node);
  });
  mo.observe(doc, { childList: true, subtree: true });

  function trapAnchor(proto) {
    if (!proto) return;
    const d = win.Object.getOwnPropertyDescriptor(proto, "href");
    if (!d || !d.get || !d.set) return;
    win.Object.defineProperty(proto, "href", {
      configurable: true,
      enumerable: d.enumerable,
      get() { return this.__swfHref != null ? this.__swfHref : d.get.call(this); },
      set(v) {
        const s = String(v);
        if (/^(javascript:|mailto:|tel:|#)/i.test(s)) { d.set.call(this, v); return; }
        this.__swfHref = core.resolve(s);
        try { realSetAttribute.call(this, "data-swf-href", this.__swfHref); } catch {}
        d.set.call(this, "javascript:void(0)");
      },
    });
  }
  trapAnchor(win.HTMLAnchorElement && win.HTMLAnchorElement.prototype);
  trapAnchor(win.HTMLAreaElement && win.HTMLAreaElement.prototype);

  doc.addEventListener("click", (ev) => {
    let el = ev.target;
    while (el && el.tagName !== "A" && el.tagName !== "AREA") el = el.parentElement;
    if (!el) return;
    const real = el.__swfHref || el.getAttribute("data-swf-href");
    if (!real) {
      const h = el.getAttribute("href");
      if (h && !/^(javascript:|mailto:|tel:|#)/i.test(h)) { ev.preventDefault(); core.navigate(core.resolve(h)); }
      return;
    }
    ev.preventDefault();
    if (el.getAttribute("target") === "_blank") core.openWindow(real);
    else core.navigate(real);
  }, true);

  try { win.open = core.native.label(function open(u, ...rest) { return core.openWindow(u, ...rest); }, "open"); } catch {}

  return { processTree, resetFouc, revealWhenStyled, holdScripts, releaseScripts };
}
