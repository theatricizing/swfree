const WORKER_PRELUDE = `(function(){
  var __id=0, __cbs={};
  self.addEventListener("message", function(e){
    var d=e.data; if(!d||!d.__swfw) return;
    if(d.kind==="net-response"&&__cbs[d.id]){__cbs[d.id](d);delete __cbs[d.id];}
  });
  function relay(url,opts){return new Promise(function(res,rej){var id=++__id;__cbs[id]=function(m){m.error?rej(new Error(m.error)):res(m);};self.postMessage({__swfw:1,kind:"net-request",id:id,url:url,opts:opts||{}});});}
  var realFetch=self.fetch?self.fetch.bind(self):null;
  self.$sf={
    resolve:function(u){try{return new URL(u, self.__swfBase).href;}catch(e){return u;}},
    window:self, location:{href:self.__swfBase, toString:function(){return self.__swfBase;}},
    fetch:function(input,init){var u=self.$sf.resolve(typeof input==="string"?input:input.url);return relay(u,{method:(init&&init.method)||"GET"}).then(function(m){return new Response(m.body,{status:m.status,statusText:m.statusText,headers:m.headers});});},
    importScripts:function(){for(var i=0;i<arguments.length;i++){try{var x=new XMLHttpRequest();x.open("GET",self.$sf.resolve(arguments[i]),false);x.send();(0,eval)(x.responseText);}catch(e){}}},
    js:function(c){return c;}, eval:function(c){return (0,eval)(c);}, Function:self.Function,
    postMessage:self.postMessage.bind(self), Worker:self.Worker, SharedWorker:self.SharedWorker,
    WebSocket:self.WebSocket, EventSource:self.EventSource, XMLHttpRequest:self.XMLHttpRequest,
    parent:self, top:self, "import":function(s){return import(self.$sf.resolve(s));}
  };
})();`;

export function makeWorker(core, shared) {
  const win = core.realWindow;
  const RealWorker = shared ? win.SharedWorker : win.Worker;
  if (!RealWorker) return RealWorker;

  const Ctor = function (scriptUrl, options) {
    const abs = core.resolve(String(scriptUrl));
    const blobUrl = buildWorkerBlob(core, abs, options && options.type === "module");
    const w = new RealWorker(blobUrl, options);
    const target = shared ? w.port : w;
    target.addEventListener("message", (e) => {
      const d = e.data;
      if (!d || !d.__swfw || d.kind !== "net-request") return;
      core.bridge.request(d.url, d.opts).then(
        (res) => target.postMessage({ __swfw: 1, kind: "net-response", id: d.id, status: res.status, statusText: res.statusText, headers: res.headers, body: res.body }, res.body instanceof ArrayBuffer ? [res.body] : []),
        (err) => target.postMessage({ __swfw: 1, kind: "net-response", id: d.id, error: String(err) })
      );
    });
    if (shared && target.start) target.start();
    return w;
  };
  Ctor.prototype = RealWorker.prototype;
  return Ctor;
}

function buildWorkerBlob(core, absUrl, isModule) {
  let src = "";
  try {
    const xhr = new core.realWindow.XMLHttpRequest();
    xhr.open("GET", absUrl, false);
    xhr.send();
    src = xhr.responseText;
  } catch {}
  const rewritten = core.rewrite(src);
  const head = 'self.__swfBase=' + JSON.stringify(absUrl) + ';\n' + WORKER_PRELUDE + '\n';
  const blob = new core.realWindow.Blob([head + rewritten], { type: "application/javascript" });
  return core.realWindow.URL.createObjectURL(blob);
}

export function makeImportScripts(core) {
  return function importScripts(...urls) {
    for (const u of urls) {
      try {
        const abs = core.resolve(String(u));
        const xhr = new core.realWindow.XMLHttpRequest();
        xhr.open("GET", abs, false);
        xhr.send();
        core.realWindow.eval(core.rewrite(xhr.responseText));
      } catch {}
    }
  };
}
