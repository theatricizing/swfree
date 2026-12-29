export function installNativeHide(core) {
  const win = core.realWindow;
  const faked = new WeakMap();
  const HIDDEN = new Set(["$sf", "__swf", "__swfBoot"]);

  function label(fn, name) {
    try { faked.set(fn, name || (fn.name || "")); } catch {}
    return fn;
  }

  const realToString = win.Function.prototype.toString;
  const patchedToString = function toString() {
    if (faked.has(this)) {
      const n = faked.get(this);
      return "function " + n + "() { [native code] }";
    }
    return realToString.call(this);
  };
  label(patchedToString, "toString");
  try {
    win.Function.prototype.toString = patchedToString;
  } catch {}

  const realGOPN = win.Object.getOwnPropertyNames;
  try {
    win.Object.getOwnPropertyNames = label(function getOwnPropertyNames(o) {
      const names = realGOPN(o);
      if (o === win || o === core.sf || o === win.globalThis) return names.filter((n) => !HIDDEN.has(n));
      return names;
    }, "getOwnPropertyNames");
  } catch {}

  const realKeys = win.Object.keys;
  try {
    win.Object.keys = label(function keys(o) {
      const k = realKeys(o);
      if (o === win || o === win.globalThis) return k.filter((n) => !HIDDEN.has(n));
      return k;
    }, "keys");
  } catch {}

  const realOwnKeys = win.Reflect && win.Reflect.ownKeys;
  if (realOwnKeys) {
    try {
      win.Reflect.ownKeys = label(function ownKeys(o) {
        const k = realOwnKeys(o);
        if (o === win || o === win.globalThis) return k.filter((n) => !(typeof n === "string" && HIDDEN.has(n)));
        return k;
      }, "ownKeys");
    } catch {}
  }

  return { label, hide: (name) => HIDDEN.add(name) };
}
