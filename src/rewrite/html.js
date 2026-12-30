const URL_ATTRS = {
  src: ["img", "script", "source", "video", "audio", "iframe", "embed", "track", "input"],
  href: ["link", "a", "area", "base"],
  poster: ["video"],
  "xlink:href": ["image", "use"],
  action: ["form"],
  formaction: ["button", "input"],
  data: ["object"],
  background: ["body", "table", "td"],
};

const AUTOLOAD = new Set(["img", "script", "link", "source", "video", "audio", "iframe", "embed", "track", "object", "image", "use", "input"]);
const STRIP = ["integrity", "nonce", "crossorigin"];

export function rewriteHtmlDoc(html, core) {
  const doc = new core.realWindow.DOMParser().parseFromString(html, "text/html");
  const scripts = [];
  const importmap = {};

  const base = doc.querySelector("base[href]");
  if (base) core.setDocBase(base.getAttribute("href"));

  const all = doc.querySelectorAll("*");
  for (const el of all) {
    const tag = el.tagName.toLowerCase();

    for (const s of STRIP) if (el.hasAttribute(s)) el.removeAttribute(s);

    if (tag === "meta") {
      const he = (el.getAttribute("http-equiv") || "").toLowerCase();
      if (he === "content-security-policy" || he === "content-security-policy-report-only" || he === "x-frame-options") { el.remove(); continue; }
    }
    if (tag === "base") { el.remove(); continue; }
    if (tag === "noscript") { el.remove(); continue; }

    for (const attr in URL_ATTRS) {
      if (!URL_ATTRS[attr].includes(tag)) continue;
      if (!el.hasAttribute(attr)) continue;
      const raw = el.getAttribute(attr);
      if (!raw || /^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(raw)) continue;
      const abs = core.resolve(raw);
      el.setAttribute("data-swf-" + attr.replace(":", "-"), abs);
      if (tag === "a" || tag === "area") { el.setAttribute("data-swf-href", abs); el.setAttribute(attr, "javascript:void(0)"); continue; }
      if (tag === "form") { el.setAttribute("data-swf-action", abs); el.removeAttribute(attr); continue; }
      if (AUTOLOAD.has(tag)) el.removeAttribute(attr);
    }

    if (el.hasAttribute("srcset")) {
      const abs = el.getAttribute("srcset").split(",").map((part) => {
        const seg = part.trim().split(/\s+/);
        if (seg[0]) seg[0] = core.resolve(seg[0]);
        return seg.join(" ");
      }).join(", ");
      el.setAttribute("data-swf-srcset", abs);
      el.removeAttribute("srcset");
    }

    if (tag === "style" && el.textContent) el.textContent = core.rewriteCss(el.textContent);
    if (el.hasAttribute("style")) el.setAttribute("style", core.rewriteCss(el.getAttribute("style")));

    if (tag === "script") {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "importmap") {
        try { Object.assign(importmap, JSON.parse(el.textContent || "{}")); } catch {}
        el.textContent = "";
        el.setAttribute("data-swf-neutralized", "1");
        continue;
      }
      const runnable = type === "" || type === "text/javascript" || type === "application/javascript" || type === "module" || type === "text/ecmascript";
      if (runnable) {
        scripts.push({
          external: el.hasAttribute("data-swf-src"),
          src: el.getAttribute("data-swf-src") || null,
          text: el.textContent || "",
          module: type === "module",
        });
        el.textContent = "";
        el.setAttribute("data-swf-neutralized", "1");
      }
    }
  }

  const head = doc.head || doc.documentElement;
  if (head) {
    const st = doc.createElement("style");
    st.id = "swf-fouc";
    st.textContent = "html{visibility:hidden!important}";
    head.insertBefore(st, head.firstChild);
  }

  return { doc, scripts, importmap };
}
