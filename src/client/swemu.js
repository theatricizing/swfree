const SW_PRELUDE = `(function(){
  var __id=0, __cbs={}, __base=self.__swfBase;
  function resolve(u){try{return new URL(u, __base).href;}catch(e){return u;}}
  function relay(url,opts){return new Promise(function(res,rej){var id=++__id;__cbs[id]=function(m){m.error?rej(new Error(m.error)):res(m);};self.postMessage({__sw:1,kind:"net-request",id:id,url:url,opts:opts||{}});});}
  function __idbpfx(){try{return "swf:idb:"+new URL(__base).origin+":";}catch(e){return "swf:idb:null:";}}
  var __realidb=self.indexedDB, __nsidb=__realidb?{open:function(n,v){return v===undefined?__realidb.open(__idbpfx()+n):__realidb.open(__idbpfx()+n,v);},deleteDatabase:function(n){return __realidb.deleteDatabase(__idbpfx()+n);},cmp:function(a,b){return __realidb.cmp(a,b);},databases:__realidb.databases?function(){var p=__idbpfx();return __realidb.databases().then(function(l){return (l||[]).filter(function(d){return d.name&&d.name.indexOf(p)===0;}).map(function(d){return {name:d.name.slice(p.length),version:d.version};});});}:undefined}:__realidb;
  self.__$swf={resolve:resolve,indexedDB:__nsidb,window:self,location:{href:__base,toString:function(){return __base;}},loc:function(o){return o===self?self.__$swf.location:o.location;},setLoc:function(o,v){return o===self?v:(o.location=v);},pick:function(o){if(o===self){try{return new self.Proxy(o,{get:function(t,k){return k==="location"?self.__$swf.location:self.Reflect.get(t,k,t);}});}catch(e){return o;}}return o;}};

  function hArr(h){var a=[];try{h.forEach(function(v,k){a.push([k,v]);});}catch(e){}return a;}
  function keyOf(req){return (typeof req==="string"?resolve(req):(req&&req.url)||String(req));}
  function stripSearch(u){try{var x=new URL(u);x.search="";return x.href;}catch(e){return u;}}
  function mkResp(e){return new Response(e.body.slice(0),{status:e.status,statusText:e.statusText,headers:e.headers});}
  function Cache(){this._m={};}
  Cache.prototype.match=function(req,opts){var k=keyOf(req);var e=this._m[k];if(!e&&opts&&opts.ignoreSearch){var sk=stripSearch(k);for(var kk in this._m){if(stripSearch(kk)===sk){e=this._m[kk];break;}}}return Promise.resolve(e?mkResp(e):undefined);};
  Cache.prototype.matchAll=function(req,opts){if(!req){var s=this,all=[];for(var kk in this._m)all.push(mkResp(this._m[kk]));return Promise.resolve(all);}return this.match(req,opts).then(function(r){return r?[r]:[];});};
  Cache.prototype.put=function(req,resp){var k=keyOf(req);var s=this;return resp.arrayBuffer().then(function(buf){s._m[k]={body:buf,status:resp.status,statusText:resp.statusText,headers:hArr(resp.headers)};});};
  Cache.prototype.add=function(req){var s=this;var u=(typeof req==="string"?req:req.url);return self.fetch(u).then(function(r){return s.put(u,r);});};
  Cache.prototype.addAll=function(reqs){var s=this;return Promise.all((reqs||[]).map(function(r){return s.add(r);})).then(function(){});};
  Cache.prototype["delete"]=function(req){var k=(typeof req==="string"?resolve(req):req.url);var had=!!this._m[k];delete this._m[k];return Promise.resolve(had);};
  Cache.prototype.keys=function(){var s=this;return Promise.resolve(Object.keys(this._m).map(function(k){return new Request(k);}));};
  var __c={};
  self.caches={open:function(n){__c[n]=__c[n]||new Cache();return Promise.resolve(__c[n]);},has:function(n){return Promise.resolve(!!__c[n]);},"delete":function(n){var had=!!__c[n];delete __c[n];return Promise.resolve(had);},keys:function(){return Promise.resolve(Object.keys(__c));},match:function(req,opts){var ns=Object.keys(__c),i=0;function nx(){if(i>=ns.length)return Promise.resolve(undefined);return __c[ns[i++]].match(req,opts).then(function(r){return r||nx();});}return nx();}};

  var __client={id:"swf-client-1",type:"window",frameType:"top-level",url:__base,focused:true,visibilityState:"visible",postMessage:function(data){try{self.postMessage({__sw:1,kind:"sw-to-page",data:data});}catch(e){}},focus:function(){return Promise.resolve(__client);},navigate:function(){return Promise.resolve(__client);}};
  self.clients={matchAll:function(){return Promise.resolve([__client]);},claim:function(){return Promise.resolve();},get:function(id){return Promise.resolve(id===__client.id?__client:undefined);},openWindow:function(){return Promise.resolve(__client);}};
  var __np={enabled:false,header:"true"};
  self.registration={scope:__base,active:{state:"activated"},installing:null,waiting:null,navigationPreload:{enable:function(){__np.enabled=true;return Promise.resolve();},disable:function(){__np.enabled=false;return Promise.resolve();},getState:function(){return Promise.resolve({enabled:__np.enabled,headerValue:__np.header});},setHeaderValue:function(v){__np.header=String(v);return Promise.resolve();}},update:function(){return Promise.resolve();},unregister:function(){return Promise.resolve(true);},showNotification:function(){return Promise.resolve();},getNotifications:function(){return Promise.resolve([]);},addEventListener:function(){},removeEventListener:function(){},sync:{register:function(){return Promise.resolve();},getTags:function(){return Promise.resolve([]);}},periodicSync:{register:function(){return Promise.resolve();},unregister:function(){return Promise.resolve();},getTags:function(){return Promise.resolve([]);}}};
  self.skipWaiting=function(){return Promise.resolve();};

  self.fetch=function(input,init){var u=resolve(typeof input==="string"?input:(input&&input.url));var m=(init&&init.method)||(input&&input.method)||"GET";return relay(u,{method:m}).then(function(r){return new Response((r.status===204||r.status===304)?null:r.body,{status:r.status,statusText:r.statusText,headers:r.headers});});};
  self.importScripts=function(){for(var i=0;i<arguments.length;i++){try{var x=new XMLHttpRequest();x.open("GET",resolve(arguments[i]),false);x.send();(0,eval)(x.responseText);}catch(e){}}};

  var __l={install:[],activate:[],fetch:[],message:[],push:[],sync:[],notificationclick:[],notificationclose:[],periodicsync:[]};
  var realAEL=self.addEventListener.bind(self);
  self.addEventListener=function(t,fn,o){if(__l[t]){if(typeof fn==="function")__l[t].push(fn);return;}return realAEL(t,fn,o);};
  self.removeEventListener=function(t,fn,o){if(__l[t]){var i=__l[t].indexOf(fn);if(i>=0)__l[t].splice(i,1);return;}};
  function defOn(t){try{Object.defineProperty(self,"on"+t,{configurable:true,get:function(){return __l[t][0]||null;},set:function(f){__l[t]=typeof f==="function"?[f]:[];}});}catch(e){}}
  defOn("install");defOn("activate");defOn("fetch");defOn("message");defOn("push");

  function ExtEvent(t){this.type=t;this._w=[];}
  ExtEvent.prototype.waitUntil=function(p){try{this._w.push(Promise.resolve(p).catch(function(){}));}catch(e){}};
  function runLC(t){var ev=new ExtEvent(t);var ls=__l[t].slice();for(var i=0;i<ls.length;i++){try{ls[i].call(self,ev);}catch(e){}}return Promise.all(ev._w);}

  function FetchEvent(req){this.type="fetch";this.request=req;this._resp=null;this._w=[];this.clientId="";this.resultingClientId="";this.isReload=false;this.preloadResponse=Promise.resolve(undefined);}
  FetchEvent.prototype.respondWith=function(r){this._resp=Promise.resolve(r);};
  FetchEvent.prototype.waitUntil=function(p){try{this._w.push(Promise.resolve(p).catch(function(){}));}catch(e){}};

  realAEL("message",function(e){
    var d=e.data;if(!d||!d.__sw)return;
    if(d.kind==="net-response"){if(__cbs[d.id]){__cbs[d.id](d);delete __cbs[d.id];}return;}
    if(d.kind==="sw-source"){
      try{if(d.code)(0,eval)(d.code);}catch(err){try{self.console&&self.console.error("swf sw load error",err);}catch(e2){}}
      runLC("install").then(function(){return runLC("activate");}).then(function(){try{self.postMessage({__sw:1,kind:"sw-ready"});}catch(e3){}});
      return;
    }
    if(d.kind==="sw-fetch"){
      var req;try{req=new Request(d.url,{method:d.method||"GET"});}catch(e4){req={url:d.url,method:d.method||"GET",headers:new Headers(),clone:function(){return this;}};}
      var ev=new FetchEvent(req);var ls=__l.fetch.slice();
      for(var i=0;i<ls.length&&!ev._resp;i++){try{ls[i].call(self,ev);}catch(e5){}}
      if(!ev._resp){try{self.postMessage({__sw:1,kind:"sw-respond",id:d.id,passthrough:true});}catch(e6){}return;}
      Promise.resolve(ev._resp).then(function(resp){
        if(!resp||typeof resp.arrayBuffer!=="function"){self.postMessage({__sw:1,kind:"sw-respond",id:d.id,passthrough:true});return;}
        return resp.arrayBuffer().then(function(buf){self.postMessage({__sw:1,kind:"sw-respond",id:d.id,status:resp.status,statusText:resp.statusText,headers:hArr(resp.headers),body:buf},[buf]);});
      }).catch(function(){try{self.postMessage({__sw:1,kind:"sw-respond",id:d.id,passthrough:true});}catch(e7){}});
      return;
    }
    if(d.kind==="sw-message"){
      var mev;try{mev=new MessageEvent("message",{data:d.data});}catch(e8){mev={type:"message",data:d.data};}
      var ms=__l.message.slice();for(var j=0;j<ms.length;j++){try{ms[j].call(self,mev);}catch(e9){}}
      return;
    }
  });
})();`;

function makeSW(core, scriptUrl, post) {
  const win = core.realWindow;
  const ET = win.EventTarget ? new win.EventTarget() : null;
  const sw = {
    scriptURL: scriptUrl,
    state: "activated",
    onstatechange: null,
    postMessage: (data) => { try { post({ __sw: 1, kind: "sw-message", data }); } catch {} },
    addEventListener: (t, f, o) => { if (ET) ET.addEventListener(t, f, o); },
    removeEventListener: (t, f, o) => { if (ET) ET.removeEventListener(t, f, o); },
    dispatchEvent: (e) => (ET ? ET.dispatchEvent(e) : false),
  };
  return sw;
}

function makeReg(core, scriptUrl, controller) {
  return {
    installing: null,
    waiting: null,
    active: controller,
    scope: core.currentUrl(),
    scriptURL: scriptUrl,
    updateViaCache: "imports",
    navigationPreload: { enable: () => Promise.resolve(), disable: () => Promise.resolve(), getState: () => Promise.resolve({ enabled: false }), setHeaderValue: () => Promise.resolve() },
    update: () => Promise.resolve(),
    unregister: () => Promise.resolve(true),
    showNotification: () => Promise.resolve(),
    getNotifications: () => Promise.resolve([]),
    addEventListener() {},
    removeEventListener() {},
    onupdatefound: null,
    sync: { register: () => Promise.resolve(), getTags: () => Promise.resolve([]) },
  };
}

export function installSwEmu(core) {
  const win = core.realWindow;
  const state = { active: false, worker: null, reg: null, controller: null, scriptUrl: null, pending: new Map(), pid: 0, readyResolve: null };
  const ready = new Promise((r) => { state.readyResolve = r; });

  async function fetchSource(abs) {
    const res = await core.bridge.request(abs, {});
    try { return new win.TextDecoder().decode(new Uint8Array(res.body || new ArrayBuffer(0))); } catch { return ""; }
  }

  async function inlineImports(code, baseUrl, depth) {
    if (!code || depth > 6) return code;
    const re = /importScripts\s*\(([^)]*)\)/g;
    const found = [];
    let m;
    while ((m = re.exec(code))) {
      const urls = [];
      const sre = /(['"])([^'"\\]+)\1/g;
      let sm;
      while ((sm = sre.exec(m[1]))) urls.push(sm[2]);
      if (urls.length) found.push({ match: m[0], urls });
    }
    for (const f of found) {
      let joined = "";
      for (const u of f.urls) {
        let abs;
        try { abs = new win.URL(u, baseUrl).href; } catch { continue; }
        try { let sub = await fetchSource(abs); sub = await inlineImports(sub, abs, depth + 1); joined += ";\n" + sub + ";\n"; } catch {}
      }
      if (joined) code = code.split(f.match).join(joined);
    }
    return code;
  }

  function onMsg(worker, e) {
    const d = e.data;
    if (!d || !d.__sw) return;
    if (d.kind === "net-request") {
      core.bridge.request(d.url, d.opts || {}).then(
        (res) => { try { worker.postMessage({ __sw: 1, kind: "net-response", id: d.id, status: res.status, statusText: res.statusText, headers: res.headers, body: res.body }, res.body instanceof ArrayBuffer ? [res.body] : []); } catch {} },
        (err) => { try { worker.postMessage({ __sw: 1, kind: "net-response", id: d.id, error: String(err) }); } catch {} }
      );
      return;
    }
    if (d.kind === "sw-ready") {
      if (!state.active) {
        state.active = true;
        state.controller = makeSW(core, state.scriptUrl, (m) => { try { worker.postMessage(m); } catch {} });
        state.reg = makeReg(core, state.scriptUrl, state.controller);
        if (state.readyResolve) { state.readyResolve(state.reg); state.readyResolve = null; }
      }
      return;
    }
    if (d.kind === "sw-respond") {
      const cb = state.pending.get(d.id);
      if (cb) { state.pending.delete(d.id); cb(d); }
      return;
    }
    if (d.kind === "sw-to-page") {
      try {
        const c = win.navigator.serviceWorker;
        if (c) c.dispatchEvent(new win.MessageEvent("message", { data: d.data, origin: win.location ? win.location.origin : "" }));
      } catch {}
      return;
    }
  }

  function register(scriptURL) {
    const abs = core.resolve(String(scriptURL));
    if (state.worker && state.scriptUrl === abs) return ready;
    let worker;
    try {
      const head = "self.__swfBase=" + JSON.stringify(abs) + ";\n" + SW_PRELUDE + "\n";
      const blobUrl = win.URL.createObjectURL(new win.Blob([head], { type: "application/javascript" }));
      worker = new win.Worker(blobUrl);
    } catch (e) {
      state.reg = makeReg(core, abs, null);
      if (state.readyResolve) { state.readyResolve(state.reg); state.readyResolve = null; }
      return Promise.resolve(state.reg);
    }
    state.worker = worker;
    state.scriptUrl = abs;
    worker.addEventListener("message", (e) => onMsg(worker, e));
    (async () => {
      let code = "";
      try { let src = await fetchSource(abs); src = await inlineImports(src, abs, 0); code = core.rewrite(src); } catch {}
      try { worker.postMessage({ __sw: 1, kind: "sw-source", code }); } catch {}
    })();
    setTimeout(() => {
      if (!state.active && state.readyResolve) {
        state.reg = state.reg || makeReg(core, abs, null);
        state.readyResolve(state.reg);
        state.readyResolve = null;
      }
    }, 8000);
    return ready;
  }

  function handleFetch(url, init) {
    if (!state.active || !state.worker) return Promise.resolve(null);
    const method = ((init && init.method) || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++state.pid;
      const to = setTimeout(() => { if (state.pending.has(id)) { state.pending.delete(id); resolve(null); } }, 15000);
      state.pending.set(id, (d) => {
        clearTimeout(to);
        if (d.passthrough || d.error || typeof d.status !== "number") { resolve(null); return; }
        resolve({ status: d.status, statusText: d.statusText, headers: d.headers, body: d.body, url });
      });
      try { state.worker.postMessage({ __sw: 1, kind: "sw-fetch", id, url, method }); }
      catch { clearTimeout(to); state.pending.delete(id); resolve(null); }
    });
  }

  const api = { register, handleFetch };
  Object.defineProperty(api, "active", { get() { return state.active; } });
  Object.defineProperty(api, "controller", { get() { return state.controller; } });
  Object.defineProperty(api, "registration", { get() { return state.reg; } });
  Object.defineProperty(api, "ready", { get() { return ready; } });
  return api;
}
