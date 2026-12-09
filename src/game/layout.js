// Map dimensions are shared by generation, rendering and collision.
export const R=45,C=61;
// ---------- vent network: crawl ducts hidden inside the solid wall blocks ----------
// A vent is a chain of wall cells with a duct carved through them. The map keeps calling those cells walls, so the creature (its
// pathing, line of sight and collision) never knows the vents exist. Only the player can crawl in, crouched, after ripping off the
// cover of a vent entrance set into a floor-facing wall. The corridors cut the wall mass into separate pockets and a duct can only
// run inside one pocket, so every big enough pocket gets its own network of ducts: entrances joined up, plus a few extra loops.
export const VDIRS=[[-1,0,1],[0,1,2],[1,0,4],[0,-1,8]];   // dr, dc, bit  (N, E, S, W)
// how big the vent network gets. Raise these for more ducts and entrances, lower them for fewer.
const VNET={
  minPocket:14,        // smallest wall pocket that still gets ducts (wall cells)
  entryCap:44,         // most vent entrances in the whole map
  cellsPerEntry:42,    // a pocket gets one entrance per this many wall cells...
  maxPerPocket:14,     // ...up to this many
  entrySpacing:6,      // entrances in one pocket stay at least this far apart (cells)
  cellsPerLoop:32,     // extra cross-ducts: one per this many wall cells of pocket...
  maxLoops:16,         // ...up to this many per pocket
  loopTries:80,        // attempts to place each cross-duct
  loopMinSep:6,loopMaxSep:46,   // how far apart (cells) the two ends of a cross-duct are
  loopMinLen:6,loopMaxLen:80    // how long (cells) a cross-duct may be
};
// ---------- the hidden area: rooms with no floor and no ceiling, only metal catwalks over the dark. It is a block of solid wall (every cell of it stays '#' in the map, so the
// creature can never path into it), and the only way in is a duct that comes out of a vent network (see the gate in genVents) ----------
const AW=15,AH=11;
export const A_NI=7,A_NJ=11;   // wall block needed (the area plus a one cell skin of ordinary wall all round), rows and columns of the area itself
const A_PLAN=[   // '#' wall, '.' open air (no floor), 'c' catwalk, 'P' platform (a whole cell of deck). Three rooms side by side, joined by doorways at row 3
  '.P.#.P.#.P.',
  '.c.#.c.#.c.',
  '.c.#.c.#.c.',
  'PccccPccccP',
  '.c.#.c.#.c.',
  '.c.#.c.#.c.',
  '.P.#.P.#.P.'
];
export function generateLayout(srand) {
  const rnd=(a,b)=>a+Math.floor(srand()*(b-a+1));
  function pickArea(G){
    const ok=[];
    for(let r=1;r+AH<=R-1;r++)for(let c=1;c+AW<=C-1;c++){
      let fine=true;
      for(let y=r;y<r+AH&&fine;y++)for(let x=c;x<c+AW;x++)if(G[y][x]!=='#'){fine=false;break;}
      if(fine)ok.push([r,c]);
    }
    if(!ok.length)return null;
    const [r0,c0]=ok[Math.floor(srand()*ok.length)],ir0=r0+2,ic0=c0+2,resv=new Set();
    for(let r=r0+1;r<r0+AH-1;r++)for(let c=c0+1;c<c0+AW-1;c++)resv.add(r*C+c);   // the area and its outer wall: no duct may run through these
    const gates=[];   // every platform on the edge of the area could be where the duct comes out
    A_PLAN.forEach((row,i)=>[...row].forEach((ch,j)=>{
      if(ch!=='P')return;
      const dr=i===0?-1:i===A_NI-1?1:0,dc=j===0?-1:j===A_NJ-1?1:0;
      if(!dr&&!dc)return;
      gates.push({ir:i,ic:j,dr,dc,gr:ir0+i+dr,gc:ic0+j+dc,or:ir0+i+2*dr,oc:ic0+j+2*dc});
    }));
    return {r0,c0,ir0,ic0,layout:A_PLAN.slice(),resv,gates};
  }
  function genVents(G,sr,sc,E,area){
    const man=(a,b,c,d)=>Math.abs(a-c)+Math.abs(b-d);
    const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(srand()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
    const resv=area?area.resv:null;
    const wallOk=(r,c)=>r>=1&&c>=1&&r<=R-2&&c<=C-2&&G[r][c]==='#'&&!(resv&&resv.has(r*C+c));
    // the wall pockets
    const comp=new Int16Array(R*C).fill(-1),sizes=[];
    for(let r=1;r<R-1;r++)for(let c=1;c<C-1;c++){
      if(!wallOk(r,c)||comp[r*C+c]>=0)continue;
      const k=sizes.length,q=[r*C+c];comp[r*C+c]=k;
      for(let i=0;i<q.length;i++){
        const a=(q[i]/C)|0,b=q[i]%C;
        for(const [dr,dc] of VDIRS){const n=(a+dr)*C+b+dc;if(wallOk(a+dr,b+dc)&&comp[n]<0){comp[n]=k;q.push(n);}}
      }
      sizes.push(q.length);
    }
    const mirror=new Set();   // the first wall hit in each direction from the spawn is where the spawn mirror can go
    for(const [dr,dc] of VDIRS){let r=sr,c=sc;while(r>=0&&c>=0&&r<R&&c<C&&G[r][c]!=='#'){r+=dr;c+=dc;}mirror.add(r*C+c);}
    const byComp=sizes.map(()=>[]);
    for(let r=2;r<R-2;r++)for(let c=2;c<C-2;c++){
      if(G[r][c]!=='#'||mirror.has(r*C+c)||comp[r*C+c]<0)continue;
      for(const [dr,dc] of VDIRS){
        const fr=r-dr,fc=c-dc;   // the plain floor cell this entrance would face
        if(G[fr][fc]==='.'&&man(fr,fc,sr,sc)>=6&&man(fr,fc,E[0],E[1])>=4)byComp[comp[r*C+c]].push({wr:r,wc:c,fr,fc,dr,dc});
      }
    }
    // shortest route through wall blocks from a cell to the first cell where goal() is true
    const route=(from,goal,block)=>{
      const ds=shuffle(VDIRS.slice()),prev=new Map([[from,-1]]),q=[from];
      for(let i=0;i<q.length;i++){
        const cur=q[i];
        if(cur!==from&&goal(cur)){const p=[];for(let x=cur;x!==-1;x=prev.get(x))p.push(x);return p;}
        const r=(cur/C)|0,c=cur%C;
        for(const [dr,dc] of ds){
          const nr=r+dr,nc=c+dc,n=nr*C+nc;
          if(!wallOk(nr,nc)||prev.has(n)||block(n))continue;
          prev.set(n,cur);q.push(n);
        }
      }
      return null;
    };
    const V=new Set(),entries=[];
    const order=sizes.map((s,k)=>k).sort((a,b)=>sizes[b]-sizes[a]);
    for(const k of order){
      if(sizes[k]<VNET.minPocket||entries.length>=VNET.entryCap)continue;
      const want=Math.min(VNET.entryCap-entries.length,Math.max(2,Math.min(VNET.maxPerPocket,Math.round(sizes[k]/VNET.cellsPerEntry)))),picks=[];
      for(const e of shuffle(byComp[k])){
        if(picks.length>=want)break;
        if(picks.every(p=>man(p.wr,p.wc,e.wr,e.wc)>=VNET.entrySpacing))picks.push(e);
      }
      if(picks.length<2)continue;                        // a pocket with a single entrance would be a dead end
      const Vk=new Set(),got=[];
      for(const e of picks){
        const id=e.wr*C+e.wc;
        if(!Vk.size){Vk.add(id);got.push(e);continue;}
        if(!Vk.has(id)){const p=route(id,x=>Vk.has(x),()=>false);if(!p)continue;p.forEach(x=>Vk.add(x));}
        got.push(e);
      }
      if(got.length<2)continue;
      // extra loops, so it is a network and not a tree: new routes between far apart parts of it that avoid the existing ducts
      const loops=Math.max(1,Math.min(VNET.maxLoops,Math.round(sizes[k]/VNET.cellsPerLoop)));
      for(let l=0;l<loops;l++){
        for(let t=0;t<VNET.loopTries;t++){
          const a=[...Vk],A=a[Math.floor(srand()*a.length)],B=a[Math.floor(srand()*a.length)];
          const d=man((A/C)|0,A%C,(B/C)|0,B%C);
          if(d<VNET.loopMinSep||d>VNET.loopMaxSep)continue;
          // a new duct keeps one block of wall between itself and the old ones (except where it joins at its two ends), so it reads as a separate hallway
          const touches=x=>{const r=(x/C)|0,c=x%C;for(const [dr,dc] of VDIRS){const n=(r+dr)*C+c+dc;if(n!==A&&n!==B&&Vk.has(n))return true;}return false;};
          const p=route(A,x=>x===B,x=>x!==B&&(Vk.has(x)||touches(x)));
          if(p&&p.length>=VNET.loopMinLen&&p.length<=VNET.loopMaxLen){p.forEach(x=>Vk.add(x));break;}
        }
      }
      Vk.forEach(x=>V.add(x));entries.push(...got);
    }
    // the gate: a duct from the nearest network to the wall of the hidden area, ending in an opening onto one of its edge platforms
    let gate=null;
    if(area){
      for(const gt of shuffle(area.gates.slice())){
        if(!wallOk(gt.or,gt.oc))continue;
        const o=gt.or*C+gt.oc,p=V.has(o)?[o]:route(o,x=>V.has(x),()=>false);
        if(!p)continue;
        const conn=p.filter(x=>!V.has(x));conn.push(gt.gr*C+gt.gc);
        gate={ir:gt.ir,ic:gt.ic,gr:gt.gr,gc:gt.gc,dr:gt.dr,dc:gt.dc,attach:p[0],conn};
        conn.forEach(x=>V.add(x));
        break;
      }
      if(!gate)return null;   // no network reaches it: this map is no good
    }
    const cells=[];
    for(const id of V){   // every vent cell is joined to each vent cell next to it
      const r=(id/C)|0,c=id%C;let m=0;
      for(const [dr,dc,b] of VDIRS)if(V.has((r+dr)*C+c+dc))m|=b;
      cells.push([r,c,m]);
    }
    const cm=new Map(cells.map(x=>[x[0]*C+x[1],x]));
    if(gate)cm.get(gate.gr*C+gate.gc)[2]|=VDIRS.find(d=>d[0]===-gate.dr&&d[1]===-gate.dc)[2];   // the gate cell opens onto the platform
    const ents=entries.map(e=>{   // the entrance cell also opens toward its floor cell
      const bit=VDIRS.find(d=>d[0]===-e.dr&&d[1]===-e.dc)[2];
      cm.get(e.wr*C+e.wc)[2]|=bit;
      return {wr:e.wr,wc:e.wc,fr:e.fr,fc:e.fc,dr:e.dr,dc:e.dc,bit};
    });
    return {cells,entries:ents,gate};
  }
  function tryGen(strict){
    const G=Array.from({length:R},()=>Array(C).fill('#'));
    const isRoom=Array.from({length:R},()=>Array(C).fill(false));
    const rooms=[];
    const place=(w,h,huge)=>{
      const x=rnd(1,C-1-w),y=rnd(1,R-1-h);
      if(rooms.some(o=>x<o.x+o.w+2&&x+w+2>o.x&&y<o.y+o.h+2&&y+h+2>o.y))return false;
      for(let r=y;r<y+h;r++)for(let c=x;c<x+w;c++){G[r][c]='.';isRoom[r][c]=true;}
      rooms.push({x,y,w,h,cx:x+(w>>1),cy:y+(h>>1),huge});
      return true;
    };
    // about 3 maps in 4 get one or two huge halls, placed first while there is still space for them
    let hugeN=srand()<.75?rnd(1,2):0;
    for(let t=0;t<300&&hugeN>0;t++)if(place(rnd(15,25),rnd(11,17),true))hugeN--;
    const nHuge=rooms.length;
    for(let t=0;t<1500&&rooms.length-nHuge<12;t++)place(rnd(3,8),rnd(3,6),false);
    // the spawn room (rooms[0]) should be a normal room, not the middle of a huge hall
    const si=rooms.findIndex(o=>!o.huge);
    if(si>0)[rooms[0],rooms[si]]=[rooms[si],rooms[0]];
    if(rooms.length<(strict?8:2))return null;
    // hallways: L-shaped, joining each room to its nearest already-linked room, plus a few extra loops
    const carve=(a,b)=>{
      const hz=(y,c0,c1)=>{for(let c=Math.min(c0,c1);c<=Math.max(c0,c1);c++)if(G[y][c]==='#')G[y][c]='.';};
      const vt=(x,r0,r1)=>{for(let r=Math.min(r0,r1);r<=Math.max(r0,r1);r++)if(G[r][x]==='#')G[r][x]='.';};
      if(srand()<.5){hz(a.cy,a.cx,b.cx);vt(b.cx,a.cy,b.cy);}else{vt(a.cx,a.cy,b.cy);hz(b.cy,a.cx,b.cx);}
    };
    const linked=[rooms[0]],rest=rooms.slice(1);
    while(rest.length){
      let bi=0,bj=0,bd=1e9;
      rest.forEach((a,i)=>linked.forEach((b,j)=>{const d=Math.abs(a.cx-b.cx)+Math.abs(a.cy-b.cy);if(d<bd){bd=d;bi=i;bj=j;}}));
      carve(rest[bi],linked[bj]);linked.push(rest.splice(bi,1)[0]);
    }
    for(let k=0;k<6;k++){const a=rooms[rnd(0,rooms.length-1)],b=rooms[rnd(0,rooms.length-1)];if(a!==b)carve(a,b);}
    const open=(r,c)=>r>=0&&c>=0&&r<R&&c<C&&G[r][c]!=='#';
    // doorways where a hallway meets a room
    const arches=[];
    for(let r=1;r<R-1;r++)for(let c=1;c<C-1;c++){
      if(G[r][c]!=='.'||isRoom[r][c])continue;
      const n=open(r-1,c),s=open(r+1,c),w=open(r,c-1),e=open(r,c+1);
      const nearRoom=isRoom[r-1][c]||isRoom[r+1][c]||isRoom[r][c-1]||isRoom[r][c+1];
      if(nearRoom&&((n&&s&&!w&&!e)||(w&&e&&!n&&!s)))arches.push([r,c]);
    }
    arches.forEach(([r,c])=>{G[r][c]='A';});
    // lamps: one per room, then a few along the halls (capped; every point light costs GPU time)
    const lamps=[];
    rooms.forEach(o=>{
      if(!o.huge){lamps.push([o.cx,o.cy]);return;}
      // huge halls get a grid of lamps about 8 cells apart so they are not one dark void
      const nx=Math.max(1,Math.round(o.w/8)),ny=Math.max(1,Math.round(o.h/8));
      for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)lamps.push([o.x+Math.floor((i+.5)*o.w/nx),o.y+Math.floor((j+.5)*o.h/ny)]);
    });
    const cor=[];
    for(let r=0;r<R;r++)for(let c=0;c<C;c++)if(G[r][c]==='.'&&!isRoom[r][c])cor.push([c,r]);
    for(let i=cor.length-1;i>0;i--){const j=Math.floor(srand()*(i+1));[cor[i],cor[j]]=[cor[j],cor[i]];}
    for(const [c,r] of cor){
      if(lamps.length>=24)break;
      if(lamps.every(l=>Math.abs(l[0]-c)+Math.abs(l[1]-r)>=7))lamps.push([c,r]);
    }
    // start in the first room
    const sr=rooms[0].cy,sc=rooms[0].cx;
    G[sr][sc]='S';
    // pillars in big rooms
    const lampSet=new Set(lamps.map(l=>l[1]*C+l[0]));
    rooms.forEach(o=>{
      if(o.w<5||o.h<5)return;
      const big=o.huge,st=big?4:2,o0=big?2:1;   // huge halls get a sparse grid of columns, not a pillar forest
      for(let r=o.y+o0;r<=o.y+o.h-1-o0;r+=st)for(let c=o.x+o0;c<=o.x+o.w-1-o0;c+=st)
        if(G[r][c]==='.'&&!lampSet.has(r*C+c))G[r][c]='P';
    });
    // exit: the farthest wall-backed floor cell from the start
    const dist=Array.from({length:R},()=>Array(C).fill(-1));
    const q=[[sr,sc]];dist[sr][sc]=0;
    for(let i=0;i<q.length;i++){
      const [r,c]=q[i];
      for(const [dr,dc] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const nr=r+dr,nc=c+dc;
        if(open(nr,nc)&&dist[nr][nc]<0){dist[nr][nc]=dist[r][c]+1;q.push([nr,nc]);}
      }
    }
    let best=null,bd=-1;
    for(let r=1;r<R-1;r++)for(let c=1;c<C-1;c++)
      if(G[r][c]==='.'&&G[r-1][c]==='#'&&dist[r][c]>bd){bd=dist[r][c];best=[r,c];}
    if(!best||(strict&&bd<30))return null;
    G[best[0]][best[1]]='E';
    // the hidden catwalk area needs a block of solid wall; ordinary lobbies (strict tries) always get one, the last-ditch tries go without
    let area=null;
    if(strict){area=pickArea(G);if(!area)return null;}
    // face the longest open direction at spawn
    const dirs=[[0,1,-Math.PI/2],[0,-1,Math.PI/2],[-1,0,0],[1,0,Math.PI]];
    let yaw=0,bl=-1;
    for(const [dr,dc,a] of dirs){
      let n=0,r=sr+dr,c=sc+dc;
      while(open(r,c)&&G[r][c]!=='P'){n++;r+=dr;c+=dc;}
      if(n>bl){bl=n;yaw=a;}
    }
    const vents=genVents(G,sr,sc,best,area);
    if(area&&!vents)return null;
    return {map:G.map(r=>r.join('')),start:{r:sr,c:sc},lamps,yaw,vents,area:area?{ir0:area.ir0,ic0:area.ic0,layout:area.layout}:null,rooms:rooms.map(o=>({x:o.x,y:o.y,w:o.w,h:o.h,huge:!!o.huge}))};
  }
  let g=null;
  for(let i=0;i<600&&!g;i++)g=tryGen(i<400);
  return g;
}
