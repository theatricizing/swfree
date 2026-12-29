export function installStorage(core) {
  const win = core.realWindow;

  function origin() {
    try { return new win.URL(core.currentUrl()).origin; } catch { return "null"; }
  }

  function namespaced(real, tag) {
    if (!real) return real;
    const prefix = () => "swf:" + tag + ":" + origin() + ":";
    const RESERVED = new Set(["getItem", "setItem", "removeItem", "clear", "key", "length"]);
    const base = {
      getItem(k) { try { const v = real.getItem(prefix() + k); return v == null ? null : v; } catch { return null; } },
      setItem(k, v) { try { real.setItem(prefix() + String(k), String(v)); } catch {} },
      removeItem(k) { try { real.removeItem(prefix() + k); } catch {} },
      clear() { try { const p = prefix(), del = []; for (let i = 0; i < real.length; i++) { const kk = real.key(i); if (kk && kk.indexOf(p) === 0) del.push(kk); } for (const kk of del) real.removeItem(kk); } catch {} },
      key(i) { try { const p = prefix(), ks = []; for (let j = 0; j < real.length; j++) { const kk = real.key(j); if (kk && kk.indexOf(p) === 0) ks.push(kk.slice(p.length)); } return i >= 0 && i < ks.length ? ks[i] : null; } catch { return null; } },
      get length() { try { const p = prefix(); let n = 0; for (let j = 0; j < real.length; j++) { const kk = real.key(j); if (kk && kk.indexOf(p) === 0) n++; } return n; } catch { return 0; } },
    };
    return new win.Proxy(base, {
      get(t, p) { if (typeof p === "symbol" || RESERVED.has(p)) { const v = t[p]; return typeof v === "function" ? v.bind(t) : v; } return t.getItem(p); },
      set(t, p, v) { if (RESERVED.has(p)) return true; t.setItem(p, v); return true; },
      has(t, p) { if (typeof p === "symbol" || RESERVED.has(p)) return true; return t.getItem(p) !== null; },
      deleteProperty(t, p) { t.removeItem(p); return true; },
      ownKeys() { const p = "swf:" + tag + ":" + origin() + ":", ks = []; try { for (let j = 0; j < real.length; j++) { const kk = real.key(j); if (kk && kk.indexOf(p) === 0) ks.push(kk.slice(p.length)); } } catch {} return ks; },
      getOwnPropertyDescriptor(t, p) { if (RESERVED.has(p)) return undefined; const v = t.getItem(p); if (v === null) return undefined; return { configurable: true, enumerable: true, writable: true, value: v }; },
    });
  }

  function namespacedIDB(real) {
    if (!real) return real;
    const prefix = () => "swf:idb:" + origin() + ":";
    const api = {
      open(name, version) { return version === undefined ? real.open(prefix() + name) : real.open(prefix() + name, version); },
      deleteDatabase(name) { return real.deleteDatabase(prefix() + name); },
      cmp(a, b) { return real.cmp(a, b); },
    };
    if (real.databases) api.databases = function () { const p = prefix(); return real.databases().then((list) => (list || []).filter((d) => d.name && d.name.indexOf(p) === 0).map((d) => ({ name: d.name.slice(p.length), version: d.version }))); };
    return api;
  }

  let realLS = null, realSS = null, realIDB = null;
  try { realLS = win.localStorage; } catch {}
  try { realSS = win.sessionStorage; } catch {}
  try { realIDB = win.indexedDB; } catch {}

  const JAR_KEY = "__swf_cookiejar_v1";

  return {
    localStorage: namespaced(realLS, "ls"),
    sessionStorage: namespaced(realSS, "ss"),
    indexedDB: namespacedIDB(realIDB),
    loadCookies() { try { const raw = realLS && realLS.getItem(JAR_KEY); if (!raw) return []; const arr = JSON.parse(raw); return Array.isArray(arr) ? arr : []; } catch { return []; } },
    saveCookies(arr) { try { if (realLS) realLS.setItem(JAR_KEY, JSON.stringify(arr)); } catch {} },
  };
}
