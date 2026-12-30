export function installShims(core) {
  const win = core.realWindow;
  const sf = core.sf;

  const lbl = (fn, name) => (core.native && core.native.label ? core.native.label(fn, name) : fn);
  const isHidden = (p) => typeof p === "string" && core.native && core.native.isHidden && core.native.isHidden(p);

  const LOCATION_KEYS = ["href", "protocol", "host", "hostname", "port", "pathname", "search", "hash", "origin"];

  function makeLocation() {
    const loc = {};
    const read = () => {
      try { return new URL(core.currentUrl()); } catch { return new URL("about:blank"); }
    };
    for (const k of LOCATION_KEYS) {
      Object.defineProperty(loc, k, {
        enumerable: true,
        get() { return read()[k]; },
        set(v) {
          if (k === "href") return core.navigate(String(v));
          const u = read();
          try { u[k] = v; core.navigate(u.href); } catch {}
        },
      });
    }
    loc.assign = lbl(function assign(u) { return core.navigate(core.resolve(String(u))); }, "assign");
    loc.replace = lbl(function replace(u) { return core.navigate(core.resolve(String(u)), { replace: true }); }, "replace");
    loc.reload = lbl(function reload() { return core.navigate(core.currentUrl(), { replace: true }); }, "reload");
    loc.toString = lbl(function toString() { return read().href; }, "toString");
    loc[Symbol.toPrimitive] = () => read().href;
    loc.valueOf = lbl(function valueOf() { return read().href; }, "valueOf");
    try { loc.ancestorOrigins = { length: 0, item: () => null, contains: () => false }; } catch {}
    return loc;
  }

  const location = makeLocation();

  const WIN_TRAPS = {
    location,
    get origin() { try { return new URL(core.currentUrl()).origin; } catch { return "null"; } },
    get top() { return sf.top; },
    get parent() { return sf.parent; },
    get self() { return sf.window; },
    get window() { return sf.window; },
    get frames() { return sf.window; },
    postMessage: (...a) => sf.postMessage(...a),
    fetch: (...a) => sf.fetch(...a),
    XMLHttpRequest: null,
    WebSocket: null,
    EventSource: null,
    Worker: null,
    SharedWorker: null,
    open: (u, ...rest) => core.openWindow(u, ...rest),
    get document() { return sf.document || win.document; },
    get history() { return sf.history; },
    get localStorage() { return sf.localStorage; },
    get sessionStorage() { return sf.sessionStorage; },
    get indexedDB() { return sf.indexedDB; },
  };

  function memberGetter(target) {
    const cache = new WeakMap();
    return (r) => {
      if (typeof r === "function" && r.prototype === undefined) {
        let b = cache.get(r);
        if (!b) { b = r.bind(target); cache.set(r, b); }
        return b;
      }
      return r;
    };
  }
  const winMember = memberGetter(win);

  const windowProxy = new Proxy(win, {
    get(t, p) {
      if (p === "location") return location;
      if (p in WIN_TRAPS) {
        const v = WIN_TRAPS[p];
        if (v !== null) return v;
      }
      return winMember(t[p]);
    },
    set(t, p, v) {
      if (p === "location") { core.navigate(String(v)); return true; }
      t[p] = v;
      return true;
    },
    has(t, p) {
      if (isHidden(p)) {
        const d = Object.getOwnPropertyDescriptor(t, p);
        if (!d || d.configurable) return false;
      }
      return p in t;
    },
    ownKeys(t) {
      return Reflect.ownKeys(t).filter((k) => {
        if (!isHidden(k)) return true;
        const d = Object.getOwnPropertyDescriptor(t, k);
        return Boolean(d && !d.configurable);
      });
    },
  });

  const docTraps = {
    get location() { return location; },
    set location(v) { core.navigate(String(v)); },
    get URL() { return core.currentUrl(); },
    get documentURI() { return core.currentUrl(); },
    get referrer() { return core.referrer(); },
    get domain() { try { return new URL(core.currentUrl()).hostname; } catch { return ""; } },
    set domain(_v) {},
    get cookie() { return core.getCookie(); },
    set cookie(v) { core.setCookie(String(v)); },
    get baseURI() { return core.currentUrl(); },
  };

  const docMember = memberGetter(win.document);
  const documentProxy = new Proxy(win.document, {
    get(t, p) {
      if (p in docTraps) return docTraps[p];
      return docMember(t[p]);
    },
    set(t, p, v) {
      if (p in docTraps) { docTraps[p] = v; return true; }
      t[p] = v;
      return true;
    },
  });

  sf.location = location;
  sf.window = windowProxy;
  sf.document = documentProxy;
  const forceStar = (fn, thisArg, message, targetOrigin, transfer) => {
    if (targetOrigin && typeof targetOrigin === "object" && !Array.isArray(targetOrigin)) {
      const opts = {};
      for (const k in targetOrigin) { try { opts[k] = targetOrigin[k]; } catch {} }
      opts.targetOrigin = "*";
      return fn.call(thisArg, message, opts);
    }
    return fn.call(thisArg, message, "*", transfer);
  };
  core.forceStar = forceStar;
  const forceStarPM = (realWin) => {
    if (!realWin || (typeof realWin !== "object" && typeof realWin !== "function")) return realWin;
    return new Proxy(realWin, {
      get(t, k) {
        if (k === "postMessage") {
          return lbl(function postMessage(message, targetOrigin, transfer) {
            try { return forceStar(t.postMessage, t, message, targetOrigin, transfer); }
            catch { try { return t.postMessage(message, targetOrigin, transfer); } catch {} }
          }, "postMessage");
        }
        let v;
        try { v = t[k]; } catch { return undefined; }
        return typeof v === "function" ? v.bind(t) : v;
      },
      set(t, k, v) { try { t[k] = v; } catch {} return true; },
    });
  };

  if (core.nested) {
    sf.parent = forceStarPM(win.parent);
    let topReal = win.parent, cur = win;
    try {
      for (let i = 0; i < 50; i++) {
        const par = cur.parent;
        if (!par || par === cur) break;
        let isProxied = false;
        try { isProxied = !!par.$sf; } catch { isProxied = false; }
        if (!isProxied) break;
        topReal = par; cur = par;
      }
    } catch {}
    sf.top = forceStarPM(topReal);
  } else {
    sf.top = windowProxy;
    sf.parent = windowProxy;
  }

  sf.postMessage = lbl(function postMessage(message, targetOrigin, transfer) {
    return forceStar(win.postMessage, win, message, targetOrigin, transfer);
  }, "postMessage");

  try {
    const WP = win.Window && win.Window.prototype;
    if (WP && !WP.__swfPM) {
      const realPM = WP.postMessage;
      WP.postMessage = lbl(function postMessage(message, targetOrigin, transfer) {
        try { return forceStar(realPM, this, message, targetOrigin, transfer); }
        catch { try { return realPM.call(this, message, targetOrigin, transfer); } catch {} }
      }, "postMessage");
      try { win.Object.defineProperty(WP, "__swfPM", { value: true, enumerable: false }); } catch {}
    }
  } catch {}

  try {
    const ME = win.MessageEvent && win.MessageEvent.prototype;
    if (ME && !ME.__swfOrigin) {
      const d = win.Object.getOwnPropertyDescriptor(ME, "origin");
      if (d && d.get) {
        const realGet = d.get;
        win.Object.defineProperty(ME, "origin", {
          configurable: true,
          get() {
            try {
              const real = realGet.call(this);
              if (real === win.location.origin || real === "null") {
                try { return new win.URL(core.currentUrl()).origin; } catch { return real; }
              }
              return real;
            } catch { return ""; }
          },
        });
        try { win.Object.defineProperty(ME, "__swfOrigin", { value: true, enumerable: false }); } catch {}
      }
    }
  } catch {}

  const realAEL = win.addEventListener.bind(win);
  const realREL = win.removeEventListener.bind(win);
  const appMsgHandlers = new Set();
  let appOnMessage = null;
  const proxOrigin = () => { try { return new win.URL(core.currentUrl()).origin; } catch { return null; } };
  function dispatchMsg(e) {
    const d = e.data;
    if (d && (d.__swf || d.__swfw)) return;
    const po = proxOrigin();
    let ev = e;
    if (po && e.origin !== po) {
      try { ev = new win.MessageEvent("message", { data: d, origin: po, source: e.source, ports: e.ports, lastEventId: e.lastEventId }); }
      catch { ev = e; }
    }
    for (const h of appMsgHandlers) {
      try { typeof h === "function" ? h.call(windowProxy, ev) : (h && h.handleEvent && h.handleEvent(ev)); } catch {}
    }
    if (appOnMessage) { try { appOnMessage.call(windowProxy, ev); } catch {} }
  }
  try { realAEL("message", dispatchMsg); } catch {}
  win.addEventListener = lbl(function addEventListener(type, handler, opts) {
    if (type === "message" && handler) { appMsgHandlers.add(handler); return; }
    return realAEL(type, handler, opts);
  }, "addEventListener");
  win.removeEventListener = lbl(function removeEventListener(type, handler, opts) {
    if (type === "message" && handler) { appMsgHandlers.delete(handler); return; }
    return realREL(type, handler, opts);
  }, "removeEventListener");
  try {
    Object.defineProperty(win, "onmessage", {
      configurable: true,
      get() { return appOnMessage; },
      set(v) { appOnMessage = typeof v === "function" ? v : null; },
    });
  } catch {}

  sf.fetch = lbl(function fetch(input, init) {
    return core.fetch(input, init);
  }, "fetch");

  sf.XMLHttpRequest = lbl(core.makeXHR(), "XMLHttpRequest");
  sf.WebSocket = lbl(core.makeWebSocket(), "WebSocket");
  sf.EventSource = lbl(core.makeEventSource(), "EventSource");
  sf.Worker = lbl(core.makeWorker(false), "Worker");
  sf.SharedWorker = core.makeWorker(true);
  if (sf.SharedWorker) lbl(sf.SharedWorker, "SharedWorker");
  sf.importScripts = lbl(core.makeImportScripts(), "importScripts");
  sf.Request = core.makeRequest();
  if (sf.Request) lbl(sf.Request, "Request");

  sf.history = core.makeHistory();

  if (core.storage) {
    if (core.storage.localStorage) sf.localStorage = core.storage.localStorage;
    if (core.storage.sessionStorage) sf.sessionStorage = core.storage.sessionStorage;
    if (core.storage.indexedDB) sf.indexedDB = core.storage.indexedDB;
  }

  sf.js = function (code) { return core.rewrite(code); };
  sf.eval = lbl(function (code) {
    if (typeof code !== "string") return code;
    return win.eval(core.rewrite(code));
  }, "eval");
  const RealFunction = win.Function;
  sf.Function = lbl(function Function(...args) {
    if (args.length) {
      const body = args[args.length - 1];
      if (typeof body === "string") args[args.length - 1] = core.rewrite(body);
    }
    return RealFunction.apply(this, args);
  }, "Function");
  sf.Function.prototype = RealFunction.prototype;

  sf.import = function (spec) {
    return core.importModule(spec);
  };

  return sf;
}
