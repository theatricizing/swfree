export function installShims(core) {
  const win = core.realWindow;
  const sf = core.sf;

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
    loc.assign = (u) => core.navigate(core.resolve(String(u)));
    loc.replace = (u) => core.navigate(core.resolve(String(u)), { replace: true });
    loc.reload = () => core.navigate(core.currentUrl(), { replace: true });
    loc.toString = () => read().href;
    loc[Symbol.toPrimitive] = () => read().href;
    loc.valueOf = () => read().href;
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
    has(t, p) { return p in t; },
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
  sf.top = windowProxy;
  sf.parent = windowProxy;

  sf.postMessage = function (message, targetOrigin, transfer) {
    return win.postMessage(message, "*", transfer);
  };

  sf.fetch = function (input, init) {
    return core.fetch(input, init);
  };

  sf.XMLHttpRequest = core.makeXHR();
  sf.WebSocket = core.makeWebSocket();
  sf.EventSource = core.makeEventSource();
  sf.Worker = core.makeWorker(false);
  sf.SharedWorker = core.makeWorker(true);
  sf.importScripts = core.makeImportScripts();

  sf.history = core.makeHistory();

  sf.js = function (code) { return core.rewrite(code); };
  sf.eval = function (code) {
    if (typeof code !== "string") return code;
    return win.eval(core.rewrite(code));
  };
  const RealFunction = win.Function;
  sf.Function = function (...args) {
    if (args.length) {
      const body = args[args.length - 1];
      if (typeof body === "string") args[args.length - 1] = core.rewrite(body);
    }
    return RealFunction.apply(this, args);
  };
  sf.Function.prototype = RealFunction.prototype;

  sf.import = function (spec) {
    return core.importModule(spec);
  };

  return sf;
}
