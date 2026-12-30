export function makeBridge(win, port, secret) {
  let seq = 1;
  const pending = new Map();
  const wsConns = new Map();

  win.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || d.__swf !== secret) return;
    if (d.kind === "response") {
      const p = pending.get(d.id);
      if (p) { pending.delete(d.id); p.resolve(d); }
    } else if (d.kind === "error") {
      const p = pending.get(d.id);
      if (p) { pending.delete(d.id); p.reject(new Error(d.message || "swfree transport error")); }
    } else if (d.kind === "ws-event") {
      const c = wsConns.get(d.id);
      if (d.event === "close") wsConns.delete(d.id);
      if (c) c(d);
    }
  });

  function post(msg, transfer) {
    port.postMessage(Object.assign({ __swf: secret }, msg), transfer || []);
  }

  return {
    request(url, { method = "GET", headers = [], body = null } = {}) {
      const id = seq++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const transfer = body instanceof ArrayBuffer ? [body] : [];
        post({ kind: "request", id, url, method, headers, body }, transfer);
      });
    },
    wsOpen(url, protocols, onEvent) {
      const id = seq++;
      wsConns.set(id, onEvent);
      post({ kind: "ws-open", id, url, protocols: protocols || [] });
      return {
        send: (data) => post({ kind: "ws-send", id, data }, data instanceof ArrayBuffer ? [data] : []),
        close: (code, reason) => post({ kind: "ws-close", id, code, reason }),
      };
    },
  };
}
