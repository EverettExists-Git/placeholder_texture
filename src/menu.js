import { bootGame } from './game/boot.js';
import { CHARS } from './characters/catalog.js';
import { VCORE } from './audio/voice.js';
import { SFX_DATA } from './audio/sounds.js';
import { SWITCH } from './ui/switch.js';
import { LAN } from './network/lan.js';
import lanServerSource from '../server/lan_server.py';

const FIREBASE_CONFIG={
  apiKey:"AIzaSyDm2LO3sIGbebu98AvF5zZFHZPsLAnheiQ",
  authDomain:"placeholdertexture-e5e9c.firebaseapp.com",
  databaseURL:"https://placeholdertexture-e5e9c-default-rtdb.firebaseio.com",
  projectId:"placeholdertexture-e5e9c",
  storageBucket:"placeholdertexture-e5e9c.firebasestorage.app",
  messagingSenderId:"347516073060",
  appId:"1:347516073060:web:c6ee0fb06b978ed672db71",
  measurementId:"G-QG44PL5DG2"
};
(function(){
  const $=i=>document.getElementById(i),say=t=>{$('mmsg').textContent=t||'';};
  let fb=null,db=null;   // fb = firebase (global lobbies). db = whichever of firebase / lan the lobby you are in lives on
  try{
    if(FIREBASE_CONFIG.apiKey.indexOf('YOUR_')===0)throw new Error('add your firebase config to the file first');
    firebase.initializeApp(FIREBASE_CONFIG);fb=firebase.database();
  }catch(e){if(!LAN.served)say(e.message);}
  const id=Math.random().toString(36).slice(2,10);
  let myName='player',ref=null,code='',hostId='',booted=false,started=false,prevView=null;
  const startPreview=()=>{   // the map, seen from a slowly gliding camera, behind the menu
    if(prevView)return;
    const cv=document.createElement('canvas');
    cv.style.cssText='position:fixed;inset:0;width:100%;height:100%;image-rendering:pixelated';
    document.body.insertBefore(cv,$('menu'));
    try{prevView=bootGame({preview:true,canvas:cv,seed:(Math.random()*2147483647)|0});$('menu').classList.add('live');}
    catch(e){console.error(e);if(cv.parentNode)cv.parentNode.removeChild(cv);prevView=null;}
  };
  try{$('mwallet').lastChild.textContent=(parseInt(localStorage.getItem('pt_scraps'),10)||0);}catch(_){}
  // shop: hides the menu and flies the preview into the shop room; the panel on the left is where items will be listed
  const shopEl=$('shop');
  const closeShop=()=>{if(prevView&&prevView.shop)prevView.shop(false);shopEl.classList.remove('on');$('menu').style.display='';};
  $('mshop').onclick=()=>{
    if(!prevView||!prevView.shop)return;
    renderShop();
    prevView.shop(true);$('menu').style.display='none';shopEl.classList.add('on');
  };
  // shop stock: price is in scraps (0 = free). Each item can be bought once and is then owned for good (localStorage pt_item_<id>); nothing in the game uses them yet.
  const SHOP_ITEMS=[{id:'smoke',name:'smoke bomb',price:15,desc:'a cloud of smoke to hide in'},{id:'flashbang',name:'flashbang',price:30,desc:'a blinding flash and a deafening bang'},{id:'gun',name:'gun',price:75,desc:'something to fight back with'}];
  const itemKey=id=>'pt_item_'+id;
  const getNum=k=>{try{return parseInt(localStorage.getItem(k),10)||0;}catch(_){return 0;}};
  // playable characters (the CHARS list above bootGame): their own section in the shop and the inventory. The cat is free and always owned; a character with a price
  // is bought once (localStorage pt_char_<id>). The chosen one is kept in pt_character and sent along when you create or join a lobby.
  const charKey=id=>'pt_char_'+id;
  const ownsChar=it=>it.price===0||getNum(charKey(it.id))>0;
  const getChar=()=>{let e='';try{e=localStorage.getItem('pt_character')||'';}catch(_){}return CHARS.find(it=>it.id===e&&ownsChar(it))||CHARS[0];};
  const portrait=it=>{const i=document.createElement('i');i.className='chrArt';i.style.backgroundImage='url('+it.art+')';return i;};
  let shopTab='items',invTab='items';
  const wireTabs=(id,pick)=>{
    const bs=[...$(id).children];
    bs.forEach(b=>{b.onclick=()=>{bs.forEach(o=>o.classList.toggle('on',o===b));pick(b.dataset.t);};});
  };
  wireTabs('shpTabs',t=>{shopTab=t;renderShop();$('shpItems').scrollTop=0;});
  wireTabs('invTabs',t=>{invTab=t;renderInv();});
  const renderShop=()=>{
    const box=$('shpItems'),bal=getNum('pt_scraps');
    $('shpWallet').lastChild.textContent=bal;$('mwallet').lastChild.textContent=bal;
    box.innerHTML='';
    const chars=shopTab==='chars',list=chars?CHARS:SHOP_ITEMS;
    if(!list.length){box.innerHTML='<div id="shpEmpty">nothing for sale yet</div>';return;}
    list.forEach(it=>{
      const key=chars?charKey(it.id):itemKey(it.id),owned=()=>chars?ownsChar(it):getNum(key)>0;
      const d=document.createElement('div');d.className='shpItem';
      d.innerHTML='<div class="shpTop"><span class="shpName">'+esc(it.name)+'</span><span class="shpPrice">'+(it.price>0?it.price+' scraps':'free')+'</span></div>'
        +'<div class="shpDesc">'+esc(it.desc)+'</div><button class="shpBuy">'+(it.price>0?'buy':'get')+'</button>';
      const btn=d.querySelector('.shpBuy');
      if(chars)d.insertBefore(portrait(it),d.querySelector('.shpDesc'));
      const refresh=()=>{
        if(owned()){btn.textContent=chars?'owned':'sold out';btn.classList.add('sold');btn.disabled=true;return;}   // already owned: one per player, forever
        btn.disabled=it.price>0&&getNum('pt_scraps')<it.price;
      };
      btn.onclick=()=>{
        if(owned())return;
        const have=getNum('pt_scraps');if(have<it.price)return;
        try{
          if(it.price>0)localStorage.setItem('pt_scraps',String(have-it.price));
          localStorage.setItem(key,'1');
        }catch(_){}
        renderShop();   // redraw the whole shop: the wallet changed, so the other item's button may now be out of reach
      };
      refresh();box.appendChild(d);
    });
    if(chars){const n=document.createElement('div');n.className='shpSoon';n.textContent='more characters coming soon...';box.appendChild(n);}
  };
  $('shpBack').onclick=closeShop;
  // inventory: a grid of slots. The first slot (X) means nothing is equipped; the owned items fill the slots after it. The choice is kept in localStorage (pt_equipped); nothing in the game uses it yet.
  const invEl=$('inv'),INV_SLOTS=30;   // 5 columns x 6 rows
  const getEquipped=()=>{let e='';try{e=localStorage.getItem('pt_equipped')||'';}catch(_){}return SHOP_ITEMS.some(it=>it.id===e)&&getNum(itemKey(e))>0?e:'';};   // an item you don't own can't be equipped
  // the X for "nothing equipped": drawn as chunky pixel art (a 9x9 grid of square pixels, diagonals one pixel wide), not a letter from the font. It takes the slot's text colour: grey, white when selected.
  const X_ART=(()=>{const N=9;let r='';for(let y=0;y<N;y++)for(let x=0;x<N;x++)if(x===y||x+y===N-1)r+='<rect x="'+x+'" y="'+y+'" width="1" height="1"/>';return '<svg viewBox="0 0 '+N+' '+N+'" shape-rendering="crispEdges" fill="currentColor">'+r+'</svg>';})();
  const renderInv=()=>{
    const grid=$('invGrid'),eq=getEquipped(),owned=SHOP_ITEMS.filter(it=>getNum(itemKey(it.id))>0);
    grid.innerHTML='';
    if(invTab==='chars'){renderChars(grid);return;}
    const slot=(it)=>{
      const b=document.createElement('button');b.className='invSlot';
      if(it===null){b.classList.add('x');b.innerHTML=X_ART;b.title='nothing';if(!eq)b.classList.add('sel');}
      else if(it){b.title=it.name;b.classList.add('txt');b.textContent=it.name;if(eq===it.id)b.classList.add('sel');}
      else{b.classList.add('empty');b.disabled=true;return b;}
      b.onclick=()=>{try{localStorage.setItem('pt_equipped',it?it.id:'');}catch(_){}renderInv();};
      return b;
    };
    grid.appendChild(slot(null));                                   // top-left: no item equipped
    for(let i=0;i<INV_SLOTS-1;i++)grid.appendChild(slot(owned[i]));
    const cur=SHOP_ITEMS.find(it=>it.id===eq);
    $('invSel').textContent='equipped: '+(cur?cur.name:'none');
    fitInv();
  };
  // the characters section: the same grid, one slot per owned character. There is no empty choice, you always play as someone.
  const renderChars=grid=>{
    const cur=getChar(),owned=CHARS.filter(ownsChar);
    for(let i=0;i<INV_SLOTS;i++){
      const it=owned[i],b=document.createElement('button');b.type='button';b.className='invSlot';
      if(it){
        b.classList.add('chr');b.title=it.name;b.setAttribute('aria-label',it.name);b.appendChild(portrait(it));
        if(it===cur)b.classList.add('sel');
        b.onclick=()=>{try{localStorage.setItem('pt_character',it.id);}catch(_){}renderInv();};
      }else{b.classList.add('empty');b.disabled=true;}
      grid.appendChild(b);
    }
    $('invSel').textContent='playing as: '+cur.name;
  };
  const fitInv=()=>{   // shrink an item name until it fits its square (only measurable while the panel is showing)
    document.querySelectorAll('#invGrid .invSlot.txt').forEach(b=>{
      b.style.fontSize='';b.style.lineHeight='';
      let fs=parseFloat(getComputedStyle(b).fontSize)||16;
      while(b.scrollWidth>b.clientWidth+1&&fs>8){fs-=1;b.style.fontSize=fs+'px';b.style.lineHeight=(fs+2)+'px';}
    });
  };
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fitInv);
  const closeInv=()=>{invEl.classList.remove('on');$('menu').style.display='';};
  $('minv').onclick=()=>{$('menu').style.display='none';$('invTest').style.display=(prevView&&prevView.testWorld)?'':'none';invEl.classList.add('on');renderInv();};   // no menu preview (no WebGL) means no test world, so no button
  // open test world: the menu preview's canvas turns into the test world. Its pause button says 'back to inventory' and lands back here.
  $('invTest').onclick=()=>{
    if(!prevView||!prevView.testWorld)return;
    invEl.classList.remove('on');   // the menu is already hidden, so you are left with the world
    prevView.testWorld(true,()=>{invEl.classList.add('on');renderInv();});
  };
  $('invBack').onclick=closeInv;
  window.addEventListener('keydown',e=>{if(e.code==='Escape'&&invEl.classList.contains('on'))closeInv();});
  window.addEventListener('keydown',e=>{if(e.code==='Escape'&&shopEl.classList.contains('on'))closeShop();});
  const show=w=>{['sName','sBrowse','sLobby'].forEach(k=>{$(k).style.display=k===w?'':'none';});$('mshopbox').style.display=w==='sBrowse'?'':'none';say('');};
  const esc=s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  // step 1: name
  // your name is remembered in localStorage (pt_name): you only type it the first time, and 'change name' on the lobby list lets you pick another
  const NAME_KEY='pt_name';
  const savedName=()=>{try{return(localStorage.getItem(NAME_KEY)||'').trim().slice(0,12);}catch(_){return'';}};
  $('mrename').onclick=()=>{$('mname').value=savedName()||myName;show('sName');$('mname').focus();$('mname').select();};
  // the global / lan switch: global lobbies live on firebase; lan lobbies live only on lan_server.py, so only your network sees them and firebase is not used at all
  let lanDb=null,lanTry=null,lanT=0,browsing=false,netMsg='',moving=false,offT=0;
  const lists={lan:{},global:{}};
  const netSw=SWITCH.make($('mnetsw'),$('mnetlt'));
  // the switch in the lobby settings. on = this lobby is on lan. wantLan shows where it is heading while the lobby moves.
  const paintNet=(wantLan)=>{
    const lan=wantLan!==undefined?wantLan:!!(db&&db.isLan),host=hostId===id;
    SWITCH.set(netSw,lan,true);
    $('mnetsw').setAttribute('aria-checked',String(lan));
    $('mnetsw').disabled=!host||moving||started;
    $('mnetl').textContent=lan?'lan':'global';
    const link=db&&db.isLan&&code?joinLinks():null;
    $('mnetnote').textContent=netMsg||(!lan?'anyone online can join':link?'only your network - join link: '+link.join(' or '):'only your network');
    $('mnetget').style.display=host?'':'none';   // only the host ever needs it, and needs it before lan can be switched on
    $('mnetcopy').style.display=link&&!netMsg?'':'none';
  };
  // a join link is the lan server's address plus the lobby code. If this page already came from a network address, that one is known to work.
  const joinLinks=()=>{
    const own=LAN.served&&!['localhost','127.0.0.1'].includes(location.hostname)&&location.protocol==='https:';
    return(own?[location.origin]:db.urls).map(u=>u+'/#join='+code);
  };
  $('mnetget').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([lanServerSource],{type:'text/x-python'}));
    a.download='lan_server.py';document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  $('mnetcopy').onclick=async()=>{
    const b=$('mnetcopy');
    try{await navigator.clipboard.writeText(joinLinks()[0]);b.textContent='copied';}
    catch(_){b.textContent="couldn't copy - select the link above";}
    setTimeout(()=>{b.textContent='copy join link';},2000);
  };
  // opened from a join link: join that lobby as soon as there is a name. The code is dropped from the address so 'back' does not rejoin.
  let invite=LAN.served?((location.hash.match(/join=([a-z]{4})/i)||[])[1]||'').toUpperCase():'';
  const joinInvite=async()=>{
    const c=invite;invite='';
    history.replaceState(null,'',location.pathname);
    say('joining the lobby...');
    try{await join(c,await lanConnect());}catch(e){console.error('join link:',e);say("couldn't reach the lan server");}
  };
  window.addEventListener('hashchange',()=>{if(LAN.served&&!code&&/join=/i.test(location.hash))location.reload();});   // a link pasted into an already open game
  const paintList=()=>{
    const box=$('mlist');box.innerHTML='';
    [['lan',lanDb],['global',fb]].forEach(([kind,from])=>{
      const v=lists[kind];
      Object.keys(v).forEach(k=>{
        const l=v[k],n=l.count||1,b=document.createElement('button');
        b.textContent=(kind==='lan'?'[lan] ':'')+l.name+' - '+l.host+' - '+n+'/3';
        b.disabled=n>=3;b.onclick=()=>join(k,from);box.appendChild(b);
      });
    });
    if(!box.firstChild)box.textContent='no lobbies yet';
  };
  const watch=(from,kind)=>{
    from.ref('lobbyList').off();
    from.ref('lobbyList').on('value',s=>{lists[kind]=s.val()||{};paintList();});
  };
  const lanConnect=()=>{
    if(lanDb)return Promise.resolve(lanDb);
    if(!lanTry)lanTry=LAN.open(lanDown).then(
      d=>{lanTry=null;lanDb=d;if(browsing)watch(d,'lan');return d;},
      e=>{lanTry=null;throw e;});
    return lanTry;
  };
  // a page opened from the lan server keeps trying to reach it, so lan lobbies show up in the list
  const lanKeep=()=>{
    clearTimeout(lanT);
    if(code||lanDb||!LAN.served)return;
    lanConnect().catch(()=>{lanT=setTimeout(lanKeep,3000);});
  };
  const lanDown=()=>{
    if(code&&db===lanDb){alert('lost the connection to the lan server');location.reload();return true;}
    lanDb=null;lists.lan={};if(browsing)paintList();
    lanT=setTimeout(lanKeep,3000);
  };
  $('mnext').onclick=()=>{
    const typed=$('mname').value.trim().slice(0,12);
    myName=typed||'player';
    if(typed){try{localStorage.setItem(NAME_KEY,typed);}catch(_){}}
    $('mrename').textContent='playing as '+myName+' - change name';
    show('sBrowse');
    browsing=true;paintList();
    setTimeout(startPreview,30);   // after the lobby list has painted, since building the map takes a moment
    if(fb)watch(fb,'global');
    if(lanDb)watch(lanDb,'lan');else lanKeep();
    if(invite)joinInvite();
  };
  // step 2: create or pick a lobby
  async function create(){
    const ln=($('mlname').value.trim()||'lobby').slice(0,16);
    const c=Array.from({length:4},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random()*24|0]).join('');
    const from=fb||lanDb;
    if(!from)return say("can't reach firebase - check your internet");
    db=from;
    ref=db.ref('lobbies/'+c);
    if((await ref.once('value')).exists())return create();
    await ref.set({name:ln,host:id,state:'waiting',settings:{freeRoam:false,difficulty:'normal'},players:{[id]:{name:myName,t:Date.now(),char:getChar().id}}});
    ref.onDisconnect().remove();
    const li=db.ref('lobbyList/'+c);
    await li.set({name:ln,host:myName,count:1});
    li.onDisconnect().remove();
    hostId=id;enter(c,ln);
  }
  async function join(c,from){
    db=from;
    ref=db.ref('lobbies/'+c);
    const snap=await ref.once('value');
    if(!snap.exists())return say('lobby not found');
    if(snap.val().state!=='waiting')return say('game already started');
    const res=await ref.child('players').transaction(cur=>{
      cur=cur||{};
      if(!cur[id]&&Object.keys(cur).length>=3)return;
      cur[id]={name:myName,t:Date.now(),char:getChar().id};return cur;
    });
    if(!res.committed)return say('lobby is full');
    ref.child('players/'+id).onDisconnect().remove();
    hostId=snap.val().host;enter(c,snap.val().name);
  }
  $('mcreate').onclick=create;
  // step 3: lobby
  function enter(c,ln){
    code=c;browsing=false;clearTimeout(lanT);
    if(fb)fb.ref('lobbyList').off();
    if(lanDb)lanDb.ref('lobbyList').off();
    // a lan lobby does not touch firebase at all (after a move, wait a moment so the others hear about it first)
    clearTimeout(offT);
    if(db.isLan&&fb)offT=setTimeout(()=>fb.goOffline(),moving?3000:0);
    show('sLobby');
    let leaving=false;
    // back: leave before the game starts. the host closes the lobby, anyone else just steps out of it
    $('mleave').disabled=false;
    $('mleave').onclick=async()=>{
      if(started||leaving||booted)return;
      leaving=true;$('mleave').disabled=true;
      try{
        if((await ref.child('state').once('value')).val()!=='waiting'){leaving=false;$('mleave').disabled=false;return;}   // too late, it just started
        if(hostId===id){await db.ref('lobbyList/'+code).remove();await ref.remove();}
        else await ref.child('players/'+id).remove();
      }catch(e){}
      location.reload();
    };
    $('mtitle').textContent=ln;
    const host=hostId===id;
    $('mstart').style.display=host?'':'none';$('mwait').style.display=host?'none':'';
    ref.child('players').on('value',s=>{
      const ps=s.val()||{},ks=Object.keys(ps).sort((a,b)=>ps[a].t-ps[b].t);
      $('mcount').textContent=ks.length+' / 3 players';
      $('mplist').innerHTML=ks.map(k=>'<div>'+esc(ps[k].name)+(k===hostId?' (host)':'')+(k===id?' (you)':'')+'</div>').join('');
      if(host&&!started)db.ref('lobbyList/'+code+'/count').set(ks.length);
    });
    // lobby settings: the host edits them, everyone in the waiting room sees them live
    const fr=$('mfree');
    fr.disabled=!host;$('mfreel').classList.toggle('ro',!host);
    if(host)fr.onchange=()=>ref.child('settings/freeRoam').set(fr.checked);
    // difficulty: the host picks, everyone sees it live; greyed out and locked while free roam is on (there is no monster or rank)
    const DNOTE={easy:'monster a little slower - 3 fuses',normal:'6 fuses',hard:'monster a bit faster - 8 fuses - bonus rank points if you win'};
    const dbtn=[...document.querySelectorAll('#mdiff button')];let curD='normal';
    const paintDiff=()=>{
      const free=fr.checked;
      $('mdiffrow').classList.toggle('off',free);
      dbtn.forEach(b=>{b.classList.toggle('on',b.dataset.d===curD);b.disabled=free||!host||started;});
      $('mdiffnote').textContent=free?'not used in free roam':DNOTE[curD];
    };
    dbtn.forEach(b=>{b.onclick=()=>{if(host&&!started&&!fr.checked)ref.child('settings/difficulty').set(b.dataset.d);};});
    ref.child('settings/difficulty').on('value',s=>{curD=DNOTE[s.val()]?s.val():'normal';paintDiff();});
    ref.child('settings/freeRoam').on('value',s=>{fr.checked=!!s.val();paintDiff();});
    netMsg='';moving=false;paintNet();$('mstart').disabled=false;
    $('mnetsw').onclick=()=>{
      if(!host||moving||started||leaving)return;
      try{new Audio(SFX_DATA.click).play().catch(()=>{});}catch(_){}
      moveLobby(!db.isLan);
    };
    if(!host)ref.child('moved').on('value',s=>{if(s.exists()&&!leaving)followLobby(s.val());});
    ref.child('host').on('value',s=>{if(!s.exists()&&!leaving){alert('the host left the lobby');location.reload();}});
    ref.child('state').on('value',async s=>{
      if(s.val()!=='playing'||booted||leaving)return;
      booted=true;
      const v=(await ref.once('value')).val();
      if(prevView){prevView.stop();prevView=null;}
      $('menu').classList.remove('live');
      $('menu').style.display='none';
      bootGame({db,lobby:code,id,isHost:host,freeRoam:!!(v.settings&&v.settings.freeRoam),difficulty:(v.settings&&!v.settings.freeRoam&&v.settings.difficulty)||'normal',seed:v.seed,order:v.order.split(','),names:Object.fromEntries(Object.entries(v.players||{}).map(([k,p])=>[k,p.name])),chars:Object.fromEntries(Object.entries(v.players||{}).map(([k,p])=>[k,p.char||'cat']))});
    });
  }
  // flipping the switch moves the waiting lobby to the other side: it is made there, taken off this one, and the others are told where it went
  const unwatchLobby=()=>['players','settings/difficulty','settings/freeRoam','host','state','moved'].forEach(k=>ref.child(k).off());
  const dropT={};   // pending clean-up of the copy left behind, per side
  const globalDb=()=>{if(!fb)return null;clearTimeout(offT);fb.goOnline();return fb;};
  async function moveLobby(toLan){
    moving=true;netMsg=toLan?'looking for the lan server...':'going global...';paintNet(toLan);
    $('mstart').disabled=true;$('mleave').disabled=true;
    const stay=msg=>{moving=false;netMsg=msg;paintNet();$('mstart').disabled=false;$('mleave').disabled=false;};
    let to=null;
    try{to=toLan?await lanConnect():globalDb();}catch(_){}
    if(!to)return stay(toLan?'no lan server found - download it below, put it in the same folder as index.html and run it':"can't reach firebase - check your internet");
    const old=ref,oldDb=db,oldCode=code;
    try{
      const v=(await old.once('value')).val();
      // same code on the other side (so a join link keeps working), unless someone else is using it there
      clearTimeout(dropT[toLan]);
      let c=oldCode,next=to.ref('lobbies/'+c);
      for(let there=(await next.once('value')).val();there&&there.host!==id;there=(await next.once('value')).val()){
        c=Array.from({length:4},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random()*24|0]).join('');next=to.ref('lobbies/'+c);
      }
      await next.set({name:v.name,host:id,state:'waiting',settings:v.settings,players:{[id]:v.players[id]}});
      next.onDisconnect().remove();
      const li=to.ref('lobbyList/'+c);
      await li.set({name:v.name,host:myName,count:1});
      li.onDisconnect().remove();
      unwatchLobby();
      await oldDb.ref('lobbyList/'+oldCode).remove();
      await old.child('moved').set({lan:toLan,code:c});
      db=to;ref=next;enter(c,v.name);
      dropT[!toLan]=setTimeout(()=>old.remove().catch(()=>{}),2000);
    }catch(e){console.error('moving the lobby:',e);alert('could not move the lobby: '+(e&&e.message||e));location.reload();}
  }
  // the host moved the lobby: follow if this page can get there (a page opened from the lan server can reach both), otherwise leave
  async function followLobby(m){
    unwatchLobby();
    let to=null;
    try{to=m.lan?(LAN.served?await lanConnect():null):globalDb();}catch(_){}
    code='';
    if(to){moving=!!m.lan;try{await join(m.code,to);}catch(e){console.error('following the lobby:',e);}}
    if(code!==m.code){alert(m.lan?'the host made this lobby lan only':'the host made this lobby global');location.reload();}
  }
  // settings panel: change your name and the dithering (the menu's background view shows the dither change live)
  const setEl=$('set');
  const DITHER_DEF=40,PIXEL_DEF=50,BLUR_DEF=50,BLOOM_DEF=50,FLARE_DEF=50,EXPO_DEF=5,FOCUS_DEF=50;
  const getPct=(k,def)=>{try{const v=parseFloat(localStorage.getItem(k));if(v>=0&&v<=100)return Math.round(v);}catch(_){}return def;};   // pt_dither and pt_pixel are stored as 0..100
  const paintSliders=()=>{
    [['setDither','setDitherVal'],['setPixel','setPixelVal'],['setBlur','setBlurVal'],['setBloom','setBloomVal'],['setFlare','setFlareVal'],['setExpo','setExpoVal'],['setFocus','setFocusVal']].forEach(([a,b])=>{const el=$(a);$(b).textContent=el.value+'%';el.style.setProperty('--p',el.value+'%');});
  };
  const applyDither=pct=>{try{localStorage.setItem('pt_dither',String(pct/100));}catch(_){}if(prevView&&prevView.setDither)prevView.setDither(pct/100);};
  const applyPixel=pct=>{try{localStorage.setItem('pt_pixel',String(pct));}catch(_){}if(prevView&&prevView.setPixel)prevView.setPixel();};
  const applyBlur=pct=>{try{localStorage.setItem('pt_blur',String(pct/100));}catch(_){}if(prevView&&prevView.setBlur)prevView.setBlur(pct/100);};   // stored as 0..1 like the dithering
  const applyBloom=pct=>{try{localStorage.setItem('pt_bloom',String(pct/100));}catch(_){}if(prevView&&prevView.setBloom)prevView.setBloom(pct/100);};
  const applyExpo=pct=>{try{localStorage.setItem('pt_expo',String(pct/100));}catch(_){}if(prevView&&prevView.setExposure)prevView.setExposure(pct/100);};
  const applyFocus=pct=>{try{localStorage.setItem('pt_focus',String(pct/100));}catch(_){}if(prevView&&prevView.setFocus)prevView.setFocus(pct/100);};
  const applyFlare=pct=>{try{localStorage.setItem('pt_flare',String(pct/100));}catch(_){}if(prevView&&prevView.setFlare)prevView.setFlare(pct/100);};
  // voice settings: they travel with your voice, so everyone hears you the way you set it here; the preview plays it through the very same steps the network uses
  let VS=VCORE.load(),sOn=false,mOn=false;
  const VROWS=[['vsPitch','vsPitchVal','pitch',v=>(v>0?'+':'')+v+' st'],['vsSize','vsSizeVal','size',v=>v<0?'small '+(-v)+'%':v>0?'big '+v+'%':'normal'],['vsBright','vsBrightVal','bright',v=>v+'%'],['vsVib','vsVibVal','vib',v=>v+'%'],['vsBreath','vsBreathVal','breath',v=>v+'%'],['vsRobot','vsRobotVal','robot',v=>v+'%'],['vsRadio','vsRadioVal','radio',v=>v+'%'],['vsVol','vsVolVal','vol',v=>v+'%']];
  const paintMode=()=>{$('vsMode').textContent='voice: '+(VS.real?'real voice + effects':'synth (backup)');$('vsSample').style.display=VS.real?'none':'';$('vsAec').textContent='echo cancellation: '+(VS.aec?'on (speakers)':'off (headphones)');};
  const paintVoice=()=>{paintMode();paintRows();};
  const paintRows=()=>VROWS.forEach(([a,b,k,fmt])=>{const el=$(a);el.value=VS[k];$(b).textContent=fmt(VS[k]);el.style.setProperty('--p',(VS[k]-el.min)/(el.max-el.min)*100+'%');});
  VROWS.forEach(([a,b,k])=>{$(a).oninput=()=>{VS[k]=+$(a).value;VCORE.save(VS);paintVoice();};});   // (the preview reads VS live, so sliders change it while it plays)
  const paintPv=msg=>{$('vsSample').textContent=sOn?'stop sample':'play sample';$('vsSample').classList.toggle('on',sOn);$('vsMic').textContent=mOn?'stop listening':'hear myself';$('vsMic').classList.toggle('on',mOn);$('vsHint').textContent=msg||'play sample or hear myself to try it. hear myself plays your mic back through these settings - use headphones';};
  const voiceStop=()=>{VCORE.preview.stopAll();sOn=mOn=false;paintPv();};
  $('vsSample').onclick=()=>{if(sOn){VCORE.preview.stopSample();sOn=false;paintPv();return;}sOn=VCORE.preview.sample(()=>VS,()=>{sOn=false;paintPv();});paintPv(sOn?'':'no audio here');};
  $('vsMic').onclick=async()=>{
    if(mOn){VCORE.preview.stopMonitor();mOn=false;paintPv();return;}
    mOn=true;paintPv('asking for your mic...');
    const err=await VCORE.preview.monitor(()=>VS,()=>{mOn=false;paintPv();});
    if(!mOn)return;
    if(err){mOn=false;paintPv(err);}else paintPv('listening - this is what your teammates hear. use headphones');
  };
  $('vsMode').onclick=()=>{voiceStop();VS.real=VS.real?0:1;VCORE.save(VS);paintMode();paintPv('voice engine changes apply from your next match');};
  $('vsAec').onclick=()=>{VS.aec=VS.aec?0:1;VCORE.save(VS);paintMode();paintPv('echo cancellation applies the next time your mic starts (next match, or press hear myself again). use it only if you play on speakers');};
  $('vsReset').onclick=()=>{VS=Object.assign({},VCORE.DEF);VCORE.save(VS);paintVoice();};
  const closeSet=()=>{voiceStop();setEl.classList.remove('on');$('menu').style.display='';};
  $('msettings').onclick=()=>{
    $('setName').value=savedName()||myName;
    let dv=NaN;try{dv=parseFloat(localStorage.getItem('pt_dither'));}catch(_){}
    $('setDither').value=dv>=0&&dv<=1?Math.round(dv*100):DITHER_DEF;
    $('setPixel').value=getPct('pt_pixel',PIXEL_DEF);
    let bv=NaN;try{bv=parseFloat(localStorage.getItem('pt_blur'));}catch(_){}
    $('setBlur').value=bv>=0&&bv<=1?Math.round(bv*100):BLUR_DEF;
    let gv=NaN,fv=NaN;try{gv=parseFloat(localStorage.getItem('pt_bloom'));fv=parseFloat(localStorage.getItem('pt_flare'));}catch(_){}
    $('setBloom').value=gv>=0&&gv<=1?Math.round(gv*100):BLOOM_DEF;
    $('setFlare').value=fv>=0&&fv<=1?Math.round(fv*100):FLARE_DEF;
    let xv=NaN,ov=NaN;try{xv=parseFloat(localStorage.getItem('pt_expo'));ov=parseFloat(localStorage.getItem('pt_focus'));}catch(_){}
    $('setExpo').value=xv>=0&&xv<=1?Math.round(xv*100):EXPO_DEF;
    $('setFocus').value=ov>=0&&ov<=1?Math.round(ov*100):FOCUS_DEF;
    paintSliders();
    VS=VCORE.load();paintVoice();paintPv();
    $('menu').style.display='none';setEl.classList.add('on');
  };
  $('setName').oninput=()=>{
    const n=$('setName').value.trim().slice(0,12);
    if(!n)return;   // an empty name is not saved; keep the old one
    myName=n;try{localStorage.setItem(NAME_KEY,n);}catch(_){}
    $('mrename').textContent='playing as '+myName+' - change name';
  };
  $('setDither').oninput=()=>{paintSliders();applyDither(+$('setDither').value);};
  $('setPixel').oninput=()=>{paintSliders();applyPixel(+$('setPixel').value);};
  $('setBlur').oninput=()=>{paintSliders();applyBlur(+$('setBlur').value);};
  $('setBloom').oninput=()=>{paintSliders();applyBloom(+$('setBloom').value);};
  $('setFlare').oninput=()=>{paintSliders();applyFlare(+$('setFlare').value);};
  $('setExpo').oninput=()=>{paintSliders();applyExpo(+$('setExpo').value);};
  $('setFocus').oninput=()=>{paintSliders();applyFocus(+$('setFocus').value);};
  $('setReset').onclick=()=>{   // both back to how the game ships
    $('setDither').value=DITHER_DEF;$('setPixel').value=PIXEL_DEF;$('setBlur').value=BLUR_DEF;$('setBloom').value=BLOOM_DEF;$('setFlare').value=FLARE_DEF;$('setExpo').value=EXPO_DEF;$('setFocus').value=FOCUS_DEF;paintSliders();
    try{localStorage.removeItem('pt_dither');localStorage.removeItem('pt_pixel');localStorage.removeItem('pt_blur');localStorage.removeItem('pt_bloom');localStorage.removeItem('pt_flare');localStorage.removeItem('pt_expo');localStorage.removeItem('pt_focus');}catch(_){}
    if(prevView&&prevView.setDither)prevView.setDither(DITHER_DEF/100);
    if(prevView&&prevView.setBlur)prevView.setBlur(BLUR_DEF/100);
    if(prevView&&prevView.setBloom)prevView.setBloom(BLOOM_DEF/100);
    if(prevView&&prevView.setFlare)prevView.setFlare(FLARE_DEF/100);
    if(prevView&&prevView.setExposure)prevView.setExposure(EXPO_DEF/100);
    if(prevView&&prevView.setFocus)prevView.setFocus(FOCUS_DEF/100);
    if(prevView&&prevView.setPixel)prevView.setPixel();
  };
  $('setBack').onclick=closeSet;
  window.addEventListener('keydown',e=>{if(e.code==='Escape'&&setEl.classList.contains('on'))closeSet();});
  $('mname').value=savedName();
  if(savedName()&&(fb||LAN.served))$('mnext').onclick();   // seen this player before: straight to the lobby list
  $('mstart').onclick=async()=>{
    started=true;$('mnetsw').disabled=true;$('mleave').disabled=true;$('mfree').disabled=true;document.querySelectorAll('#mdiff button').forEach(b=>{b.disabled=true;});
    const ps=(await ref.child('players').once('value')).val()||{};
    const order=Object.keys(ps).sort((a,b)=>ps[a].t-ps[b].t);
    await db.ref('lobbyList/'+code).remove();
    ref.update({state:'playing',seed:(Math.random()*2147483647)|0,order:order.join(',')});
  };
})();
