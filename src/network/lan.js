// ---------- LAN lobbies: a stand-in for the firebase database that talks to lan_server.py on your own network instead ----------
// It has the same few calls the game uses (ref, child, on, off, once, set, update, remove, transaction, onDisconnect), so the game code does not care which one it has.
export const LAN=(function(){
  const served=!!window.PT_LAN_SERVER;   // true when this page was opened from the lan server
  const url=served?(location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws':'ws://localhost:8080/ws';   // otherwise: look for it on this computer
  let unloading=false;window.addEventListener('pagehide',()=>{unloading=true;});
  const copy=v=>v==null?null:JSON.parse(JSON.stringify(v));
  const join=(a,b)=>(a+'/'+b).split('/').filter(Boolean).join('/');
  const snap=(path,v)=>({key:path.split('/').pop()||null,val:()=>copy(v),exists:()=>v!=null});
  const open=onDown=>new Promise((resolve,reject)=>{
    let ws;try{ws=new WebSocket(url);}catch(e){return reject(e);}
    const waits=new Map(),subs=new Map();let seq=0,offset=0,ready=false,dead=false;
    const lost=()=>new Error('lost the connection to the lan server');
    const giveUp=setTimeout(()=>ws.close(),5000);
    const send=m=>new Promise((ok,no)=>{
      if(dead)return;   // the page is reloading: stay quiet
      if(ws.readyState!==1)return no(lost());
      m.i=++seq;waits.set(m.i,{ok,no});ws.send(JSON.stringify(m));
    });
    const deliver=(path,l,v)=>{
      try{
        if(l.ev==='value'){l.cb(snap(path,v));return;}
        const now=v&&typeof v==='object'?v:{},was=l.was;l.was=now;
        for(const k in now){
          const fresh=!(k in was);
          if(l.ev==='child_added'?fresh:!fresh&&JSON.stringify(now[k])!==JSON.stringify(was[k]))l.cb(snap(path+'/'+k,now[k]));
        }
      }catch(e){console.error('lan listener:',e);}
    };
    const on=(path,ev,cb)=>{
      if(path==='.info/serverTimeOffset'){setTimeout(()=>cb(snap(path,offset)),0);return cb;}
      let s=subs.get(path);const l={ev,cb,was:{}};
      if(!s){subs.set(path,{has:false,v:null,ls:[l]});send({t:'sub',p:path}).catch(()=>{});}
      else{s.ls.push(l);if(s.has)setTimeout(()=>deliver(path,l,s.v),0);}
      return cb;
    };
    const done=()=>{};
    const ref=path=>({
      key:path.split('/').pop()||null,
      child:c=>ref(join(path,c)),
      on:(ev,cb)=>on(path,ev,cb),
      off:()=>{if(subs.delete(path))send({t:'unsub',p:path}).catch(()=>{});},
      once:()=>send({t:'get',p:path}).then(r=>snap(path,r.v)),
      set:v=>send({t:'set',p:path,v}).then(done),
      update:v=>send({t:'update',p:path,v}).then(done),
      remove:()=>send({t:'set',p:path,v:null}).then(done),
      transaction:async fn=>{
        let cur=(await send({t:'get',p:path})).v;
        for(let n=0;n<25;n++){
          const next=fn(copy(cur));
          if(next===undefined)break;
          const r=await send({t:'cas',p:path,old:cur===undefined?null:cur,v:next});
          if(r.done)return{committed:true,snapshot:snap(path,r.v)};
          cur=r.v;
        }
        return{committed:false,snapshot:snap(path,cur)};
      },
      onDisconnect:()=>({remove:()=>send({t:'od',p:path}).then(done)})
    });
    ws.onmessage=e=>{
      const m=JSON.parse(e.data);
      if(m.t==='hello'){ready=true;clearTimeout(giveUp);offset=m.now-Date.now();resolve({isLan:true,urls:m.urls,ref:p=>ref(join('',p))});}
      else if(m.t==='v'){const s=subs.get(m.p);if(s){s.has=true;s.v=m.v;s.ls.slice().forEach(l=>deliver(m.p,l,m.v));}}
      else if(m.t==='r'){const w=waits.get(m.i);if(w){waits.delete(m.i);w.ok(m);}}
    };
    ws.onclose=()=>{
      clearTimeout(giveUp);if(unloading)return;
      if(ready&&onDown()===true){dead=true;return;}   // true = it is reloading the page
      waits.forEach(w=>w.no(lost()));waits.clear();
      if(!ready)reject(new Error('no lan server found'));
    };
  });
  return{served,open};
})();
