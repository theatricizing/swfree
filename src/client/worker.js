const WORKER_PRELUDE = `(function(){
  var __id=0, __cbs={}, __buf=[], __ready=false;
  self.addEventListener("message", function(e){
    var d=e.data;
    if(d&&d.__swfw){
      if(d.kind==="net-response"){ if(__cbs[d.id]){__cbs[d.id](d);delete __cbs[d.id];} return; }
      if(d.kind==="load-source"){
        __ready=true;
        try{
          if(d.module){ var bu=self.URL.createObjectURL(new self.Blob([d.code],{type:"application/javascript"})); self.__$swf["import"](bu); }
          else if(d.code){ (0,eval)(d.code); }
        }catch(err){ try{self.console&&self.console.error("swf worker load error",err);}catch(e2){} }
        var b=__buf; __buf=[];
        for(var i=0;i<b.length;i++){ try{ self.dispatchEvent(new self.MessageEvent("message",{data:b[i].data,ports:b[i].ports||[]})); }catch(e3){} }
        return;
      }
    }
    if(!__ready){ __buf.push({data:e.data,ports:e.ports}); if(e.stopImmediatePropagation) e.stopImmediatePropagation(); }
  });
  function relay(url,opts){return new Promise(function(res,rej){var id=++__id;__cbs[id]=function(m){m.error?rej(new Error(m.error)):res(m);};self.postMessage({__swfw:1,kind:"net-request",id:id,url:url,opts:opts||{}});});}
  var realFetch=self.fetch?self.fetch.bind(self):null;
  function __idbpfx(){try{return "swf:idb:"+new URL(self.__swfBase).origin+":";}catch(e){return "swf:idb:null:";}}
  var __realidb=self.indexedDB, __nsidb=__realidb?{open:function(n,v){return v===undefined?__realidb.open(__idbpfx()+n):__realidb.open(__idbpfx()+n,v);},deleteDatabase:function(n){return __realidb.deleteDatabase(__idbpfx()+n);},cmp:function(a,b){return __realidb.cmp(a,b);},databases:__realidb.databases?function(){var p=__idbpfx();return __realidb.databases().then(function(l){return (l||[]).filter(function(d){return d.name&&d.name.indexOf(p)===0;}).map(function(d){return {name:d.name.slice(p.length),version:d.version};});});}:undefined}:__realidb;
  self.__$swf={
    resolve:function(u){try{return new URL(u, self.__swfBase).href;}catch(e){return u;}},
    indexedDB:__nsidb,
    window:self, location:{href:self.__swfBase, toString:function(){return self.__swfBase;}},
    fetch:function(input,init){var u=self.__$swf.resolve(typeof input==="string"?input:(input&&input.url));return relay(u,{method:(init&&init.method)||"GET"}).then(function(m){return new Response(m.body,{status:m.status,statusText:m.statusText,headers:m.headers});});},
    importScripts:function(){for(var i=0;i<arguments.length;i++){try{var x=new XMLHttpRequest();x.open("GET",self.__$swf.resolve(arguments[i]),false);x.send();(0,eval)(x.responseText);}catch(e){}}},
    js:function(c){return c;}, eval:function(c){return (0,eval)(c);}, Function:self.Function,
    postMessage:self.postMessage.bind(self), Worker:self.Worker, SharedWorker:self.SharedWorker,
    WebSocket:self.WebSocket, EventSource:self.EventSource, XMLHttpRequest:self.XMLHttpRequest,
    Request:(function(){var R=self.Request;if(!R)return R;return function(input,init){if(input instanceof R)return new R(input,init);var ref=String((input&&typeof input==="object"&&"url" in input)?input.url:input);return new R(/^(blob:|data:)/i.test(ref)?ref:self.__$swf.resolve(ref),init);};})(),
    loc:function(o){return o===self?self.__$swf.location:o.location;},
    setLoc:function(o,v){return o===self?v:(o.location=v);},
    pick:function(o){if(o===self){try{return new self.Proxy(o,{get:function(t,k){return k==="location"?self.__$swf.location:self.Reflect.get(t,k,t);}});}catch(e){return o;}}return o;},
    meta:function(u){return {url:u,resolve:function(s){try{return new URL(s,u).href;}catch(e){return String(s);}}};},
    importFrom:function(b){return function(s){try{return import(new URL(s,b).href);}catch(e){return import(s);}};},
    parent:self, top:self, "import":function(s){return import(self.__$swf.resolve(s));}
  };
})();`;

export function makeWorker(core, shared) {
  const win = core.realWindow;
  const RealWorker = shared ? win.SharedWorker : win.Worker;
  if (!RealWorker) return RealWorker;

  const Ctor = function (scriptUrl, options) {
    const abs = core.resolve(String(scriptUrl));
    const isModule = !!(options && options.type === "module");
    const blobUrl = buildBootstrapBlob(core, abs);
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
    (async () => {
      let code = "";
      try {
        code = await fetchText(core, abs);
        code = await inlineImports(core, code, abs, 0);
        code = core.rewrite(code);
      } catch {}
      try { target.postMessage({ __swfw: 1, kind: "load-source", code, module: isModule }); } catch {}
    })();
    return w;
  };
  Ctor.prototype = RealWorker.prototype;
  return Ctor;
}

async function fetchText(core, url) {
  const res = await core.bridge.request(url, {});
  try { return new core.realWindow.TextDecoder().decode(new Uint8Array(res.body || new ArrayBuffer(0))); } catch { return ""; }
}

async function inlineImports(core, code, baseUrl, depth) {
  if (depth > 6 || !code) return code;
  const re = /importScripts\s*\(\s*(['"])([^'"\\]+)\1\s*\)/g;
  const found = [];
  let m;
  while ((m = re.exec(code))) {
    let abs;
    try { abs = new core.realWindow.URL(m[2], baseUrl).href; } catch { continue; }
    found.push({ match: m[0], abs });
  }
  for (const f of found) {
    try {
      let sub = await fetchText(core, f.abs);
      sub = await inlineImports(core, sub, f.abs, depth + 1);
      code = code.split(f.match).join(";\n" + sub + ";\n");
    } catch {}
  }
  return code;
}

function buildBootstrapBlob(core, absUrl) {
  const head = 'self.__swfBase=' + JSON.stringify(absUrl) + ';\n' + WORKER_PRELUDE + '\n';
  const blob = new core.realWindow.Blob([head], { type: "application/javascript" });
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
