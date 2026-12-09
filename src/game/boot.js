import { seededRandom } from './random.js';
import { generateLayout, R, C, VDIRS, A_NI, A_NJ } from './layout.js';
import { CHARS, charById } from '../characters/catalog.js';
import { VCORE } from '../audio/voice.js';
import { SFX_DATA } from '../audio/sounds.js';
import { SWITCH } from '../ui/switch.js';
import { CAT3D } from '../characters/cat.js';
import { FLY3D } from '../characters/fly.js';
import { makeTex } from './brick-texture.js';
import FACE_UP from '../../assets/images/face-up.png';
import FACE_JAW from '../../assets/images/face-jaw.png';

export function bootGame(NET){
const srand=seededRandom(NET.seed);

// ---------- procedural layout (new every load, Baldi's Basics style: rooms off connecting halls) ----------
// legend: # wall, . floor, P pillar, A low archway (doorway), S start, E exit
// ---------- difficulty (chosen by the host in the lobby settings) ----------
// fuses = fuse boxes to fix; vmul/vadd = the creature's patrol / hunt / investigate / chase speeds become speed*vmul+vadd (m/s);
// bonus = points added to the team score when someone escapes (hard only)
const DIFFS={
  easy:{fuses:3,vmul:.9,vadd:0,bonus:0},
  normal:{fuses:6,vmul:1,vadd:0,bonus:0},
  hard:{fuses:8,vmul:1,vadd:.1,bonus:10}
};
const DIFF_KEY=DIFFS[NET.difficulty]?NET.difficulty:'normal',DIFF=DIFFS[DIFF_KEY];
const CELL=4,H=4.2,NFUSE=DIFF.fuses;   // NFUSE = how many fuse boxes must be flipped to open the exit (set by the difficulty)
const rnd=(a,b)=>a+Math.floor(srand()*(b-a+1));
const GEN=generateLayout(srand);
const MAP=GEN.map;
let START=GEN.start;
const LAMPS=GEN.lamps;
const VENTS=GEN.vents;
const VMASK=new Uint8Array(R*C),VENTRY=new Int16Array(R*C).fill(-1),VOPEN=VENTS.entries.map(()=>false);
VENTS.cells.forEach(([r,c,m])=>{VMASK[r*C+c]=m;});
VENTS.entries.forEach((e,i)=>{VENTRY[e.wr*C+e.wc]=i;});
const VFLOOR=new Set(VENTS.entries.map(e=>e.fr*C+e.fc));   // floor cells in front of a vent (fuse boxes keep clear of them)
const VHW=.9,VH=1.3;                                         // duct half width and height; the wall opening is the same size

// ---------- the hidden catwalk area: where things are. Its cells are all walls in MAP (so the creature never goes in), and only the player's collision knows about the decks ----------
const AREA=GEN.area||null;
const ACW=1.25;   // half the width of a catwalk (m)
function aCell(x,z){   // [row, col, dx, dz] of the area cell a point is in, or null when it is outside the area
  if(!AREA)return null;
  const c=Math.round(x/CELL),r=Math.round(z/CELL),i=r-AREA.ir0,j=c-AREA.ic0;
  if(i<0||j<0||i>=A_NI||j>=A_NJ)return null;
  return [i,j,x-c*CELL,z-r*CELL];
}
const aType=(i,j)=>(i<0||j<0||i>=A_NI||j>=A_NJ)?'#':AREA.layout[i][j];
const aLink=(i,j)=>{const t=aType(i,j);return t==='c'||t==='P';};
function onDeck(q){   // is this point (from aCell) standing on a catwalk or platform?
  const t=AREA.layout[q[0]][q[1]],ax=Math.abs(q[2]),az=Math.abs(q[3]);
  if(t==='P')return true;
  if(t!=='c')return false;
  if(ax<ACW&&az<ACW)return true;
  if(ax<ACW)return q[3]<0?aLink(q[0]-1,q[1]):aLink(q[0]+1,q[1]);
  if(az<ACW)return q[2]<0?aLink(q[0],q[1]-1):aLink(q[0],q[1]+1);
  return false;
}
const areaOpen=(x,z)=>{const q=aCell(x,z);return !!q&&AREA.layout[q[0]][q[1]]!=='#';};   // open air inside the area (decks and the drop beside them)

// ---------- mirror site: the nearest clear wall from the spawn point; you start the game facing it ----------
const MS=(function(){
  const sr=START.r,sc=START.c;
  const dirs=[[0,1,-Math.PI/2],[0,-1,Math.PI/2],[-1,0,0],[1,0,Math.PI]];
  let best=null;
  for(const [dr,dc,yaw] of dirs){
    let n=0,r=sr,c=sc,clear=true;
    for(;;){
      const nr=r+dr,nc=c+dc;
      if(nr<0||nc<0||nr>=R||nc>=C||MAP[nr][nc]==='#')break;
      r=nr;c=nc;n++;
      if(MAP[r][c]==='P')clear=false;
    }
    const o={dr,dc,yaw,n,clear,face:(n+1)*CELL-CELL/2};
    if(!best||(o.clear&&!best.clear)||(o.clear===best.clear&&o.n<best.n))best=o;
  }
  return best;
})();
GEN.yaw=MS.yaw;
const SPAWN_MIRROR=false;   // set to true to put the mirror back at the spawn (all of its code below is kept intact)

const canvas=NET.canvas||document.getElementById('view');
const renderer=new THREE.WebGLRenderer({canvas,antialias:false});
renderer.setPixelRatio(1);
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene();
{const _add=scene.add.bind(scene);   // every opaque lit mesh added to the scene casts and receives shadows
scene.add=function(...a){for(const o of a)if(o.traverse)o.traverse(m=>{if(!m.isMesh||!m.material)return;const mt=Array.isArray(m.material)?m.material[0]:m.material;if(mt.isMeshStandardMaterial&&!mt.transparent){m.castShadow=true;m.receiveShadow=true;}});return _add(...a);};}
const HAZE=0x101214;                                     // cold murk: blue-black
scene.background=new THREE.Color(HAZE);
scene.fog=new THREE.FogExp2(HAZE,.05);
const camera=new THREE.PerspectiveCamera(72,1,.2,80);
scene.add(camera);

// ---------- flashlight (child of camera; intensity toggled to avoid shader recompiles) ----------
const FL_ON=2.4;   // flashlight strength (was 3, 3.5, then 5, originally 3.2); the map is dark enough that this is your main light
const flash=new THREE.SpotLight(0xffb050,FL_ON,40,Math.PI/7,.45,1.4);
flash.position.set(.15,-.12,0);
flash.castShadow=true;flash.shadow.mapSize.set(1024,1024);flash.shadow.camera.near=.3;flash.shadow.camera.far=40;flash.shadow.bias=-.0006;flash.shadow.normalBias=.03;
camera.add(flash);
flash.target.position.set(0,0,-5);
camera.add(flash.target);
let flashOn=true;

// ---------- materials ----------
// cold concrete palette: blue-grey brick, dark teal slime low on the walls, faint rust at the pipe joints; only the lamps are warm
const TAU=Math.PI*2,lerp3=(a,b,k)=>[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k];
const wallTex=makeTex({rows:10,cols:6,base:105,stagger:1,stains:14,grime:true,
  tint:(u,v)=>lerp3([.95,.95,.95],[.94,.94,.94],.5+.5*Math.sin(TAU*2*u+4*v)),          // cool blue-grey concrete, barely any variation in hue
  over:(g,S)=>{
    const wl=x=>S*.8+5*Math.sin(TAU*3*x/S)+2*Math.sin(TAU*7*x/S);                  // wavy waterline (tiles across wall segments)
    // rust runs from the pipe joints
    for(let i=0;i<9;i++){
      const x=Math.random()*S,y=S*(.04+Math.random()*.3),l=S*(.2+Math.random()*.35),w=2+Math.random()*6;
      const gr=g.createLinearGradient(0,y,0,y+l);gr.addColorStop(0,'rgba(150,84,36,0)');gr.addColorStop(.15,'rgba(130,76,44,.16)');gr.addColorStop(1,'rgba(110,60,28,0)');
      g.fillStyle=gr;g.fillRect(x,y,w,l);
    }
    // slime: dull olive-brown band that thickens towards the floor, with a faint scum line on top
    for(let x=0;x<S;x+=2){
      const y0=wl(x),gr=g.createLinearGradient(0,y0,0,S);
      gr.addColorStop(0,'rgba(36,36,36,.45)');gr.addColorStop(1,'rgba(16,16,16,.78)');
      g.fillStyle=gr;g.fillRect(x,y0,2,S-y0);
      g.fillStyle='rgba(120,120,120,.2)';g.fillRect(x,y0-3,2,4);
    }
    // wet streaks climbing out of the slime
    for(let i=0;i<22;i++){const x=Math.random()*S,l=10+Math.random()*50,y=wl(x);g.fillStyle='rgba(14,14,14,.3)';g.fillRect(x,y-l,1+Math.random()*3,l);}
  }});
const floorTex=makeTex({rows:8,cols:8,base:85,stagger:0,stains:0,grime:false,
  tint:()=>[.86,.90,.95],
  over:(g,S)=>{
    for(let i=0;i<26;i++){g.fillStyle='rgba(12,16,18,'+(.2+Math.random()*.3)+')';g.beginPath();g.arc(Math.random()*S,Math.random()*S,6+Math.random()*26,0,7);g.fill();}   // wet sludge patches
    for(let i=0;i<10;i++){g.fillStyle='rgba(44,62,64,.2)';g.beginPath();g.arc(Math.random()*S,Math.random()*S,4+Math.random()*12,0,7);g.fill();}                       // brown muck
  }});
const ceilTex=makeTex({rows:8,cols:8,base:70,stagger:1,stains:4,grime:false,
  tint:()=>[.82,.86,.91],
  over:(g,S)=>{
    for(let i=0;i<34;i++){const x=Math.random()*S,y=Math.random()*S*.8,l=20+Math.random()*90;g.fillStyle='rgba(14,19,22,.3)';g.fillRect(x,y,1+Math.random()*4,l);}                  // damp drip streaks
    for(let i=0;i<12;i++){g.fillStyle='rgba(165,180,190,.09)';g.beginPath();g.arc(Math.random()*S,Math.random()*S,6+Math.random()*20,0,7);g.fill();}                       // pale crust
  }});
floorTex.repeat.set(C*CELL/4,R*CELL/4);
const mk=t=>new THREE.MeshStandardMaterial({map:t,bumpMap:t.bumpTex||t,bumpScale:.8,roughness:1,metalness:0});
const wallMat=mk(wallTex);

// ---------- build ----------
const box=new THREE.BoxGeometry(CELL,H,CELL);
// ---------- the flooded room: the biggest ordinary room gets a sunken, bowl-shaped floor that holds waist-deep water ----------
// The floor climbs back to normal height at every wall and doorway, so there are no steps and nothing else in the map has to change.
// The water surface is one flat sheet at WL, so the shallow rim stays dry and the middle is deep.
const FD=1.2,WL=-.3,RAMP=5.5,WADE_SLOW=.35;   // how far the floor dips, height of the water surface, width of the sloping rim, how much deep water slows walking (0 = not at all)
const sm01=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
const FLOOD=(function(){
  let best=null;
  (GEN.rooms||[]).forEach(o=>{
    if(o.huge)return;
    for(let r=o.y;r<o.y+o.h;r++)for(let c=o.x;c<o.x+o.w;c++){const ch=MAP[r][c];if(ch==='S'||ch==='E')return;}   // never the spawn room or the room with the exit
    if(!best||o.w*o.h>best.w*best.h)best=o;
  });
  if(!best)return null;
  return{x0:best.x*CELL-CELL/2,x1:(best.x+best.w)*CELL-CELL/2,z0:best.y*CELL-CELL/2,z1:(best.y+best.h)*CELL-CELL/2};
})();
const floorY=(x,z)=>{if(AREA){const q=aCell(x,z);if(q&&AREA.layout[q[0]][q[1]]!=='#'&&!onDeck(q))return -40;}   // no floor in the hidden area: anything that falls off a catwalk keeps going
  if(!FLOOD)return 0;const d=Math.min(x-FLOOD.x0,FLOOD.x1-x,z-FLOOD.z0,FLOOD.z1-z);return d<=0?0:-FD*sm01(0,RAMP,d);};   // ground height under a point
const inFlood=(x,z)=>!!FLOOD&&x>FLOOD.x0&&x<FLOOD.x1&&z>FLOOD.z0&&z<FLOOD.z1;
const wade=(x,z)=>1-WADE_SLOW*Math.min(1,Math.max(0,(WL-floorY(x,z))/.9));   // 1 on dry ground, slower the deeper you wade
const colG=new THREE.BoxGeometry(1.4,FD,1.4);
const pillarG=new THREE.BoxGeometry(1.4,H,1.4),capG=new THREE.BoxGeometry(2,.35,2);
const lintelG=new THREE.BoxGeometry(CELL,1.3,CELL);
const pipeG=new THREE.CylinderGeometry(.14,.14,CELL,8),clampG=new THREE.CylinderGeometry(.19,.19,.1,8);
const pipeMat=new THREE.MeshStandardMaterial({color:0xb0703f,roughness:.6,metalness:.1});
function add(g,m,x,y,z){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);scene.add(o);return o;}
const at=(r,c)=>(r>=0&&c>=0&&r<R&&c<C)?MAP[r][c]:'#';
// geometry of the ducts, and of the wall faces that replace the blocks of vent cells, as plain arrays so each can be merged into one mesh
function ventBuffers(){
  const S=1.6,YF=.01,HW=VHW,Y1=VH,DIRS=[[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]];   // dx, dz, bit
  const D={p:[],n:[],u:[]},F={p:[],n:[],u:[]};
  const quad=(B,px,py,pz,ux,uy,uz,vx,vy,vz,nx,ny,nz,su,sv,u0,v0)=>{   // corner + two edge vectors; winding is chosen to match the normal
    u0=u0||0;v0=v0||0;
    const A=[px,py,pz,u0,v0],Bq=[px+ux,py+uy,pz+uz,u0+su,v0],Cq=[px+ux+vx,py+uy+vy,pz+uz+vz,u0+su,v0+sv],Dq=[px+vx,py+vy,pz+vz,u0,v0+sv];
    const cx=uy*vz-uz*vy,cy=uz*vx-ux*vz,cz=ux*vy-uy*vx;
    const tri=(cx*nx+cy*ny+cz*nz)<0?[A,Dq,Cq,A,Cq,Bq]:[A,Bq,Cq,A,Cq,Dq];
    for(const v of tri){B.p.push(v[0],v[1],v[2]);B.n.push(nx,ny,nz);B.u.push(v[3],v[4]);}
  };
  const sq=(x0,z0,x1,z1)=>{   // a floor and a ceiling patch
    quad(D,x0,YF,z0,x1-x0,0,0,0,0,z1-z0,0,1,0,(x1-x0)/S,(z1-z0)/S);
    quad(D,x0,Y1,z0,x1-x0,0,0,0,0,z1-z0,0,-1,0,(x1-x0)/S,(z1-z0)/S);
  };
  const half=CELL/2,L=half-HW;
  VENTS.cells.forEach(([r,c,m])=>{
    const cx=c*CELL,cz=r*CELL;
    sq(cx-HW,cz-HW,cx+HW,cz+HW);                                  // the junction in the middle of the cell
    for(const [dx,dz,b] of DIRS){
      const px=-dz,pz=dx;                                         // sideways, across the duct
      if(m&b){                                                    // an arm out to the cell edge (a neighbouring duct, or a wall opening)
        const ax=cx+dx*HW,bx=cx+dx*half,az=cz+dz*HW,bz=cz+dz*half;
        sq(dx?Math.min(ax,bx):cx-HW,dz?Math.min(az,bz):cz-HW,dx?Math.max(ax,bx):cx+HW,dz?Math.max(az,bz):cz+HW);
        for(const sg of [1,-1])quad(D,cx+dx*HW+px*HW*sg,YF,cz+dz*HW+pz*HW*sg,dx*L,0,dz*L,0,Y1-YF,0,-px*sg,0,-pz*sg,L/S,(Y1-YF)/S);
      }else quad(D,cx+dx*HW-px*HW,YF,cz+dz*HW-pz*HW,px*2*HW,0,pz*2*HW,0,Y1-YF,0,-dx,0,-dz,2*HW/S,(Y1-YF)/S);   // a dead end: a cap
      if(at(r+dz,c+dx)==='#')continue;                            // the wall face looking into a room (the cell has no block of its own)
      const e=VENTRY[r*C+c],hole=e>=0&&VENTS.entries[e].bit===b;
      const face=(t0,t1,y0,y1)=>quad(F,cx+dx*half+px*t0,y0,cz+dz*half+pz*t0,px*(t1-t0),0,pz*(t1-t0),0,y1-y0,0,dx,0,dz,(t1-t0)/CELL,(y1-y0)/H,(t0+half)/CELL,y0/H);
      if(hole){face(-half,-HW,0,H);face(HW,half,0,H);face(-HW,HW,Y1,H);}   // a real opening, the same size as the duct
      else face(-half,half,0,H);
    }
  });
  return {D,F};
}
const VENT=(function(){
  const {D,F}=ventBuffers();
  const canvasTex=(w,h,fn)=>{const c=document.createElement('canvas');c.width=w;c.height=h;fn(c.getContext('2d'),w,h);const t=new THREE.CanvasTexture(c);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;return t;};
  const grain=(g,w,h,n)=>{for(let i=0;i<n;i++){g.fillStyle=Math.random()<.5?'rgba(0,0,0,.3)':'rgba(255,255,255,.13)';g.fillRect(Math.random()*w|0,Math.random()*h|0,1,1);}};
  const ductTex=canvasTex(128,128,(g,w,h)=>{   // black horizontal slats, each with a thin pale edge along its top
    g.fillStyle='#0b0b0b';g.fillRect(0,0,w,h);
    for(let y=0;y<h;y+=8){
      g.fillStyle='#5a5a5a';g.fillRect(0,y,w,1);       // the lit top edge
      g.fillStyle='#2a2a2a';g.fillRect(0,y+1,w,1);
      g.fillStyle='#191919';g.fillRect(0,y+2,w,1);
      g.fillStyle='#101010';g.fillRect(0,y+3,w,2);
      g.fillStyle='#080808';g.fillRect(0,y+5,w,3);     // the shadowed underside
    }
    for(let i=0;i<300;i++){                            // fine horizontal grain, a little lighter or darker
      const y=Math.random()*h|0,x=Math.random()*w|0,l=6+Math.random()*34|0;
      g.fillStyle=Math.random()<.5?'rgba(255,255,255,.07)':'rgba(0,0,0,.35)';g.fillRect(x,y,l,1);
    }
    for(let i=0;i<40;i++){                             // the pale edge is not perfectly even
      const y=(Math.random()*(h/8)|0)*8,x=Math.random()*w|0,l=4+Math.random()*24|0;
      g.fillStyle='rgba(0,0,0,.45)';g.fillRect(x,y,l,1);
    }
  });
  ductTex.wrapS=ductTex.wrapT=THREE.RepeatWrapping;
  const grilleTex=canvasTex(128,96,(g,w,h)=>{   // slatted grate over a black hole
    g.fillStyle='#141414';g.fillRect(0,0,w,h);
    for(let y=12;y<h-10;y+=10){g.fillStyle='#8c887f';g.fillRect(8,y,w-16,6);g.fillStyle='#4f4c46';g.fillRect(8,y+4,w-16,2);}
    grain(g,w,h,500);
    g.strokeStyle='#9b968c';g.lineWidth=4;g.strokeRect(2,2,w-4,h-4);
    g.fillStyle='#b9b4a9';[[8,8],[w-12,8],[8,h-12],[w-12,h-12]].forEach(p=>g.fillRect(p[0],p[1],4,4));
  });
  const ductMat=mk(ductTex);ductMat.side=THREE.DoubleSide;
  const coverMat=new THREE.MeshStandardMaterial({map:grilleTex,roughness:.8,metalness:.2});
  const geo=B=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(B.p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(B.n,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(B.u,2));return g;};
  if(D.p.length){scene.add(new THREE.Mesh(geo(D),ductMat));scene.add(new THREE.Mesh(geo(F),wallMat));}
  // the covers: a grate hinged along its bottom edge, so when it is ripped off it drops forward onto the floor
  const covers=VENTS.entries.map(e=>{
    const nx=-e.dc,nz=-e.dr,fx=e.fc*CELL+e.dc*CELL/2,fz=e.fr*CELL+e.dr*CELL/2;   // nx,nz: out of the wall, into the room; fx,fz: middle of the wall face
    const g=new THREE.Group();g.rotation.order='YXZ';
    g.position.set(fx+nx*.06,0,fz+nz*.06);g.rotation.y=Math.atan2(nx,nz);
    const m=new THREE.Mesh(new THREE.BoxGeometry(2*VHW+.1,VH+.05,.08),coverMat);
    m.position.set(0,(VH+.05)/2,.04);g.add(m);scene.add(g);
    return {g,t:-1,fx,fz,nx,nz};
  });
  let inside=false;
  const pose=(cv,t)=>{   // t = seconds since it was ripped off: falls forward, one small bounce, then lies flat
    const a=t<.45?Math.PI/2*(t/.45)*(t/.45):t<.75?Math.PI/2-.14*Math.sin(Math.PI*(t-.45)/.3):Math.PI/2;
    cv.g.rotation.x=a;cv.g.position.y=.085*Math.sin(a);
  };
  return{
    rip(i,instant){   // returns true if this call took the cover off
      if(VOPEN[i])return false;
      VOPEN[i]=true;covers[i].t=instant?9:0;
      if(instant)pose(covers[i],9);
      return true;
    },
    tick(dt){for(const cv of covers)if(cv.t>=0&&cv.t<.8){cv.t+=dt;pose(cv,Math.min(cv.t,.8));}},
    get inside(){return inside;},   // after near(): true if that cover is the one you are looking at from inside the duct
    near(px,pz,yaw){  // the closest cover that is still on, in front of you and within reach, from the room or from inside the duct (or -1)
      const fx=-Math.sin(yaw),fz=-Math.cos(yaw);let best=-1,bd=2.8;
      covers.forEach((cv,i)=>{
        if(VOPEN[i])return;
        const dx=cv.fx-px,dz=cv.fz-pz,d=Math.hypot(dx,dz),side=dx*cv.nx+dz*cv.nz;   // side < 0: you are on the room side of the wall face
        if(d<bd&&Math.abs(side)>.3&&(dx*fx+dz*fz)/d>.45){bd=d;best=i;inside=side>0;}
      });
      return best;
    }
  };
})();
const WSILL=new THREE.BoxGeometry(CELL,.9,CELL),WLINT=new THREE.BoxGeometry(CELL,H-2.7,CELL),WJX=new THREE.BoxGeometry(.8,1.8,CELL),WJZ=new THREE.BoxGeometry(CELL,1.8,.8);
for(let r=0;r<R;r++)for(let c=0;c<C;c++){
  const ch=MAP[r][c],x=c*CELL,z=r*CELL;
  if(ch==='#'){
    if(VMASK[r*C+c])continue;   // vent cells are built by VENT (their wall faces have openings in them)
    // skip walls buried inside solid rock
    let edge=false;
    for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++)if(at(r+dr,c+dc)!=='#')edge=true;
    if(edge)add(box,wallMat,x,H/2,z);
    continue;
  }
  if(ch==='S')START={r,c};
  if(ch==='P'){add(pillarG,wallMat,x,H/2,z);add(capG,wallMat,x,H-.17,z);add(capG,wallMat,x,.17,z);if(inFlood(x,z)){add(colG,wallMat,x,-FD/2,z);add(capG,wallMat,x,-FD+.17,z);}}
  if(ch==='A')add(lintelG,wallMat,x,H-.65,z);
  // ceiling pipes along corridors
  const n=at(r-1,c)==='#',s=at(r+1,c)==='#',w=at(r,c-1)==='#',e=at(r,c+1)==='#';
  // wall-mounted pipe along each straight hall: one side per hall, with a clamp ring on every cell
  if(ch!=='A'&&ch!=='P'){
    if(w&&e&&!n&&!s){const sd=c%2?-1:1,o=add(pipeG,pipeMat,x+sd*(CELL/2-.22),2.3,z);o.rotation.x=Math.PI/2;add(clampG,pipeMat,x+sd*(CELL/2-.22),2.3,z).rotation.x=Math.PI/2;}
    if(n&&s&&!w&&!e){const sd=r%2?-1:1,o=add(pipeG,pipeMat,x,2.3,z+sd*(CELL/2-.22));o.rotation.z=Math.PI/2;add(clampG,pipeMat,x,2.3,z+sd*(CELL/2-.22)).rotation.z=Math.PI/2;}
  }
}
const cx=(C-1)*CELL/2,cz=(R-1)*CELL/2;
const floorMat=mk(floorTex);floorMat.roughness=.85;   // a little shine, so the lamps show in the floor
const floor=new THREE.Mesh(new THREE.PlaneGeometry(C*CELL,R*CELL),floorMat);
floor.rotation.x=-Math.PI/2;floor.position.set(cx,0,cz);
scene.add(floor);
{   // the flat floor is cut away over the flooded room (just inside its edge) and over the hidden area (no floor there at all)
  const Z4=()=>new THREE.Vector4(0,0,0,0);
  const H1=FLOOD?new THREE.Vector4(FLOOD.x0+.04,FLOOD.z0+.04,FLOOD.x1-.04,FLOOD.z1-.04):Z4();
  const H2=AREA?new THREE.Vector4(AREA.ic0*CELL-CELL/2-.05,AREA.ir0*CELL-CELL/2-.05,(AREA.ic0+A_NJ)*CELL-CELL/2+.05,(AREA.ir0+A_NI)*CELL-CELL/2+.05):Z4();
  if(FLOOD||AREA){
    floorMat.customProgramCacheKey=()=>'floorhole2';
    floorMat.onBeforeCompile=s=>{
      s.uniforms.uHole={value:H1};s.uniforms.uHole2={value:H2};
      s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vWP;').replace('#include <begin_vertex>','#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
      s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vWP;uniform vec4 uHole;uniform vec4 uHole2;').replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif(vWP.x>uHole.x&&vWP.x<uHole.z&&vWP.z>uHole.y&&vWP.z<uHole.w)discard;\nif(vWP.x>uHole2.x&&vWP.x<uHole2.z&&vWP.z>uHole2.y&&vWP.z<uHole2.w)discard;');
    };
  }
}
if(FLOOD){
  // a grid mesh that follows floorY() fills the hole in the flat floor over the flooded room (just inside its edge), and a grid mesh that follows floorY() fills the hole
  const nx=Math.max(1,Math.round((FLOOD.x1-FLOOD.x0)/.5)),nz=Math.max(1,Math.round((FLOOD.z1-FLOOD.z0)/.5)),pos=[],uv=[],idx=[];
  for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++){
    const x=FLOOD.x0+(FLOOD.x1-FLOOD.x0)*i/nx,z=FLOOD.z0+(FLOOD.z1-FLOOD.z0)*j/nz;
    pos.push(x,floorY(x,z)-.004,z);uv.push((x+CELL/2)/(C*CELL),1-(z+CELL/2)/(R*CELL));   // same texture mapping as the flat floor
  }
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const a=j*(nx+1)+i,b=a+1,c=a+nx+1,d=c+1;idx.push(a,c,b,b,c,d);}
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();
  const bm=mk(floorTex);bm.color.setRGB(.6,.66,.64);   // wetter, darker than the dry floor
  scene.add(new THREE.Mesh(g,bm));
}
// ---------- the hidden area: rooms with no floor and no ceiling, just metal grated catwalks over the dark ----------
// The walls run far up and far down into the murk (they fade out with height), the decks are the only thing to stand on, and every exposed edge has a railing.
const AREAGEO=(function(){
  if(!AREA)return null;
  const hc=CELL/2,YB=-40,YT=40,DIRS=[[-1,0],[0,1],[1,0],[0,-1]];
  const x0=AREA.ic0*CELL-hc,z0=AREA.ir0*CELL-hc;                       // north west corner of the area
  const cxj=j=>(AREA.ic0+j)*CELL,czi=i=>(AREA.ir0+i)*CELL;
  const mkB=()=>({p:[],n:[],u:[],c:[]});
  const Wl=mkB(),Gr=mkB(),Fr=mkB();                                    // walls (vertex shaded), grating, frame
  const toGeo=B=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(B.p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(B.n,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(B.u,2));g.setAttribute('color',new THREE.Float32BufferAttribute(B.c,3));return g;};
  const quad=(B,pts,n,uvs,cols)=>{   // four corners going round, the normal they face, and optionally a brightness per corner
    const a=pts[0],b=pts[1],d=pts[3];
    const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=d[0]-a[0],vy=d[1]-a[1],vz=d[2]-a[2];
    const dot=(uy*vz-uz*vy)*n[0]+(uz*vx-ux*vz)*n[1]+(ux*vy-uy*vx)*n[2];
    for(const k of(dot>=0?[0,1,2,0,2,3]:[0,2,1,0,3,2])){B.p.push(pts[k][0],pts[k][1],pts[k][2]);B.n.push(n[0],n[1],n[2]);B.u.push(uvs[k][0],uvs[k][1]);const v=cols?cols[k]:1;B.c.push(v,v,v);}
  };
  const box=(B,ax,ay,az,bx,by,bz)=>{
    const f=(pts,n)=>quad(B,pts,n,[[0,0],[1,0],[1,1],[0,1]]);
    f([[ax,by,az],[bx,by,az],[bx,by,bz],[ax,by,bz]],[0,1,0]);f([[ax,ay,az],[bx,ay,az],[bx,ay,bz],[ax,ay,bz]],[0,-1,0]);
    f([[ax,ay,bz],[bx,ay,bz],[bx,by,bz],[ax,by,bz]],[0,0,1]);f([[ax,ay,az],[bx,ay,az],[bx,by,az],[ax,by,az]],[0,0,-1]);
    f([[bx,ay,az],[bx,ay,bz],[bx,by,bz],[bx,by,az]],[1,0,0]);f([[ax,ay,az],[ax,ay,bz],[ax,by,bz],[ax,by,az]],[-1,0,0]);
  };
  // ---- walls: every face that looks into the open air. Brightness fades with height, and into the depths, so there is no visible top or bottom ----
  const KY=[-40,-10,-3,0,3,8,16,40],KS=[0,.08,.35,.9,1,.65,.18,0];
  const shade=y=>{for(let k=0;k<KY.length-1;k++)if(y<=KY[k+1])return KS[k]+(KS[k+1]-KS[k])*(y-KY[k])/(KY[k+1]-KY[k]);return 0;};
  const strip=(ex,ez,ux,uz,nx,nz,t0,t1,y0,y1)=>{   // a piece of wall: middle of its base (ex,ez), running along (ux,uz) from t0 to t1, facing (nx,nz)
    const ys=[y0];for(const k of KY)if(k>y0&&k<y1)ys.push(k);ys.push(y1);
    const P=(t,y)=>[ex+ux*t,y,ez+uz*t],U=t=>(ux?ex+t:ez+t)/CELL;
    for(let k=0;k<ys.length-1;k++){
      const ya=ys[k],yb=ys[k+1],sa=shade(ya),sb=shade(yb);
      quad(Wl,[P(t0,ya),P(t1,ya),P(t1,yb),P(t0,yb)],[nx,0,nz],[[U(t0),ya/H],[U(t1),ya/H],[U(t1),yb/H],[U(t0),yb/H]],[sa,sa,sb,sb]);
    }
  };
  const G=VENTS.gate;
  for(let i=0;i<A_NI;i++)for(let j=0;j<A_NJ;j++){
    if(AREA.layout[i][j]==='#')continue;
    for(const[di,dj]of DIRS){
      if(aType(i+di,j+dj)!=='#')continue;
      const ex=cxj(j)+dj*hc,ez=czi(i)+di*hc,ux=di?1:0,uz=di?0:1,nx=-dj,nz=-di;
      if(G&&G.ir===i&&G.ic===j&&G.dr===di&&G.dc===dj){   // where the duct comes out: a hole the size of the duct
        strip(ex,ez,ux,uz,nx,nz,-hc,-VHW,YB,YT);strip(ex,ez,ux,uz,nx,nz,VHW,hc,YB,YT);
        strip(ex,ez,ux,uz,nx,nz,-VHW,VHW,YB,0);strip(ex,ez,ux,uz,nx,nz,-VHW,VHW,VH,YT);
      }else strip(ex,ez,ux,uz,nx,nz,-hc,hc,YB,YT);
    }
  }
  // ---- decks: sampled on a fine grid from the very same test the player's collision uses, so what you see is what you can stand on ----
  const S=.25,NX=A_NJ*CELL/S,NZ=A_NI*CELL/S,deck=new Uint8Array(NX*NZ);
  for(let iz=0;iz<NZ;iz++)for(let ix=0;ix<NX;ix++){const q=aCell(x0+(ix+.5)*S,z0+(iz+.5)*S);deck[iz*NX+ix]=q&&onDeck(q)?1:0;}
  const isD=(ix,iz)=>ix>=0&&iz>=0&&ix<NX&&iz<NZ&&deck[iz*NX+ix]===1;
  const isWall=(ix,iz)=>{const q=aCell(x0+(ix+.5)*S,z0+(iz+.5)*S);return !q||AREA.layout[q[0]][q[1]]==='#';};
  for(let iz=0;iz<NZ;iz++){
    let ix=0;
    while(ix<NX){
      if(!deck[iz*NX+ix]){ix++;continue;}
      let e=ix;while(e<NX&&deck[iz*NX+e])e++;
      const xa=x0+ix*S,xb=x0+e*S,za=z0+iz*S,zb=za+S;
      quad(Gr,[[xa,0,za],[xb,0,za],[xb,0,zb],[xa,0,zb]],[0,1,0],[[xa,za],[xb,za],[xb,zb],[xa,zb]]);
      ix=e;
    }
  }
  // ---- exposed edges (deck next to open air, but not next to a wall): a girder along the edge and a railing on top ----
  const segs=[];
  for(let k=0;k<=NZ;k++)for(const sd of[-1,1]){   // edges running along x, on the line between row k-1 and row k
    let run=-1;
    for(let ix=0;ix<=NX;ix++){
      let on=false;
      if(ix<NX){const dk=sd<0?k:k-1,ok=sd<0?k-1:k;on=isD(ix,dk)&&!isD(ix,ok)&&!isWall(ix,ok);}
      if(on&&run<0)run=ix;
      if(!on&&run>=0){segs.push([x0+run*S,z0+k*S,x0+ix*S,z0+k*S]);run=-1;}
    }
  }
  for(let k=0;k<=NX;k++)for(const sd of[-1,1]){   // edges running along z, on the line between column k-1 and column k
    let run=-1;
    for(let iz=0;iz<=NZ;iz++){
      let on=false;
      if(iz<NZ){const dk=sd<0?k:k-1,ok=sd<0?k-1:k;on=isD(dk,iz)&&!isD(ok,iz)&&!isWall(ok,iz);}
      if(on&&run<0)run=iz;
      if(!on&&run>=0){segs.push([x0+k*S,z0+run*S,x0+k*S,z0+iz*S]);run=-1;}
    }
  }
  for(const[xa,za,xb,zb]of segs){
    const alongX=za===zb,len=alongX?xb-xa:zb-za,th=.03;
    const bx=(a,ya,b,yb)=>alongX?box(Fr,xa,ya,za-b,xb,yb,za+b):box(Fr,xa-b,ya,za,xa+b,yb,zb);
    bx(0,-.2,.05,.02);                                  // girder
    bx(0,1,th,1.06);bx(0,.5,th,.54);                    // top rail and middle rail
    const n=Math.max(1,Math.ceil(len/1.5));
    for(let k=0;k<=n;k++){const t=k/n,px=alongX?xa+(xb-xa)*t:xa,pz=alongX?za:za+(zb-za)*t;box(Fr,px-.035,0,pz-.035,px+.035,1.06,pz+.035);}   // posts
  }
  // ---- supports: a thick column under every platform and junction, running down out of sight ----
  const lamps=[];
  for(let i=0;i<A_NI;i++)for(let j=0;j<A_NJ;j++){
    const t=AREA.layout[i][j];if(t!=='P'&&t!=='c')continue;
    let n=0;for(const[di,dj]of DIRS)if(aLink(i+di,j+dj))n++;
    if(t==='P'||n>=3){const x=cxj(j),z=czi(i);box(Fr,x-.18,YB,z-.18,x+.18,-.2,z+.18);box(Fr,x-.7,-.28,z-.05,x+.7,-.2,z+.05);box(Fr,x-.05,-.28,z-.7,x+.05,-.2,z+.7);}
  }
  // ---- hanging lamps: one over the middle of each room, on a cable that goes up into the dark ----
  for(const j of[1,5,9]){const x=cxj(j),z=czi(3);lamps.push([x,z]);box(Fr,x-.02,4.5,z-.02,x+.02,YT,z+.02);}
  // ---- materials ----
  const wm=wallMat.clone();wm.vertexColors=true;
  scene.add(new THREE.Mesh(toGeo(Wl),wm));
  const gTex=(()=>{
    const c=document.createElement('canvas');c.width=c.height=32;const g=c.getContext('2d');
    g.fillStyle='#9aa0a4';for(let k=0;k<32;k+=8){g.fillRect(0,k,32,3);g.fillRect(k,0,3,32);}   // bars, with gaps between them you can see through
    g.fillStyle='#575c60';for(let k=0;k<32;k+=8){g.fillRect(0,k+3,32,1);g.fillRect(k+3,0,1,32);}
    const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;return t;
  })();
  const gm=new THREE.Mesh(toGeo(Gr),new THREE.MeshStandardMaterial({map:gTex,alphaTest:.5,side:THREE.DoubleSide,color:0x8a9094,metalness:.5,roughness:.55}));
  scene.add(gm);gm.castShadow=false;
  scene.add(new THREE.Mesh(toGeo(Fr),new THREE.MeshStandardMaterial({color:0x2b2f32,metalness:.6,roughness:.55})));
  return{lamps};
})();
// ---------- arched ceiling: the roof curves down to meet every wall like a brick tunnel, and stays at full height 2m from any wall ----------
// height depends only on the distance to the nearest wall block, so halls become barrel vaults, corners round off and big rooms keep a flat crown
const SPRING=2.7;                                                   // height where the arch meets the wall
const skipWall=new Set();                                           // wall blocks the arch must not curl over: the exit door and the spawn mirror (+ the blocks beside them)
(function(){
  const add2=(r,c,lr,lc)=>{skipWall.add(r+','+c);skipWall.add((r+lr)+','+(c+lc));skipWall.add((r-lr)+','+(c-lc));};
  for(let r=0;r<R;r++)for(let c=0;c<C;c++)if(MAP[r][c]==='E')add2(r-1,c,0,1);     // door is on the north side of its cell
  if(SPAWN_MIRROR){const wr=START.r+MS.dr*(MS.n+1),wc=START.c+MS.dc*(MS.n+1);
  add2(wr,wc,MS.dr?0:1,MS.dr?1:0);}
})();
function wallDist(x,z,r0,c0){
  let best=CELL/2;
  for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){
    const rr=r0+dr,cc=c0+dc;
    if(at(rr,cc)!=='#'||skipWall.has(rr+','+cc))continue;
    const x0=cc*CELL-CELL/2,z0=rr*CELL-CELL/2;
    const d=Math.hypot(x-Math.max(x0,Math.min(x,x0+CELL)),z-Math.max(z0,Math.min(z,z0+CELL)));
    if(d<best)best=d;
  }
  return best;
}
(function(){
  const SUB=8,step=CELL/SUB,nv=(SUB+1)*(SUB+1);
  const pos=[],uv=[],idx=[];
  for(let r=0;r<R;r++)for(let c=0;c<C;c++){
    const ch=MAP[r][c];if(ch==='#')continue;
    const base=pos.length/3;
    for(let j=0;j<=SUB;j++)for(let i=0;i<=SUB;i++){
      const x=c*CELL-CELL/2+i*step,z=r*CELL-CELL/2+j*step;
      const t=wallDist(x,z,r,c)/(CELL/2),k=1-t;
      let y=SPRING+(H-SPRING)*Math.sqrt(Math.max(0,1-k*k));
      if(ch==='A')y=Math.min(y,H-1.3);                              // doorways keep their low lintel
      pos.push(x,y,z);uv.push(x/CELL,z/CELL);
    }
    for(let j=0;j<SUB;j++)for(let i=0;i<SUB;i++){
      const a=base+j*(SUB+1)+i,b=a+1,d=a+SUB+1,e=d+1;
      idx.push(a,b,d,b,e,d);                                        // wound to face downwards
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();
  const ceilMat=mk(ceilTex);
  const ceil=new THREE.Mesh(g,ceilMat);
  scene.add(ceil);
})();

// ---------- the mirror (a real planar reflection) ----------
// While the glass is on screen the scene is drawn a second time from a camera mirrored through it.
// Everything behind the glass is clipped away so the wall and the rooms beyond it never show up in the reflection.
const MIRROR=(function(){
  const W=3.2,MH=3.4,CY=2.05,NX=-MS.dc,NZ=-MS.dr;
  const grp=new THREE.Group();
  grp.position.set(START.c*CELL+MS.dc*MS.face,0,START.r*CELL+MS.dr*MS.face);
  grp.rotation.y=Math.atan2(NX,NZ);if(SPAWN_MIRROR)scene.add(grp);   // not added to the scene while the spawn mirror is off
  const rt=new THREE.WebGLRenderTarget(512,512,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
  const tm=new THREE.Matrix4();
  const mat=new THREE.ShaderMaterial({
    uniforms:{tDiffuse:{value:rt.texture},textureMatrix:{value:tm}},
    vertexShader:'uniform mat4 textureMatrix;varying vec4 vUv;varying vec2 vP;void main(){vUv=textureMatrix*vec4(position,1.0);vP=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:'uniform sampler2D tDiffuse;varying vec4 vUv;varying vec2 vP;'+
      'float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}'+
      'void main(){vec4 c=texture2DProj(tDiffuse,vUv);vec2 d=vP-.5;'+
      'float v=clamp(1.-dot(d,d)*1.5,0.,1.);'+
      'float dirt=.9+.1*h(floor(vP*26.))+.06*h(floor(vP*210.));'+      // dusty, smudged glass
      'float edge=smoothstep(.0,.07,min(min(vP.x,1.-vP.x),min(vP.y,1.-vP.y)));'+ // grimy rim
      'gl_FragColor=vec4(c.rgb*1.38*v*dirt*(.55+.45*edge),1.);}'
  });
  const pane=new THREE.Mesh(new THREE.PlaneGeometry(W,MH),mat);
  pane.position.set(0,CY,.025);grp.add(pane);
  const fm=new THREE.MeshStandardMaterial({color:0x2a2a2a,roughness:.5,metalness:.4});
  const fb=(w,h,x,y)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,.14),fm);m.position.set(x,y,.07);grp.add(m);};
  fb(W+.36,.18,0,CY+MH/2+.09);fb(W+.36,.18,0,CY-MH/2-.09);
  fb(.18,MH,-(W/2+.09),CY);fb(.18,MH,W/2+.09,CY);
  grp.updateMatrixWorld(true);

  const N=new THREE.Vector3(NX,0,NZ),Q=new THREE.Vector3();pane.getWorldPosition(Q);
  const clip=new THREE.Plane(N.clone(),-N.dot(Q)+.01);
  // the player's flashlight, mirrored: a second beam that leaves the glass (intensity stays 0 except during the reflection pass, so no shader recompiles)
  const mf=new THREE.SpotLight(0xffffff,0,40,Math.PI/7,.45,1.4);if(SPAWN_MIRROR){scene.add(mf);scene.add(mf.target);}
  const vc=new THREE.PerspectiveCamera();
  vc.layers.enable(1);
  const view=new THREE.Vector3(),camPos=new THREE.Vector3(),look=new THREE.Vector3(),tgt=new THREE.Vector3();
  const rot=new THREE.Matrix4(),inv=new THREE.Matrix4(),pm=new THREE.Matrix4(),fr=new THREE.Frustum();
  return{
    resize(w,h){rt.setSize(Math.max(64,w),Math.max(64,h));},
    render(){
      if(!SPAWN_MIRROR)return;                                   // mirror disabled: skip the whole reflection pass
      camera.updateMatrixWorld();
      camPos.setFromMatrixPosition(camera.matrixWorld);
      view.subVectors(Q,camPos);
      if(view.dot(N)>0||view.lengthSq()>1600)return;            // behind the glass, or too far to matter in this fog
      inv.copy(camera.matrixWorld).invert();
      pm.multiplyMatrices(camera.projectionMatrix,inv);
      fr.setFromProjectionMatrix(pm);
      if(!fr.intersectsObject(pane))return;                      // not on screen: skip the second render entirely
      view.reflect(N).negate().add(Q);
      rot.extractRotation(camera.matrixWorld);
      look.set(0,0,-1).applyMatrix4(rot).add(camPos);
      tgt.subVectors(Q,look).reflect(N).negate().add(Q);
      vc.position.copy(view);
      vc.up.set(0,1,0).applyMatrix4(rot).reflect(N);
      vc.lookAt(tgt);
      vc.far=camera.far;
      vc.updateMatrixWorld();
      vc.projectionMatrix.copy(camera.projectionMatrix);
      tm.set(.5,0,0,.5, 0,.5,0,.5, 0,0,.5,.5, 0,0,0,1);
      tm.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse).multiply(pane.matrixWorld);
      mf.position.set(.15,-.12,0).applyMatrix4(vc.matrixWorld);
      mf.target.position.set(0,0,-5).applyMatrix4(vc.matrixWorld);
      mf.intensity=flash.intensity*1.0;
      pane.visible=false;
      renderer.clippingPlanes=[clip];
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene,vc);
      renderer.setRenderTarget(null);
      renderer.clippingPlanes=[];
      mf.intensity=0;
      pane.visible=true;
    }
  };
})();

// ---------- flickering ceiling lights ----------
const AMB=.36,LAMP_I=.8,FIXG=.94,FIXB=.75;   // darkness knobs: ambient fill (was .66) and ceiling lamp strength (was 1.4, originally 2.4)
scene.add(new THREE.HemisphereLight(0xd8dde0,0x8a8a8a,AMB*1.15));
const fixtureMat=[];const lights=[];
const GLOW=(()=>{const cv=document.createElement('canvas');cv.width=cv.height=64;const g=cv.getContext('2d'),gr=g.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'rgba(255,255,255,.9)');gr.addColorStop(.25,'rgba(255,255,255,.3)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(cv);})();
for(let i=0;i<LAMPS.length;i++){
  const p={x:LAMPS[i][0]*CELL,z:LAMPS[i][1]*CELL};
  const L=new THREE.PointLight(0xffb050,LAMP_I,20,2);
  L.position.set(p.x,H-.5,p.z);scene.add(L);
  const fm=new THREE.MeshBasicMaterial({color:0xffc070});
  const f=new THREE.Mesh(new THREE.BoxGeometry(.9,.12,.3),fm);
  f.position.set(p.x,H-.1,p.z);scene.add(f);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:GLOW,color:0xffb060,blending:THREE.AdditiveBlending,transparent:true,depthWrite:false,opacity:.5,fog:false}));
  sp.scale.set(2.4,2.4,1);sp.position.set(p.x,H-.3,p.z);scene.add(sp);
  lights.push({L,fm,sp,base:LAMP_I,val:1,next:0,flick:i%2===0});
}
// the hanging lamps of the hidden area (same flicker as the others)
if(AREAGEO)for(const[lx,lz]of AREAGEO.lamps){
  const L=new THREE.PointLight(0xffb050,LAMP_I*.85,24,2);L.position.set(lx,4.2,lz);scene.add(L);
  const fm=new THREE.MeshBasicMaterial({color:0xffc070});
  const f=new THREE.Mesh(new THREE.BoxGeometry(.9,.12,.3),fm);f.position.set(lx,4.4,lz);scene.add(f);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:GLOW,color:0xffb060,blending:THREE.AdditiveBlending,transparent:true,depthWrite:false,opacity:.5,fog:false}));
  sp.scale.set(2.4,2.4,1);sp.position.set(lx,4.2,lz);scene.add(sp);
  lights.push({L,fm,sp,base:LAMP_I*.85,val:1,next:0,flick:true});
}


// ---------- sewer water: murky shallow pools on the floor, drifting ripples, and splashes when anything walks through ----------
// Where the water is comes from seeded noise (the same lobby seed as the map), so every player sees the same puddles.
const WATER=(function(){
  const NR=10,PPC=8,TH=.53,FEATHER=.07,Y=.045,ND=150;   // ripple slots, mask pixels per map cell, noise threshold (higher = less water), edge softness, water height, droplet pool
  const seed=(NET.seed|0)^0x5bd1e995;
  const hash=(x,y)=>{let h=(Math.imul(x,374761393)+Math.imul(y,668265263)+seed)|0;h=Math.imul(h^(h>>>13),1274126177);h^=h>>>16;return(h>>>0)/4294967296;};
  const sm=t=>t*t*(3-2*t);
  const vn=(x,y)=>{const xi=Math.floor(x),yi=Math.floor(y),fx=sm(x-xi),fy=sm(y-yi),a=hash(xi,yi),b=hash(xi+1,yi),c=hash(xi,yi+1),d=hash(xi+1,yi+1);return a+(b-a)*fx+(c-a)*fy+(a-b-c+d)*fx*fy;};
  const field=(x,z)=>{const u=x/CELL,v=z/CELL;return .55*vn(u*.22+3.1,v*.22+7.7)+.30*vn(u*.5+11.3,v*.5+2.9)+.15*vn(u*1.1+5.5,v*1.1+9.1);};
  const ss=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
  // 0 = dry floor .. 1 = water, at a point in metres (walls never hold water)
  function noiseDepth(x,z){const c=Math.round(x/CELL),r=Math.round(z/CELL);return(at(r,c)==='#'||inFlood(x,z))?0:ss(TH,TH+FEATHER,field(x,z));}
  function depth(x,z){return inFlood(x,z)?ss(0,.15,WL-floorY(x,z)):noiseDepth(x,z);}   // 0 = dry .. 1 = standing in water

  // the pool mask: one pixel strip per 1/8 cell, drawn once, used as the water sheet's transparency
  const MW=C*PPC,MHH=R*PPC,cv=document.createElement('canvas');cv.width=MW;cv.height=MHH;
  {
    const g=cv.getContext('2d'),img=g.createImageData(MW,MHH),d=img.data;
    for(let py=0;py<MHH;py++){
      const z=-CELL/2+(py+.5)*CELL/PPC;
      for(let px=0;px<MW;px++){
        const x=-CELL/2+(px+.5)*CELL/PPC,i=(py*MW+px)*4;
        const dry=at(Math.round(z/CELL),Math.round(x/CELL))==='#'||inFlood(x,z),f=dry?0:field(x,z);
        d[i]=Math.round(ss(TH+.02,TH+.2,f)*255);     // R: how deep (0 = the thin rim .. 1 = the middle of the pool), used to tint and thicken the water
        d[i+1]=Math.round(ss(TH-.015,TH+.1,f)*255);  // G: the water sheet's see-through mask (soft edge, so a puddle thins out like a real one)
        d[i+2]=0;d[i+3]=255;
      }
    }
    g.putImageData(img,0,0);
  }
  const mask=new THREE.CanvasTexture(cv);mask.generateMipmaps=false;mask.minFilter=mask.magFilter=THREE.LinearFilter;

  // ripples: a small ring buffer of expanding rings, evaluated in the water shader
  const RIP=Array.from({length:NR},()=>new THREE.Vector4(0,0,-99,0));
  const NL=24,LAMPU=Array.from({length:NL},()=>new THREE.Vector3(0,0,0));   // the nearest ceiling lamps (x, z, how bright right now) that the water mirrors
  const U={t:{value:0},r:{value:RIP},lamp:{value:LAMPU},ceil:{value:H-.15},refl:{value:2.6}};
  let ri=0;
  function ripple(x,z,amp){RIP[ri].set(x,z,U.t.value,amp);ri=(ri+1)%NR;}

  const mat=new THREE.MeshStandardMaterial({color:0x1f2b27,roughness:.16,metalness:.05,transparent:true,opacity:.97,alphaMap:mask,depthWrite:false});
  mat.customProgramCacheKey=()=>'sewerwater';
  const patchWater=s=>{
    s.uniforms.uT=U.t;s.uniforms.uR=U.r;s.uniforms.uLamp=U.lamp;s.uniforms.uCeil=U.ceil;s.uniforms.uRefl=U.refl;
    s.vertexShader=s.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 vWP;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    s.fragmentShader=s.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec3 vWP;uniform float uT;uniform vec4 uR['+NR+'];uniform vec3 uLamp['+NL+'];uniform float uCeil;uniform float uRefl;')
      .replace('#include <normal_fragment_maps>',[
        '{',
        '  vec2 wp=vWP.xz;vec2 gr=vec2(0.);',
        '  gr+=vec2(cos(wp.x*1.3+uT*.9+sin(wp.y*.8)*1.5),sin(wp.y*1.7-uT*.7))*.045;',         // slow swell
        '  gr+=vec2(sin(wp.y*2.9+uT*1.6),cos(wp.x*3.3-uT*1.3+wp.y*.6))*.03;',
        '  gr+=vec2(sin(wp.x*7.1-uT*2.3+wp.y*1.9),cos(wp.y*6.3+uT*2.0-wp.x*1.3))*.011;',      // fine chop on top, so reflections break up and shimmer
        '  float foam=0.;',
        '  for(int i=0;i<'+NR+';i++){',
        '    vec4 q=uR[i];float age=uT-q.z;',
        '    if(q.w>0.&&age>0.&&age<2.4){',
        '      vec2 dv=wp-q.xy;float dd=length(dv)+1e-4;',
        '      float w=dd-(.05+age*1.5);',                                                  // the ring grows outward
        '      float band=exp(-w*w*26.);float env=exp(-age*1.7)*q.w;',
        '      gr+=dv/dd*cos(w*20.)*band*env*.7;foam+=band*env;',
        '      float w2=dd-(.02+age*.9);',                                                  // a smaller, slower ring trailing behind it
        '      float b2=exp(-w2*w2*40.)*exp(-age*2.2)*q.w*.5;',
        '      gr+=dv/dd*cos(w2*26.)*b2*.7;foam+=b2*.5;',
        '    }',
        '  }',
        '#ifdef USE_ALPHAMAP',
        '  vec4 mk=texture2D(alphaMap,vUv);',                                               // R = depth, G = the see-through mask
        '  float rim=smoothstep(.04,.4,mk.g)*(1.-smoothstep(.4,.95,mk.g));',                // a thin wet line right where the pool thins out
        '  foam+=rim*.6*max(0.,.45+.55*sin(wp.x*6.5+uT*.5)*sin(wp.y*5.5-uT*.4));',
        '  diffuseColor.rgb*=mix(1.5,.6,mk.r);',                                            // pale in the shallows, dark in the middle
        '  diffuseColor.a*=mix(.8,1.,mk.r);',                                               // the shallows let the wet floor show through
        '#endif',
        '  vec3 nw=normalize(vec3(-gr.x,1.,-gr.y));',
        '  normal=normalize((viewMatrix*vec4(nw,0.)).xyz);',
        '  diffuseColor.rgb+=vec3(foam*.3);',
        '}'
      ].join('\n'))
      .replace('#include <emissivemap_fragment>',[
        '#include <emissivemap_fragment>',
        '{',   // the water is a mirror: the ceiling lamps show up in it, stretched and wobbling with the ripples, and more so the further away and flatter you look at it
        '  vec3 Vv=normalize(vViewPosition);',
        '  float fre=.03+.97*pow(1.-clamp(dot(normal,Vv),0.,1.),4.);',
        '  vec3 Rw=inverseTransformDirection(reflect(-Vv,normal),viewMatrix);',
        '  vec3 refl=vec3(.01,.012,.012);',                                                  // a faint dark sheen of the vault and the brick
        '  if(Rw.y>.04){',
        '    float tt=(uCeil-vWP.y)/Rw.y;vec2 q=vWP.xz+Rw.xz*tt;',
        '    for(int i=0;i<'+NL+';i++){',
        '      vec3 l=uLamp[i];if(l.z<=.001)continue;',
        '      vec2 dq=q-l.xy;',
        '      float g=exp(-(dq.x*dq.x*3.+dq.y*dq.y*20.));',                                  // the long thin fixture
        '      float h=exp(-dot(dq,dq)*.35)*.12;',                                            // and the glow it throws on the vault
        '      refl+=vec3(1.,.72,.42)*(g*1.6+h)*l.z;',
        '    }',
        '  }',
        '  totalEmissiveRadiance+=refl*fre*uRefl;',
        '}'
      ].join('\n'));
  };
  mat.onBeforeCompile=patchWater;
  const sheet=new THREE.Mesh(new THREE.PlaneGeometry(C*CELL,R*CELL),mat);
  sheet.rotation.x=-Math.PI/2;sheet.position.set(cx,Y,cz);
  sheet.renderOrder=-1;   // drawn before the other see-through things (cat sprites, name tags) so they stay in front of it
  scene.add(sheet);
  // the flooded room's own, darker and deeper water: a flat sheet at waist height over the whole room, hidden wherever the sloping floor rises above it
  if(FLOOD){
    const m2=new THREE.MeshStandardMaterial({color:0x182320,roughness:.12,metalness:.05,transparent:true,opacity:.985,depthWrite:false});
    m2.customProgramCacheKey=()=>'sewerwater2';m2.onBeforeCompile=patchWater;
    const s2=new THREE.Mesh(new THREE.PlaneGeometry(FLOOD.x1-FLOOD.x0,FLOOD.z1-FLOOD.z0),m2);
    s2.rotation.x=-Math.PI/2;s2.position.set((FLOOD.x0+FLOOD.x1)/2,WL,(FLOOD.z0+FLOOD.z1)/2);s2.renderOrder=-1;scene.add(s2);
  }

  // droplets: small cubes thrown up by a splash (one instanced mesh, so a splash costs next to nothing)
  const IM=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial({color:0x9db2b4}),ND);
  IM.frustumCulled=false;IM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(IM);
  const M4=new THREE.Matrix4(),ZERO=new THREE.Matrix4().makeScale(0,0,0);
  const D=Array.from({length:ND},()=>({a:false,x:0,y:0,z:0,vx:0,vy:0,vz:0,s:0,sy:Y}));
  for(let i=0;i<ND;i++)IM.setMatrixAt(i,ZERO);
  let di=0,dripT=1;

  // k = how hard the step was (about 0.3 creeping .. 1 sprinting)
  function splash(x,z,k){
    const deep=inFlood(x,z)&&floorY(x,z)<WL,sy=deep?WL:Y;if(deep)k*=1.35;   // waist-deep water splashes bigger
    ripple(x,z,.55+.45*Math.min(1.3,k));
    const n=Math.round(5+9*k);
    for(let j=0;j<n;j++){
      const d=D[di];di=(di+1)%ND;
      const a=Math.random()*TAU,sp=(.3+Math.random()*1.1)*(.55+.6*k);
      d.a=true;d.sy=sy;d.x=x+Math.cos(a)*.1;d.z=z+Math.sin(a)*.1;d.y=sy+.03;
      d.vx=Math.cos(a)*sp;d.vz=Math.sin(a)*sp;d.vy=1.4+Math.random()*1.9*(.6+.5*k);
      d.s=.03+Math.random()*.035;
    }
  }
  // time, droplets and the odd ceiling drip near the camera (runs in the menu preview too)
  function lampSync(){   // the lamps nearest the camera (and how bright each is this instant, flicker included) go to the water shader
    const cx0=camera.position.x,cz0=camera.position.z,sel=[];
    for(let i=0;i<lights.length;i++){const l=lights[i];if(!l.sp.visible||l.val<.02)continue;const p=l.L.position,dx=p.x-cx0,dz=p.z-cz0;sel.push([dx*dx+dz*dz,i]);}
    sel.sort((p,q)=>p[0]-q[0]);
    for(let k=0;k<NL;k++){const o=LAMPU[k];if(k<sel.length){const l=lights[sel[k][1]];o.set(l.L.position.x,l.L.position.z,Math.min(1.3,l.val));}else o.set(0,0,0);}
  }
  function tick(dt){
    U.t.value+=dt;lampSync();
    let any=false;
    for(let i=0;i<ND;i++){
      const d=D[i];if(!d.a)continue;
      d.vy-=9.8*dt;d.x+=d.vx*dt;d.y+=d.vy*dt;d.z+=d.vz*dt;
      if(d.y<=d.sy){d.a=false;IM.setMatrixAt(i,ZERO);any=true;continue;}
      M4.makeScale(d.s,d.s*1.6,d.s);M4.setPosition(d.x,d.y,d.z);IM.setMatrixAt(i,M4);any=true;
    }
    if(any)IM.instanceMatrix.needsUpdate=true;
    dripT-=dt;
    if(dripT<=0){
      dripT=1.2+Math.random()*2.2;
      const a=Math.random()*TAU,r=2+Math.random()*9,x=camera.position.x+Math.cos(a)*r,z=camera.position.z+Math.sin(a)*r;
      if(depth(x,z)>.6)ripple(x,z,.3+Math.random()*.2);
    }
  }
  // your own feet: one splash per step, same rhythm as the footstep sound, alternating left and right foot
  let lastN=null,side=1,lastWake=0;
  function walk(){
    const n=Math.floor(P.bob/Math.PI);
    if(!onGround(ME,P.cr)){lastN=n;return;}   // a flyer in the air touches nothing
    if(P.m>.2&&!CAUGHT&&inFlood(P.x,P.z)&&floorY(P.x,P.z)<WL-.1&&U.t.value-lastWake>.3){lastWake=U.t.value;ripple(P.x,P.z,.45);}   // wading drags a steady wake
    if(lastN===null){lastN=n;return;}
    if(n===lastN)return;
    lastN=n;
    if(P.m<=.2||CAUGHT)return;
    side=-side;
    const sn=Math.sin(P.yaw),cs=Math.cos(P.yaw),fx=P.x-sn*.3+cs*.18*side,fz=P.z-cs*.3-sn*.18*side,dp=depth(fx,fz);
    if(dp<.25)return;
    const k=(.4+.6*P.spr)*(1-.5*P.cr)*(.5+.5*dp);
    splash(fx,fz,k);
    SFX.splash((.4+.45*P.spr)*(1-.5*P.cr)*(.6+.4*dp),0);
  }
  // other players: one splash for roughly every stride they cover while standing in water (quieter the further away they are)
  function remote(r){
    if(!r.cat.grp.visible||!onGround(r.char,r.cr)){r.wx=undefined;return;}
    if(r.wx===undefined){r.wx=r.x;r.wz=r.z;r.wacc=0;return;}
    const mv=Math.hypot(r.x-r.wx,r.z-r.wz);r.wx=r.x;r.wz=r.z;
    if(mv>2.5){r.wacc=0;return;}
    r.wacc+=mv;
    if(r.wacc<1.2)return;
    r.wacc=0;
    const dp=depth(r.x,r.z);if(dp<.25)return;
    const k=(.4+.6*r.spr)*(1-.5*r.cr)*(.5+.5*dp);
    splash(r.x,r.z,k);
    const dx=r.x-P.x,dz=r.z-P.z,dd=Math.hypot(dx,dz),near=Math.max(0,1-dd/18);
    if(near>0)SFX.splash((.4+.45*r.spr)*(1-.5*r.cr)*near,dd>.01?Math.max(-1,Math.min(1,(dx*Math.cos(P.yaw)-dz*Math.sin(P.yaw))/dd))*.85:0);
  }
  return{depth,splash,tick,walk,remote};
})();

// ---------- pixel look: the scene is drawn at a small fixed resolution, then blown up with hard edges,
// reduced to a few gray levels and dithered with an 8x8 Bayer pattern ----------
const pixRows=()=>{try{const p=parseFloat(localStorage.getItem('pt_pixel'));if(p>=0&&p<=100)return 360*Math.pow(2,-p/50);}catch(_){}return 180;};   // pixel rows on screen: 360 (fine, 0%) .. 180 (default, 50%) .. 90 (chunky, 100%)
const POST=(function(){
  const LEVELS=7;                                              // 8 gray levels (0..7)
  const CHASE_CONTRAST=.22;                                     // extra contrast while the creature is chasing you (base is 1.4, so a gentle bump)
  const DITHER=(function(){try{const v=parseFloat(localStorage.getItem('pt_dither'));if(v>=0&&v<=1)return v;}catch(_){}return .4;})();   // dither strength: 1 = full Bayer pattern (the old look), 0 = none (plain banding); .4 unless changed in the menu settings (pt_dither)
  const mk=(w,h)=>{
    const t=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});   // linear: the motion blur taps land between pixels (the final pass still reads exact pixel centres, so the look is unchanged)
    t.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType); // 24-bit depth (a plain render target only gets 16)
    return t;
  };
  let rt=mk(2,2);
  const mat=new THREE.ShaderMaterial({
    uniforms:{tex:{value:rt.texture},glowA:{value:null},glowB:{value:null},flr:{value:null},bloomK:{value:0},flareK:{value:0},expo:{value:null},expoK:{value:0},size:{value:new THREE.Vector2(2,2)},scale:{value:4},levels:{value:LEVELS},chase:{value:0},dither:{value:DITHER}},
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'uniform sampler2D tex,glowA,glowB,flr,expo;uniform vec2 size;uniform float scale,levels,chase,dither,bloomK,flareK,expoK;'+
      'float b2(vec2 a){a=floor(a);return fract(a.x/2.+a.y*a.y*.75);}'+
      'float b4(vec2 a){return b2(.5*a)*.25+b2(a);}'+
      'float b8(vec2 a){return b4(.5*a)*.25+b2(a);}'+
      'void main(){'+
        'vec2 px=floor(gl_FragCoord.xy/scale);'+
        'vec2 uv=(px+.5)/size;vec3 c=texture2D(tex,uv).rgb;'+
        'c+=(texture2D(glowA,uv).rgb*.6+texture2D(glowB,uv).rgb*.9)*bloomK+texture2D(flr,uv).rgb*flareK;'+'vec2 es=texture2D(expo,vec2(.5)).rg;c*=exp2(((es.x+es.y/255.)*4.-2.)*expoK);'+   // bloom (tight + wide glow) and lens flare are added to the picture before it is crushed to grey levels, so they come out as dithered halos

        'c=clamp((c-.5)*(1.4+'+CHASE_CONTRAST.toFixed(3)+'*chase)+.5,0.,1.);c=clamp(c*1.15,0.,1.);'+    // same contrast/brightness curve, now per channel (grey pixels come out exactly as before)
        'vec3 v=c*levels;'+
        'c=min(floor(v+.5+(b8(px)-.5)*dither+.0078),levels)/levels;'+   // ordered dither between neighbouring levels, scaled by DITHER
        'gl_FragColor=vec4(c,1.);}',
    depthTest:false,depthWrite:false
  });
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);quad.frustumCulled=false;
  const ps=new THREE.Scene();ps.add(quad);
  const pc=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  let overlay=null;   // set by the gun: drawn on top of the world every frame (null in the menu preview)
  // ---- motion blur: turning the camera fast smears the picture, the way a real digital camera does while its shutter is open ----
  // Each pixel is traced back through how the camera rotated since the last frame (a true reprojection, so it also handles looking up/down and roll),
  // then averaged along that path. The smear is the shutter time divided by the frame time, so it looks the same at 30 or 144 fps.
  // The held gun is drawn after the blur, so it stays sharp (it turns with the camera).
  const BLUR_DEF=(function(){try{const v=parseFloat(localStorage.getItem('pt_blur'));if(v>=0&&v<=1)return v;}catch(_){}return .5;})();   // strength 0..1 (0 = off); .5 unless changed in the menu settings (pt_blur)
  const BLUR_EXPO=1/40;     // shutter time in seconds at 100% (at the default 50% it is 1/80 s)
  const BLUR_TAPS=24;       // samples along the smear
  const BLUR_MAXLEN=.22;    // longest smear, as a share of the screen width
  let blurAmt=BLUR_DEF,rt2=null,rtH=2;
  const rel=new THREE.Matrix3(),qNow=new THREE.Quaternion(),qOld=new THREE.Quaternion(),qRel=new THREE.Quaternion(),m4=new THREE.Matrix4();
  let haveQ=false,tOld=0,frameDt=1/60;
  const bmat=new THREE.ShaderMaterial({
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(2,2)},rel:{value:rel},tanF:{value:new THREE.Vector2(1,1)},k:{value:0},cap:{value:1}},
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'uniform sampler2D tex;uniform vec2 size,tanF;uniform mat3 rel;uniform float k,cap;'+
      'void main(){'+
        'vec2 uv=gl_FragCoord.xy/size;'+
        'vec3 p=rel*vec3((uv*2.-1.)*tanF,-1.);'+                    // this pixel's view ray, seen from where the camera pointed a frame ago
        'vec2 v=vec2(0.);'+
        'if(p.z<-.05)v=((p.xy/-p.z/tanF)*.5+.5-uv)*k;'+             // how far this pixel travelled during the exposure
        'float l=length(v*size);'+
        'if(l<.5){gl_FragColor=vec4(texture2D(tex,uv).rgb,1.);return;}'+
        'if(l>cap)v*=cap/l;'+
        'float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));'+   // per-pixel jitter hides the banding between taps
        'vec3 s=vec3(0.);'+
        'for(int i=0;i<'+BLUR_TAPS+';i++){s+=texture2D(tex,clamp(uv+v*((float(i)+j)/'+BLUR_TAPS.toFixed(1)+'-.5),.5/size,1.-.5/size)).rgb;}'+
        'gl_FragColor=vec4(s/'+BLUR_TAPS.toFixed(1)+',1.);}',
    depthTest:false,depthWrite:false
  });
  const bq=new THREE.Mesh(new THREE.PlaneGeometry(2,2),bmat);bq.frustumCulled=false;
  const bs=new THREE.Scene();bs.add(bq);
  function blurPrep(){   // works out this frame's camera turn; true if it is fast enough to be worth a blur pass
    const now=performance.now(),dt=(now-tOld)/1000;tOld=now;frameDt=Math.min(.05,Math.max(0,dt));
    camera.getWorldQuaternion(qNow);
    let on=false;
    if(haveQ&&blurAmt>0&&dt>.0005&&dt<.25){
      qRel.copy(qOld).invert().multiply(qNow);
      const ang=2*Math.acos(Math.min(1,Math.abs(qRel.w)));                      // how far the camera turned since the last frame (radians)
      const fade=ang<.5?1:ang>1?0:1-(ang-.5)/.5;                                // a huge jump is a cut (respawn, spectate, menu), not a turn: no blur for it
      const k=Math.min(3,blurAmt*BLUR_EXPO/Math.max(dt,1/240))*fade;            // shutter time / frame time
      const fovT=Math.tan(camera.fov*Math.PI/360);
      if(ang*k*rtH/(2*fovT)>.6){                                                // smear longer than about half a pixel
        m4.makeRotationFromQuaternion(qRel);rel.setFromMatrix4(m4);
        const u=bmat.uniforms;u.k.value=k;u.tanF.value.set(fovT*camera.aspect,fovT);u.cap.value=BLUR_MAXLEN*u.size.value.x;
        on=true;
      }
    }
    qOld.copy(qNow);haveQ=true;
    return on;
  }
  // ---- bloom and lens flare: bright things (lamps, the flashlight) bleed light into the pixels around them, and the ceiling lamps you can see throw ghosts / a ring / a horizontal streak
  // across the lens. Everything runs on small copies of the picture (half and quarter size), so it stays chunky and cheap. The held gun is drawn after, so it never glows. ----
  const rdPct=(k,d=.5)=>{try{const v=parseFloat(localStorage.getItem(k));if(v>=0&&v<=1)return v;}catch(_){}return d;};   // d = the default when nothing is saved
  const BLOOM_THRESH=.6;     // how bright (0..1) a pixel must be before it glows
  const BLOOM_GAIN=1.4;      // glow strength at 100% (the default 50% is half of this)
  const FLARE_GAIN=.5;      // flare strength at 100%
  let bloomAmt=rdPct('pt_bloom'),flareAmt=rdPct('pt_flare');   // 0..1 (0 = off), changed in the menu settings (pt_bloom, pt_flare)
  let b1=null,b2=null,c1=null,c2=null,f1=null;
  const mkG=(w,h)=>new THREE.WebGLRenderTarget(Math.max(2,w),Math.max(2,h),{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,depthBuffer:false,stencilBuffer:false});
  const GLOW_VS='void main(){gl_Position=vec4(position.xy,0.,1.);}';
  const dmat=new THREE.ShaderMaterial({   // brightest parts only (thr >= 0), or a plain shrink (thr < 0): a 2x2 box
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(2,2)},texel:{value:new THREE.Vector2(1,1)},thr:{value:.6}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform sampler2D tex;uniform vec2 size,texel;uniform float thr;'+
      'vec3 t(vec2 u){vec3 c=texture2D(tex,u).rgb;if(thr<0.)return c;float l=max(c.r,max(c.g,c.b));float w=clamp((l-thr)/(1.-thr),0.,1.);return c*w*w;}'+
      'void main(){vec2 uv=gl_FragCoord.xy/size;vec2 o=.5*texel;'+
        'gl_FragColor=vec4((t(uv+vec2(-o.x,-o.y))+t(uv+vec2(o.x,-o.y))+t(uv+vec2(-o.x,o.y))+t(uv+o))*.25,1.);}',
    depthTest:false,depthWrite:false
  });
  const gmat=new THREE.ShaderMaterial({   // one direction of a gaussian blur (dir is in pixels of the target)
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(2,2)},dir:{value:new THREE.Vector2(1,0)}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform sampler2D tex;uniform vec2 size,dir;'+
      'void main(){vec2 uv=gl_FragCoord.xy/size;vec2 d=dir/size;'+
        'vec3 s=texture2D(tex,uv).rgb*.227027;'+
        's+=(texture2D(tex,uv+d*1.3846154).rgb+texture2D(tex,uv-d*1.3846154).rgb)*.3162162;'+
        's+=(texture2D(tex,uv+d*3.2307692).rgb+texture2D(tex,uv-d*3.2307692).rgb)*.0702703;'+
        'gl_FragColor=vec4(s,1.);}',
    depthTest:false,depthWrite:false
  });
  // The flare comes only from the real ceiling lamps you can actually see: each lamp is projected onto the screen and checked against the depth buffer
  // (a wall in front of it, or the lamp being off in another room, kills its flare). Bright walls, the mirror and reflections never make one.
  const FL_N=4;                                                    // how many lamps can flare at once (the strongest ones)
  const fPos=[];for(let i=0;i<FL_N;i++)fPos.push(new THREE.Vector4());   // per lamp: screen x, screen y (0..1), distance from the camera, strength
  const fmat=new THREE.ShaderMaterial({
    uniforms:{tex:{value:null},dep:{value:null},size:{value:new THREE.Vector2(2,2)},dsize:{value:new THREE.Vector2(2,2)},aspect:{value:1.78},near:{value:.2},far:{value:80},lamp:{value:fPos}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform highp sampler2D dep;uniform vec2 size,dsize;uniform float aspect,near,far;uniform vec4 lamp['+FL_N+'];'+
      'float lin(float d){float z=d*2.-1.;return 2.*near*far/(far+near-z*(far-near));}'+                     // depth buffer value -> metres from the camera
      'float vis(vec2 c,float vz){'+                                                                          // how much of the lamp can be seen (0..1): is anything nearer than it at that pixel?
        'float tol=.5+.03*vz;vec2 e=2.5/dsize;float v=0.;'+
        'v+=step(vz-tol,lin(texture2D(dep,clamp(c,0.,1.)).r));'+
        'v+=step(vz-tol,lin(texture2D(dep,clamp(c+vec2(e.x,0.),0.,1.)).r));'+
        'v+=step(vz-tol,lin(texture2D(dep,clamp(c-vec2(e.x,0.),0.,1.)).r));'+
        'v+=step(vz-tol,lin(texture2D(dep,clamp(c+vec2(0.,e.y),0.,1.)).r));'+
        'v+=step(vz-tol,lin(texture2D(dep,clamp(c-vec2(0.,e.y),0.,1.)).r));'+
        'return v/5.;}'+
      'void main(){'+
        'vec2 p=gl_FragCoord.xy/size;vec2 q=vec2(p.x*aspect,p.y);vec2 ctr=vec2(.5*aspect,.5);float s=0.;'+      // q: screen position in units of screen height, so rings stay round
        'for(int i=0;i<'+FL_N+';i++){'+
          'vec4 L=lamp[i];if(L.w<=0.)continue;'+
          'float vv=vis(L.xy,L.z)*L.w;if(vv<=0.)continue;'+
          'vec2 cq=vec2(L.x*aspect,L.y);vec2 d=q-cq;'+
          's+=vv*exp(-abs(d.y)*55.)*exp(-abs(d.x)*2.4)*.4;'+                                                  // streak: a thin horizontal line through the lamp
          's+=vv*exp(-pow((length(d)-.2)*22.,2.))*.15;'+                                                      // a faint ring around it
          'vec2 ax=ctr-cq;float off=smoothstep(.03,.35,length(ax));'+                                         // ghosts get stronger the further the lamp is from the middle
          'for(int k=0;k<3;k++){'+
            'float rad=.12-.03*float(k);float dg=length(q-(cq+ax*(.55+.7*float(k))));'+                      // ghosts: soft discs strung along the line through the middle of the lens
            'float g=smoothstep(rad,rad*.55,dg)*.25+exp(-pow((dg-rad*.85)/(rad*.2),2.))*.5;'+
            's+=vv*off*g*(.7-.2*float(k));'+
          '}'+
        '}'+
        'gl_FragColor=vec4(vec3(s),1.);}',
    depthTest:false,depthWrite:false
  });
  const vTmp=new THREE.Vector3();
  function flareSources(){   // finds the strongest visible ceiling lamps and writes them into fPos
    const c=[],fogD=scene.fog&&scene.fog.density||0;
    for(const l of lights){
      const sp=l.sp;if(!sp.visible||l.val<.2)continue;                                                      // switched off or flickering dark, or hidden (test world)
      vTmp.copy(sp.position).applyMatrix4(camera.matrixWorldInverse);
      const vz=-vTmp.z;if(vz<.4||vz>60)continue;                                                            // behind you, or far away
      vTmp.applyMatrix4(camera.projectionMatrix);
      const m=Math.max(Math.abs(vTmp.x),Math.abs(vTmp.y));if(m>1.2)continue;                                // well off screen
      const I=l.val*Math.exp(-Math.pow(vz*fogD,2))*(m<1?1:1-(m-1)/.2);                                      // dimmer through the haze, and fading as it leaves the screen
      c.push([I,vTmp.x*.5+.5,vTmp.y*.5+.5,vz]);
    }
    c.sort((a,b)=>b[0]-a[0]);
    for(let i=0;i<FL_N;i++){const e=c[i];if(e)fPos[i].set(e[1],e[2],e[3],e[0]);else fPos[i].set(0,0,1,0);}
  }
  const fs=new THREE.Scene(),fq=new THREE.Mesh(new THREE.PlaneGeometry(2,2),dmat);fq.frustumCulled=false;fs.add(fq);
  function run(m,tg,tex){const u=m.uniforms;u.tex.value=tex;u.size.value.set(tg.width,tg.height);fq.material=m;renderer.setRenderTarget(tg);renderer.render(fs,pc);}
  // ---- auto exposure: the camera meters how bright the picture is (the middle counts more) and slowly opens up in the dark / stops down in the light.
  // Walk from a dark corridor into a lit room and it blows out for a moment, then settles; the other way round it goes dark and slowly comes up. All of it is kept on the GPU. ----
  const EXPO_KEY=.22;                 // the brightness (0..1) the camera tries to get the picture to
  const EXPO_MIN=-1.5,EXPO_MAX=1;     // the most it can stop down / open up, in stops, at 100%
  const EXPO_UP=1.1,EXPO_DOWN=3.2;    // how fast it adapts per second: opening up in the dark is slow, stopping down in the light is quick
  // ---- autofocus: the lens focuses on what is in the middle of the screen; nearer and farther things go soft, and when the subject changes the focus motor
  // hunts: it waits a moment, then swings to the new distance, overshoots a little and settles. The corners are a touch soft all the time, like a real lens. ----
  const FOCUS_APERTURE=6,FOCUS_MAXR=6,FOCUS_EDGE=2.4;   // at 100%: blur (in pixels) per diopter of focus error, the most blur, and the blur in the corners
  const FOCUS_WN=8,FOCUS_ZETA=.32,FOCUS_DELAY=.14;      // focus motor speed (rad/s), how springy it is (lower = more hunting), and how long it takes to react to a new subject (s)
  let expoAmt=rdPct('pt_expo',.05),focusAmt=rdPct('pt_focus',.5);   // defaults: auto exposure 5%, autofocus 50%
  let rt3=null,mt=[],exA=null,exB=null,fcA=null,fcB=null,exInit=true,fcInit=true;
  const mkT=(w,h,lin)=>new THREE.WebGLRenderTarget(w,h,{minFilter:lin?THREE.LinearFilter:THREE.NearestFilter,magFilter:lin?THREE.LinearFilter:THREE.NearestFilter,format:THREE.RGBAFormat,depthBuffer:false,stencilBuffer:false});
  const LIN='float lin(float d){float z=d*2.-1.;return 2.*near*far/(far+near-z*(far-near));}';   // depth buffer value -> metres from the camera
  const STATE='float dec(vec2 a){return a.x+a.y/255.;}vec2 enc(float v){v=clamp(v,0.,.99999);return vec2(floor(v*255.)/255.,fract(v*255.));}';   // a number kept in two 8-bit channels (16 bits)
  const mfirst=new THREE.ShaderMaterial({   // meter, step 1: the brightness of the picture, centre-weighted, shrunk 4x
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(2,2)},aspect:{value:1.78}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform sampler2D tex;uniform vec2 size;uniform float aspect;'+
      'void main(){vec2 uv=gl_FragCoord.xy/size;vec2 reg=1./size;float L=0.,W=0.;'+
        'for(int i=0;i<4;i++){for(int j=0;j<4;j++){'+
          'vec2 u=uv+((vec2(float(i),float(j))+.5)/4.-.5)*reg;'+
          'float l=dot(texture2D(tex,u).rgb,vec3(.299,.587,.114));'+
          'float w=mix(.3,1.,1.-smoothstep(0.,.8,length((u-.5)*vec2(aspect,1.))));'+
          'L+=l*w;W+=w;}}'+
        'gl_FragColor=vec4(L/16.,W/16.,0.,1.);}',
    depthTest:false,depthWrite:false
  });
  const mavg=new THREE.ShaderMaterial({   // meter, later steps: keep shrinking 4x until one pixel is left
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(2,2)}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform sampler2D tex;uniform vec2 size;'+
      'void main(){vec2 uv=gl_FragCoord.xy/size;vec2 reg=1./size;vec2 s=vec2(0.);'+
        'for(int i=0;i<4;i++){for(int j=0;j<4;j++){s+=texture2D(tex,uv+((vec2(float(i),float(j))+.5)/4.-.5)*reg).rg;}}'+
        'gl_FragColor=vec4(s/16.,0.,1.);}',
    depthTest:false,depthWrite:false
  });
  const amat=new THREE.ShaderMaterial({   // the exposure itself (in stops), eased towards what the meter wants
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(1,1)},meter:{value:null},prev:{value:null},dt:{value:.016},fresh:{value:1},key:{value:EXPO_KEY},up:{value:EXPO_UP},down:{value:EXPO_DOWN},smin:{value:EXPO_MIN},smax:{value:EXPO_MAX}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform sampler2D meter,prev;uniform float dt,fresh,key,up,down,smin,smax;'+STATE+
      'void main(){'+
        'vec2 m=texture2D(meter,vec2(.5)).rg;float lum=m.x/max(m.y,.05);'+
        'float tgt=clamp(log2(key/max(lum,.01)),smin,smax);'+
        'vec2 pr=texture2D(prev,vec2(.5)).rg;float cur=dec(pr)*4.-2.;'+
        'if(fresh>.5)cur=tgt;'+
        'float diff=tgt-cur;cur+=diff*(1.-exp(-(diff>0.?up:down)*dt));'+
        'gl_FragColor=vec4(enc((cur+2.)/4.),0.,1.);}',
    depthTest:false,depthWrite:false
  });
  const afmat=new THREE.ShaderMaterial({   // the focus motor: a spring that chases the distance of whatever is in the middle (state: 2 pixels)
    uniforms:{tex:{value:null},size:{value:new THREE.Vector2(2,1)},dep:{value:null},prev:{value:null},near:{value:.2},far:{value:80},dt:{value:.016},fresh:{value:1},
      wn:{value:FOCUS_WN},zeta:{value:FOCUS_ZETA},delay:{value:FOCUS_DELAY}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform highp sampler2D dep;uniform sampler2D prev;uniform float near,far,dt,fresh,wn,zeta,delay;'+LIN+STATE+
      'void main(){'+
        'float T=0.,Ws=0.;'+                                                                                   // what the autofocus box in the middle is looking at, in diopters (1 / metres)
        'for(int i=-1;i<=1;i++){for(int j=-1;j<=1;j++){'+
          'vec2 u=vec2(.5)+vec2(float(i),float(j))*.035;float d=clamp(lin(texture2D(dep,u).r),.3,60.);'+
          'float w=(i==0&&j==0)?2.:1.;T+=w/d;Ws+=w;}}'+
        'T/=Ws;'+
        'vec4 a=texture2D(prev,vec2(.25,.5));vec4 b=texture2D(prev,vec2(.75,.5));'+
        'float p=dec(a.rg)*4.;float v=(dec(a.ba)*2.-1.)*40.;float lk=dec(b.rg)*4.;float tm=b.b*.5;'+          // position, speed, the distance it is locked on, and how long the subject has been different
        'if(fresh>.5){p=T;v=0.;lk=T;tm=0.;}'+
        'if(abs(T-lk)>.12*max(lk,.25)+.05){tm+=dt;if(tm>delay){lk=T;tm=0.;}}else tm=0.;'+                     // a new subject: wait a moment, then lock on
        'float acc=wn*wn*(lk-p)-2.*zeta*wn*v;'+                                                                // spring towards the lock, with only a little damping = it overshoots and hunts
        'v+=acc*dt;p+=v*dt;p=clamp(p,0.,3.99);v=clamp(v,-39.,39.);'+
        'if(gl_FragCoord.x<1.){gl_FragColor=vec4(enc(p/4.),enc(v/40.*.5+.5));}'+
        'else{gl_FragColor=vec4(enc(lk/4.),clamp(tm/.5,0.,1.),0.);}}',
    depthTest:false,depthWrite:false
  });
  const dofmat=new THREE.ShaderMaterial({   // the blur: each pixel is smeared by how far its distance is from where the lens is focused (whole pixels only, so it stays chunky)
    uniforms:{tex:{value:null},foc:{value:null},dep:{value:null},size:{value:new THREE.Vector2(2,2)},aspect:{value:1.78},near:{value:.2},far:{value:80},aper:{value:3},maxr:{value:3},edge:{value:1.2}},
    vertexShader:GLOW_VS,
    fragmentShader:'uniform sampler2D tex,foc;uniform highp sampler2D dep;uniform vec2 size;uniform float aspect,near,far,aper,maxr,edge;'+LIN+
      'float coc(vec2 u,float p){'+
        'float c=abs(1./max(lin(texture2D(dep,u).r),.3)-p)*aper;'+                                              // out of focus by this many diopters -> this many pixels of blur
        'vec2 q=(u-.5)*vec2(aspect,1.);return min(max(c,edge*dot(q,q)),maxr);}'+                              // plus a little softness towards the corners
      'void main(){'+
        'vec2 uv=gl_FragCoord.xy/size;vec4 st=texture2D(foc,vec2(.25,.5));float p=(st.r+st.g/255.)*4.;'+
        'vec3 acc=texture2D(tex,uv).rgb;float c0=coc(uv,p);'+
        'if(c0<.35){gl_FragColor=vec4(acc,1.);return;}'+
        'float ws=1.;'+
        'for(int k=0;k<14;k++){'+
          'float a=float(k)*2.39996;float r=c0*sqrt((float(k)+.5)/14.);'+
          'vec2 o=floor(vec2(cos(a),sin(a))*r+.5)/size;'+
          'vec2 u=clamp(uv+o,0.,1.);float rr=max(length(o*size),.001);'+
          'float w=min(1.,(coc(u,p)+.5)/(rr+.5));'+                                                           // sharp things in front do not bleed into the blur behind them
          'acc+=texture2D(tex,u).rgb*w;ws+=w;}'+
        'gl_FragColor=vec4(acc/ws,1.);}',
    depthTest:false,depthWrite:false
  });
  function expoPasses(src){   // meters the picture and eases the exposure; the final pass reads the result
    const u=mat.uniforms;
    if(expoAmt<=0){u.expoK.value=0;exInit=true;return;}
    u.expoK.value=expoAmt;
    mfirst.uniforms.aspect.value=camera.aspect;
    run(mfirst,mt[0],src.texture);
    for(let i=1;i<mt.length;i++)run(mavg,mt[i],mt[i-1].texture);
    const au=amat.uniforms;au.meter.value=mt[mt.length-1].texture;au.prev.value=exA.texture;au.dt.value=frameDt;au.fresh.value=exInit?1:0;
    run(amat,exB,null);exInit=false;const t=exA;exA=exB;exB=t;
    u.expo.value=exA.texture;
  }
  function focusPass(){   // moves the focus motor one step
    const u=afmat.uniforms;u.dep.value=rt.depthTexture;u.prev.value=fcA.texture;u.near.value=camera.near;u.far.value=camera.far;u.dt.value=frameDt;u.fresh.value=fcInit?1:0;
    run(afmat,fcB,null);fcInit=false;const t=fcA;fcA=fcB;fcB=t;
  }
  function glowPasses(src){   // builds the glow and flare textures; the final pass reads them
    const bl=bloomAmt>0,fl=flareAmt>0,u=mat.uniforms;
    u.bloomK.value=bl?bloomAmt*BLOOM_GAIN:0;u.flareK.value=fl?flareAmt*FLARE_GAIN:0;
    if(!b1)return;
    expoPasses(src);
    if(bl){
      const du=dmat.uniforms,gd=gmat.uniforms.dir.value;
      du.texel.value.set(1/src.width,1/src.height);du.thr.value=BLOOM_THRESH;run(dmat,b1,src.texture);   // 1. the bright parts, at half size
      gd.set(1.5,0);run(gmat,b2,b1.texture);gd.set(0,1.5);run(gmat,b1,b2.texture);                     // 2. blurred: the tight glow
      du.texel.value.set(1/b1.width,1/b1.height);du.thr.value=-1;run(dmat,c1,b1.texture);              // 3. shrunk again to quarter size ...
      gd.set(1.5,0);run(gmat,c2,c1.texture);gd.set(0,1.5);run(gmat,c1,c2.texture);                     //    ... and blurred: the wide glow
    }
    if(fl){flareSources();const fu=fmat.uniforms;fu.aspect.value=camera.aspect;fu.near.value=camera.near;fu.far.value=camera.far;run(fmat,f1,null);}   // 4. the flare, from the lamps
  }
  return{
    setBloom(v){bloomAmt=Math.max(0,Math.min(1,v));},
    setExposure(v){expoAmt=Math.max(0,Math.min(1,v));},
    setFocus(v){focusAmt=Math.max(0,Math.min(1,v));},
    setFlare(v){flareAmt=Math.max(0,Math.min(1,v));},
    setBlur(v){blurAmt=Math.max(0,Math.min(1,v));},
    setOverlay(f){overlay=f;},
    setChase(v){mat.uniforms.chase.value=v;},
    setDither(v){mat.uniforms.dither.value=v;},
    setSize(w,h,scale){
      rt.dispose();rt.depthTexture.dispose();rt=mk(w,h);
      if(rt2)rt2.dispose();rt2=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,format:THREE.RGBAFormat});   // the blurred picture (the gun is drawn onto this one)
      rtH=h;bmat.uniforms.tex.value=rt.texture;bmat.uniforms.size.value.set(w,h);
      for(const t of [b1,b2,c1,c2,f1,rt3,exA,exB,fcA,fcB,...mt])if(t)t.dispose();
      const hw=Math.ceil(w/2),hh=Math.ceil(h/2),qw=Math.ceil(w/4),qh=Math.ceil(h/4);
      b1=mkG(hw,hh);b2=mkG(hw,hh);c1=mkG(qw,qh);c2=mkG(qw,qh);f1=mkG(hw,hh);
      rt3=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,format:THREE.RGBAFormat});   // the picture after the autofocus blur (the gun is drawn onto this one)
      mt=[];{let cw=w,ch=h;do{cw=Math.ceil(cw/4);ch=Math.ceil(ch/4);mt.push(mkT(cw,ch,true));}while(cw>1||ch>1);}   // the brightness meter: shrinks the picture 4x at a time down to one pixel
      exA=mkT(1,1);exB=mkT(1,1);fcA=mkT(2,1);fcB=mkT(2,1);exInit=fcInit=true;   // exposure state, focus state
      mat.uniforms.glowA.value=b1.texture;mat.uniforms.glowB.value=c1.texture;mat.uniforms.flr.value=f1.texture;
      fmat.uniforms.dep.value=rt.depthTexture;fmat.uniforms.dsize.value.set(w,h);
      mat.uniforms.tex.value=rt.texture;mat.uniforms.size.value.set(w,h);mat.uniforms.scale.value=scale;
    },
    render(){
      const blur=blurPrep();
      renderer.setRenderTarget(rt);renderer.clear();renderer.render(scene,camera);
      let src=rt;
      if(blur){renderer.setRenderTarget(rt2);renderer.clear();renderer.render(bs,pc);src=rt2;}   // world -> blurred copy; the gun then goes on top of that
      if(focusAmt>0&&rt3){                                                                        // autofocus: move the focus motor, then blur by distance from the focus
        focusPass();const du=dofmat.uniforms;du.foc.value=fcA.texture;du.dep.value=rt.depthTexture;du.aspect.value=camera.aspect;du.near.value=camera.near;du.far.value=camera.far;
        du.aper.value=FOCUS_APERTURE*focusAmt;du.maxr.value=FOCUS_MAXR*focusAmt;du.edge.value=FOCUS_EDGE*focusAmt;
        run(dofmat,rt3,src.texture);src=rt3;
      }else fcInit=true;
      glowPasses(src);                                                                            // exposure + bloom + flare, made from the world picture only
      mat.uniforms.tex.value=src.texture;
      renderer.setRenderTarget(src);
      if(overlay)overlay();
      renderer.setRenderTarget(null);renderer.render(ps,pc);
    }
  };
})();



// the player constants live up here so the test world (inside the menu preview) can use the game's own numbers
const RAD=.45,SPEED=3,SPRINT=6.2,keys={};
const FLY_ACCEL=4,FLY_BRAKE=2.6,FLY_GRIP=16;   // how quickly a flyer reaches speed, glides to a stop, and responds when landed (higher = snappier)
const STAM={drain:14,fly:1.25,regenWalk:14,regenStill:24,delay:1,recover:30};   // per second: drain = sprinting, fly = a flyer just keeping itself in the air
const FLY_CRAWL=2.9,FLY_VENT_CRAWL=1.7;   // m/s a flyer crouch-walks, on open floor and inside a vent
const FLY_LAND=.5,FLY_RISE=.35,FLY_LANDED=.97;   // seconds to fly down to the floor and back up; how far down (0..1) counts as landed
const GUNCAM={pit:0,yaw:0,roll:0};   // how far a shot of your own gun throws your view (radians), set by GUN, added to the camera each frame
// ---------- camera bob: each character moves the view the way its own body would ----------
// CAT (walks): a real walking head bob. The head is lowest as each paw lands (a step lands every PI of the walk phase `bob`, the same phase the footstep sounds and splashes use) and highest mid-stride, it swings
// over the standing foot with a little roll toward that side, every landing adds a short thud and a nod, sprinting is bigger and leans forward, crouching is smaller and softer, and standing still it breathes.
// FLY (flies, and walks once landed): in the air it hovers, a slow drifting heave with a faint wing shiver; it leans into its speed, noses down as it speeds up and up as it brakes, and banks into sideways moves and turns.
// Landed (cr -> 1) it scuttles instead: quick, shallow tripod steps with a side wobble, a little surge and an odd twitch. Takeoff and touchdown each give it a kick. The two are blended by how far it has landed.
const BOB_SCALE=1;   // 0 turns the view bob off, 1 is the default, 1.5 is more
function makeBob(){return{t:0,sb:0,k:0,kv:0,pcr:0,burst:0,yaw:0,have:false,vf:0,acc:0,turn:0,y:0,lat:0,fwd:0,roll:0,pit:0};}
// S = {bob,m,spr,cr,vx,vz,yaw} (the player's or the mirror room's state). Fills B.y (m up), B.lat (m to the right), B.fwd (m forward), B.roll (rad, + tilts left) and B.pit (rad, + looks up)
function camBob(B,dt,ch,S){
  dt=Math.min(dt,.05);B.t+=dt;
  const t=B.t,PI=Math.PI,spr=S.spr,m=S.m,cr=Math.max(0,Math.min(1,S.cr));
  const imp=(ph,p0)=>{const x=ph/p0;return x*Math.exp(1-x);};   // 0 on the footfall, peaks p0 radians later, then dies away: the thud of a landing
  let y=0,lat=0,fwd=0,roll=0,pit=0;
  if(!ch.flies){
    const u=S.bob,ph=((u%PI)+PI)%PI;                          // footfall at ph = 0
    const a=m*(1+.6*spr)*(1-.4*cr),th=imp(ph,.45)*(1-.6*cr),br=(1-m)*(1-.3*cr);   // a = how strongly it is walking, th = the landing thud, br = how much it is just standing and breathing
    y=a*(-.02*Math.cos(2*u)-.014*th)+br*.0045*Math.sin(t*1.7);
    lat=-.014*a*Math.sin(u)+br*.003*Math.sin(t*.55+1.1);
    roll=.011*a*Math.sin(u)+br*.0016*Math.sin(t*.43);
    pit=-.006*a*th-.024*spr*m+br*.0012*Math.sin(t*1.7+.6);
  }else{
    const sn=Math.sin(S.yaw),cs=Math.cos(S.yaw),vf=-S.vx*sn-S.vz*cs,vr=S.vx*cs-S.vz*sn;   // speed along the view and across it (m/s)
    const base=SPEED*ch.speed,spd=Math.hypot(S.vx,S.vz);
    if(!B.have){B.have=true;B.vf=vf;B.yaw=S.yaw;B.pcr=cr;}
    const idt=Math.max(dt,.001);
    B.acc+=((vf-B.vf)/idt-B.acc)*(1-Math.exp(-dt*9));B.vf=vf;   // how fast its speed along the view is changing (m/s^2, smoothed)
    const dy=Math.atan2(Math.sin(S.yaw-B.yaw),Math.cos(S.yaw-B.yaw));B.yaw=S.yaw;
    B.turn+=(dy/idt-B.turn)*(1-Math.exp(-dt*7));                 // how fast it is turning (rad/s, smoothed)
    if(B.pcr<FLY_LANDED&&cr>=FLY_LANDED)B.kv-=.5;                // touchdown: a thump
    else if(B.pcr>=FLY_LANDED&&cr<FLY_LANDED){B.kv+=.35;B.burst=1;}   // takeoff: a hop and a burst of buzzing
    B.pcr=cr;
    for(let i=0;i<3;i++){const h=dt/3;B.kv+=(-260*B.k-11*B.kv)*h;B.k+=B.kv*h;}   // the kick is a damped spring, so it settles with a small wobble
    B.burst*=Math.exp(-dt*3);
    const air=1-cr;
    // ---- in the air: hover, shiver, lean, bank ----
    const vfn=Math.max(-1,Math.min(2.1,vf/base)),vrn=Math.max(-2,Math.min(2,vr/base)),sp1=Math.min(1,spd/base);
    const hover=.022*Math.sin(t*1.05)+.011*Math.sin(t*2.35+1.3)+.006*Math.sin(t*3.7+.4);   // slow, uneven heave: two or three drifts that never line up
    const buzz=.5*(Math.sin(t*57)+Math.sin(t*77.3+1))*(.0011+.0016*spr+.003*B.burst+.0006*sp1);   // faint wing shiver, louder when sprinting or just after takeoff
    const ya=hover+buzz-.02*spr;
    const la=.009*Math.sin(t*.73+.9);
    const pa=-.022*vfn-.0014*Math.max(-22,Math.min(22,B.acc))+.004*Math.sin(t*.8+.5)+.0006*Math.sin(t*63);
    const ra=-.05*vrn+Math.max(-.03,Math.min(.03,B.turn*.012))*(.35+.65*Math.min(1,spd/3))+.006*Math.sin(t*.9+2)+.0007*Math.sin(t*71);
    // ---- landed: scuttle on six legs (tripod gait: a step every PI, quick and shallow, never quite even) ----
    B.sb+=dt*(5+3.1*spd)*Math.min(1,spd/.6);
    const ph=((B.sb%PI)+PI)%PI,th=imp(ph,.55),ag=Math.min(1,spd/1.2),idle=1-ag;
    const irr=1+.25*Math.sin(t*3.3)+.12*Math.sin(t*7.9+1),tw=Math.pow(Math.max(0,Math.sin(t*.83+.4)),24)*Math.sin(t*31);   // tw = an occasional twitch while it stands
    const yg=ag*irr*(-.0055*Math.cos(2*B.sb)-.0045*th)+idle*(.0018*Math.sin(t*2.4)+.002*tw);
    const lg=-.011*ag*irr*Math.sin(B.sb);
    const fg=.006*ag*irr*Math.cos(2*B.sb+.6);
    const rg=.016*ag*irr*Math.sin(B.sb)+.008*idle*tw;
    const pg=-.007*ag*irr*th+idle*.0008*Math.sin(t*2.4+.5);
    y=air*ya+cr*yg+B.k;lat=air*la+cr*lg;fwd=cr*fg;roll=air*ra+cr*rg;pit=air*pa+cr*pg+1.2*B.k;
  }
  B.y=y*BOB_SCALE;B.lat=lat*BOB_SCALE;B.fwd=fwd*BOB_SCALE;B.roll=roll*BOB_SCALE;B.pit=pit*BOB_SCALE;
}
const PB=makeBob(),TB=makeBob();   // the game's bob state, and the mirror room's
// Gusts are switched off (FLY_GUST=0): a flyer flies perfectly steady. Raise FLY_GUST for smooth random gusts that push it around in the air.
const FLY_GUST=0,FLY_GUST_T=.8;   // how hard the gusts push (m/s^2, typical) and how long one lasts (s). 0 = steady flight, 4+ = wrestling it
const gaussR=()=>(Math.random()+Math.random()+Math.random()-1.5)*2;
function flyGust(S,dt,active){   // S = {vx,vz,cr,gx,gz}: nudges the velocity with a gust that wanders (an Ornstein-Uhlenbeck pull), fading to nothing as it lands
  if(!active){S.gx=0;S.gz=0;return;}   // staying still: no random gusts, so it just hovers in place and glides to a stop
  dt=Math.min(dt,.05);
  const a=Math.sqrt(2*dt/FLY_GUST_T)*FLY_GUST,d=Math.exp(-dt/FLY_GUST_T);
  S.gx=(S.gx||0)*d+a*gaussR();S.gz=(S.gz||0)*d+a*gaussR();
  const air=Math.pow(1-Math.max(0,Math.min(1,S.cr)),2);
  S.vx+=S.gx*dt*air;S.vz+=S.gz*dt*air;
}
// metres per second for a character: spr = how hard it is sprinting, cr = how crouched (both 0..1), vt = how far into a vent
function moveSpeed(ch,spr,cr,vt){
  const up=SPEED+(SPRINT-SPEED)*spr;
  if(!ch.flies)return up*(1-.5*cr+.2*vt)*ch.speed;   // crouch-walking is half speed
  const k=Math.max(0,Math.min(1,cr));
  return up*ch.speed*(1-k)+(FLY_CRAWL+(FLY_VENT_CRAWL-FLY_CRAWL)*vt)*k;   // a flyer blends from its flying speed to its own crawl speed as it lands
}
// ---------- menu preview: build this map, then glide a camera along a closed route through it (no player, creature or netcode) ----------
if(NET.preview){
  camera.rotation.order='YXZ';
  flash.intensity=0;   // no flashlight in the menu preview, just the ceiling lamps
  const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
  const open=(r,c)=>r>=0&&c>=0&&r<R&&c<C&&MAP[r][c]!=='#'&&MAP[r][c]!=='P';
  const flood=(sr,sc)=>{
    const d=new Int16Array(R*C).fill(-1),par=new Int32Array(R*C).fill(-1),q=[sr*C+sc];d[q[0]]=0;
    for(let h=0;h<q.length;h++){
      const k=q[h],r=(k/C)|0,c=k%C;
      for(const [dr,dc] of [[1,0],[-1,0],[0,1],[0,-1]]){const nr=r+dr,nc=c+dc,n=nr*C+nc;if(open(nr,nc)&&d[n]<0){d[n]=d[k]+1;par[n]=k;q.push(n);}}
    }
    return {d,par,q};
  };
  const pathTo=(par,from,to)=>{const o=[];for(let k=to;k!==from&&k>=0;k=par[k])o.push(k);return o.reverse();};   // cells after 'from', up to and including 'to'
  const first=START.r*C+START.c;
  let cur=first,prev=-1;const route=[first];
  for(let leg=0;leg<6;leg++){
    const f=flood((cur/C)|0,cur%C),last=leg===5;
    let pick=null;
    if(last)pick=pathTo(f.par,cur,first);
    else{
      const far=f.q.filter(k=>f.d[k]>=25&&f.d[k]<=75);
      for(let t=0;t<40&&far.length;t++){
        const cand=pathTo(f.par,cur,far[(Math.random()*far.length)|0]);
        if(cand.length&&cand[0]!==prev){pick=cand;break;}   // no turning round on the spot
      }
      if(!pick&&far.length)pick=pathTo(f.par,cur,far[0]);
    }
    if(!pick||!pick.length)break;
    prev=pick.length>1?pick[pick.length-2]:cur;cur=pick[pick.length-1];
    pick.forEach(k=>route.push(k));
  }
  if(route[route.length-1]===first)route.pop();
  let pts=route.map(k=>[(k%C)*CELL,((k/C)|0)*CELL]);
  const chaikin=pp=>{const o=[];for(let i=0;i<pp.length;i++){const a=pp[i],b=pp[(i+1)%pp.length];o.push([a[0]*.75+b[0]*.25,a[1]*.75+b[1]*.25],[a[0]*.25+b[0]*.75,a[1]*.25+b[1]*.75]);}return o;};
  if(pts.length>=3)pts=chaikin(chaikin(pts));    // round the corners (closed loop), still inside the corridors
  const cum=[0];for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+1)%pts.length];cum.push(cum[i]+Math.hypot(b[0]-a[0],b[1]-a[1]));}
  const total=Math.max(1,cum[cum.length-1]);
  const at=s=>{
    s=((s%total)+total)%total;
    let lo=0,hi=pts.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(cum[m]<=s)lo=m;else hi=m-1;}
    const a=pts[lo],b=pts[(lo+1)%pts.length],seg=cum[lo+1]-cum[lo]||1,k=(s-cum[lo])/seg;
    return [a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k];
  };
  // ---------- the test world (inventory > open test world): an endless white void with an endless white floor marked by a gray grid, and one big rectangular mirror ahead of you ----------
  // It runs on this preview's renderer, so it keeps the game's pixel and dither look. While it is open everything else in the scene is hidden (and put back when you leave), so none of the map shows.
  const VOID=(function(){
    const MW=18,MH=7.5,FT=.22,MZ=-10;                        // the mirror: width, height, frame thickness, and how far ahead of where you spawn it stands (metres)
    const DIM=.65;   // how bright the test world looks on screen: 1 = the old bright look, lower = dimmer (0.5 is quite dark)
    const dim=v=>{const p=Math.min(1,Math.max(0,1.15*((v-.5)*1.4+.5)));return (p*DIM/1.15-.5)/1.4+.5;};   // the same grey as v, but DIM times as bright after the game's contrast curve (contrast 1.4 around .5, then x1.15), so the floor, grid and sky keep their look relative to each other
    const FLR=dim(1),GR1=dim(.675),GR2=dim(.586),SK=dim(172/255);   // floor, thin grid line, thick grid line, sky
    const SKY=new THREE.Color(SK,SK,SK),FAR=400;               // light gray sky (this value comes out as a flat light gray after the game's contrast curve and dithering), and how far you can see (m)
    const root=new THREE.Group();root.visible=false;scene.add(root);
    const mine=new Set([root,camera]);                       // scene children that stay as they are when the map gets hidden
    // ---- the floor: one big plane that follows you, so it never ends. The grid is drawn in the shader from world position: 1 m lines, a darker line every 5 m. The far floor melts into the sky ----
    const fU={uCOn:{value:0},uCP:{value:new THREE.Vector4(0,1,0,0)},uSky:{value:SKY}};   // uCOn/uCP: the mirror's clip plane (everything behind the glass is left out of the reflection)
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(1200,1200),new THREE.ShaderMaterial({
      uniforms:fU,extensions:{derivatives:true},
      vertexShader:'varying vec3 vW;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
      fragmentShader:'uniform float uCOn;uniform vec4 uCP;uniform vec3 uSky;varying vec3 vW;'+
        'float ln(vec2 p,vec2 fw,float w){vec2 d=abs(fract(p-.5)-.5)/max(fw,vec2(1e-5));return clamp(w*.5+.5-min(d.x,d.y),0.,1.);}'+   // how much of a line w pixels wide covers this pixel
        'void main(){'+
          'vec2 p=vW.xz,fw=fwidth(p);'+
          'if(uCOn>.5&&dot(vW,uCP.xyz)+uCP.w<0.)discard;'+
          'float m=max(fw.x,fw.y);'+
          'float a=mix(ln(p,fw,1.),min(.5,.35*(fw.x+fw.y)),smoothstep(.3,.8,m));'+            // lines packed closer than a pixel or two blend into their average tone instead of shimmering or vanishing
          'float b=mix(ln(p/5.,fw/5.,1.5),min(.5,.5*(fw.x+fw.y)/5.),smoothstep(.3,.8,m/5.));'+
          'vec3 c=mix(vec3('+FLR.toFixed(4)+'),vec3('+GR1.toFixed(4)+'),a);c=mix(c,vec3('+GR2.toFixed(4)+'),b);'+
          'c=mix(c,uSky,smoothstep(120.,380.,distance(vW,cameraPosition)));'+   // the far floor melts into the sky
          'gl_FragColor=vec4(c,1.);}'
    }));
    floor.rotation.x=-Math.PI/2;floor.frustumCulled=false;root.add(floor);
    // ---- the mirror: the same real planar reflection as the spawn mirror above, but wide and rectangular, standing on the floor facing you ----
    const mg=new THREE.Group();mg.position.set(0,0,MZ);root.add(mg);
    const CY=FT+MH/2;
    const rt=new THREE.WebGLRenderTarget(512,512,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
    const tm=new THREE.Matrix4();
    const glass=new THREE.ShaderMaterial({
      uniforms:{tDiffuse:{value:rt.texture},textureMatrix:{value:tm}},
      vertexShader:'uniform mat4 textureMatrix;varying vec4 vUv;varying vec2 vP;void main(){vUv=textureMatrix*vec4(position,1.0);vP=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:'uniform sampler2D tDiffuse;varying vec4 vUv;varying vec2 vP;'+
        'float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}'+
        'void main(){vec4 c=texture2DProj(tDiffuse,vUv);vec2 d=vP-.5;'+
        'float v=clamp(1.-dot(d,d)*1.5,0.,1.);'+
        'float dirt=.9+.1*h(floor(vP*26.))+.06*h(floor(vP*210.));'+
        'float edge=smoothstep(.0,.07,min(min(vP.x,1.-vP.x),min(vP.y,1.-vP.y)));'+
        'gl_FragColor=vec4(c.rgb*1.38*v*dirt*(.55+.45*edge),1.);}'
    });
    const pane=new THREE.Mesh(new THREE.PlaneGeometry(MW,MH),glass);pane.position.set(0,CY,.025);mg.add(pane);
    const fm=new THREE.MeshBasicMaterial({color:0x2a2a2a});
    const fb=(w,h,d,x,y,z)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),fm);m.position.set(x,y,z);mg.add(m);};
    fb(MW+2*FT,FT,.14,0,CY+MH/2+FT/2,.07);fb(MW+2*FT,FT,.14,0,CY-MH/2-FT/2,.07);     // top and bottom of the frame
    fb(FT,MH,.14,-(MW/2+FT/2),CY,.07);fb(FT,MH,.14,MW/2+FT/2,CY,.07);                // left and right
    fb(MW+2*FT,MH+2*FT,.1,0,CY,-.05);                                                  // a solid back, so walking round it shows a slab and not a see-through pane
    mg.updateMatrixWorld(true);
    const N=new THREE.Vector3(0,0,1),Q=new THREE.Vector3();pane.getWorldPosition(Q);
    const clip=new THREE.Plane(N.clone(),-N.dot(Q)+.01);
    const vc=new THREE.PerspectiveCamera();vc.layers.enable(1);                        // layer 1: your own character, which only the reflection shows
    const view=new THREE.Vector3(),camPos=new THREE.Vector3(),look=new THREE.Vector3(),tgt=new THREE.Vector3();
    const rot=new THREE.Matrix4(),inv=new THREE.Matrix4(),pm=new THREE.Matrix4(),fr=new THREE.Frustum();
    function reflect(){
      camera.updateMatrixWorld();
      camPos.setFromMatrixPosition(camera.matrixWorld);
      view.subVectors(Q,camPos);
      if(view.dot(N)>0||view.lengthSq()>160000)return;            // behind the glass, or too far to matter
      inv.copy(camera.matrixWorld).invert();
      pm.multiplyMatrices(camera.projectionMatrix,inv);
      fr.setFromProjectionMatrix(pm);
      if(!fr.intersectsObject(pane))return;                      // not on screen: skip the second render
      view.reflect(N).negate().add(Q);
      rot.extractRotation(camera.matrixWorld);
      look.set(0,0,-1).applyMatrix4(rot).add(camPos);
      tgt.subVectors(Q,look).reflect(N).negate().add(Q);
      vc.position.copy(view);
      vc.up.set(0,1,0).applyMatrix4(rot).reflect(N);
      vc.lookAt(tgt);
      vc.far=camera.far;
      vc.updateMatrixWorld();
      vc.projectionMatrix.copy(camera.projectionMatrix);
      tm.set(.5,0,0,.5, 0,.5,0,.5, 0,0,.5,.5, 0,0,0,1);
      tm.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse).multiply(pane.matrixWorld);
      pane.visible=false;
      fU.uCOn.value=1;fU.uCP.value.set(N.x,N.y,N.z,-N.dot(Q)+.01);
      renderer.clippingPlanes=[clip];
      renderer.setRenderTarget(rt);renderer.clear();renderer.render(scene,vc);renderer.setRenderTarget(null);
      renderer.clippingPlanes=[];
      fU.uCOn.value=0;pane.visible=true;
    }
    // ---- your character, seen only in the mirror: the one picked in the inventory (an unowned pick falls back to the cat) ----
    const cats={};let cat=null,chr=CHARS[0];
    function setChar(){
      let id='cat';try{id=localStorage.getItem('pt_character')||'cat';}catch(_){}
      let ch=charById(id),own=ch.price===0;
      if(!own){try{own=(parseInt(localStorage.getItem('pt_char_'+ch.id),10)||0)>0;}catch(_){}}
      if(!own)ch=CHARS[0];
      if(!cats[ch.id]){cats[ch.id]=makeCat(1,ch.id);mine.add(cats[ch.id].grp);}
      for(const k in cats)cats[k].grp.visible=(k===ch.id);
      cat=cats[ch.id];chr=ch;
    }
    // ---- you: first person, WASD / arrows, shift to sprint, c to crouch, mouse look ----
    const T={x:0,z:0,yaw:0,pitch:0,ty:0,tp:0,m:0,spr:0,cr:0,cy:0,cv:0,bob:0,vx:0,vz:0,land:0,st:0,tired:false,wait:0},S={x:0,z:0,yaw:0,m:0,cr:0,spr:0,fy:0};
    const keys={};let on=false,paused=false,pausedAt=0,wasLocked=false,drag=false,crouchOn=false,exitCb=null,sv=null;
    const hid=[];                                              // the map's scene children that were visible when the test world opened
    const BX0=-(MW/2+FT)-RAD,BX1=MW/2+FT+RAD,BZ0=MZ-.1-RAD,BZ1=MZ+.14+RAD;   // the mirror's slab, grown by your body (RAD, as in the game): you cannot walk through it
    const hit=(x,z)=>x>BX0&&x<BX1&&z>BZ0&&z<BZ1;
    function update(dt){   // the game's own movement (updatePlayer), minus the maze: stamina, the crouch spring, a flyer's hover momentum and landing, and each character's speed
      const k=1-Math.exp(-dt/.04);                             // the same gentle glide on mouse look as the game
      T.ty+=((keys.ArrowLeft?1:0)-(keys.ArrowRight?1:0))*2*dt;
      T.yaw+=wrap(T.ty-T.yaw)*k;T.pitch+=(T.tp-T.pitch)*k;
      let f=((keys.KeyW||keys.ArrowUp)?1:0)-((keys.KeyS||keys.ArrowDown)?1:0),s=(keys.KeyD?1:0)-(keys.KeyA?1:0);
      const mag=Math.hypot(f,s);if(mag){f/=mag;s/=mag;}
      // sprint: hold Shift while moving forward; costs stamina, locked out while winded
      const crouching=crouchOn||(chr.flies&&T.tired);          // a flyer with no stamina left has to come down
      const sprinting=!!(keys.ShiftLeft||keys.ShiftRight)&&f>0&&!T.tired&&T.st>0&&!crouching;
      const winging=chr.flies&&(!crouching||T.cr<=FLY_LANDED);  // wings going: in the air, on the way down or taking off
      if(sprinting||winging){T.st=Math.max(0,T.st-(sprinting?STAM.drain:STAM.fly)*dt);T.wait=STAM.delay;}
      else if(T.wait>0)T.wait-=dt;
      else T.st=Math.min(chr.stam,T.st+(mag?STAM.regenWalk:STAM.regenStill)*dt);
      if(T.st<=0&&!T.tired){T.tired=true;if(chr.flies)crouchOn=true;}   // it stays down until you press c again
      if(T.tired&&T.st>=STAM.recover)T.tired=false;
      T.spr+=((sprinting?1:0)-T.spr)*Math.min(1,dt*6);
      // crouch: a slightly underdamped spring drives the camera height; a flyer instead flies down to the floor and back up
      if(chr.flies){T.land=Math.max(0,Math.min(1,T.land+(crouching?dt/FLY_LAND:-dt/FLY_RISE)));T.cy=T.cr=T.land*T.land*(3-2*T.land);T.cv=0;}
      else{const d=Math.min(dt,.03);T.cv+=(((crouchOn?1:0)-T.cy)*140-T.cv*14)*d;T.cy+=T.cv*d;T.cr=Math.max(0,Math.min(1,T.cy));}
      const spd=moveSpeed(chr,T.spr,T.cr,0);
      const sn=Math.sin(T.yaw),cs=Math.cos(T.yaw);
      let vx=(-sn*f+cs*s)*spd,vz=(-cs*f-sn*s)*spd;
      if(chr.flies){
        // hovering has momentum: it eases up to speed, curves through turns and glides to a stop. Landed (crouched) it grips the floor
        const rate=(mag?FLY_ACCEL:FLY_BRAKE)+(FLY_GRIP-(mag?FLY_ACCEL:FLY_BRAKE))*T.cr*T.cr*T.cr,kk=1-Math.exp(-rate*dt);
        T.vx+=(vx-T.vx)*kk;T.vz+=(vz-T.vz)*kk;flyGust(T,dt,mag);vx=T.vx;vz=T.vz;
      }
      if(!hit(T.x+vx*dt,T.z))T.x+=vx*dt;else T.vx=0;           // bumping the mirror drops the momentum into it, and you still slide along it
      if(!hit(T.x,T.z+vz*dt))T.z+=vz*dt;else T.vz=0;
      const moving=mag||(chr.flies&&Math.hypot(T.vx,T.vz)>1);   // a flyer keeps its flying animation while it is still gliding
      T.m+=((moving?1:0)-T.m)*Math.min(1,dt*8);
      if(mag)T.bob+=dt*(9+4*T.spr-3*T.cr);
      camBob(TB,dt,chr,T);                                       // the same camera bob as the game, for whichever character you picked
      const ts=Math.sin(T.yaw),tc=Math.cos(T.yaw);
      camera.position.set(T.x+tc*TB.lat-ts*TB.fwd,1.7-.75*T.cy+TB.y,T.z-ts*TB.lat-tc*TB.fwd);
      camera.rotation.set(T.pitch-T.cv*.008+TB.pit,T.yaw,TB.roll);   // the head dips a touch as you drop down / rise, plus the bob's nod and roll
      const fv=72+8*T.spr-4*T.cr;                              // sprinting widens the view a little, crouching narrows it
      if(Math.abs(camera.fov-fv)>.02){camera.fov=fv;camera.updateProjectionMatrix();}
      stamEl.classList.toggle('show',T.st<chr.stam-.5||T.tired);   // stamina bar: only visible when not full
      stamEl.classList.toggle('tired',T.tired);
      stamFill.style.transform='scaleX('+(T.st/chr.stam)+')';
    }
    // ---- pause: esc opens the game's own pause panel, whose button reads 'back to inventory' while you are here ----
    const stamEl=document.getElementById('stam'),stamFill=stamEl.firstChild;
    const pauseEl=document.getElementById('pause'),pauseBack=document.getElementById('pauseBack'),hintEl=document.getElementById('twhint');
    const clearKeys=()=>{for(const k in keys)keys[k]=false;drag=false;};
    const lock=()=>{try{const r=canvas.requestPointerLock();if(r&&r.catch)r.catch(()=>{});}catch(_){}};
    const unlock=()=>{if(document.pointerLockElement){try{document.exitPointerLock();}catch(_){}}};
    const setPause=v=>{
      if(v===paused)return;
      paused=v;pausedAt=performance.now();pauseEl.classList.toggle('on',v);
      if(v){clearKeys();unlock();}else lock();
    };
    const MOVE=['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];
    const onKeyCap=e=>{   // capture phase: while paused nothing else sees a key, only esc gets through, to resume
      if(!on)return;
      if(!paused){if(e.code==='Escape'&&!e.repeat)setPause(true);return;}
      e.stopImmediatePropagation();e.preventDefault();
      if(e.code==='Escape'&&!e.repeat&&performance.now()-pausedAt>250)setPause(false);
    };
    const onKeyDown=e=>{
      if(!on||paused)return;
      if(MOVE.includes(e.code)){keys[e.code]=true;hintEl.classList.add('off');e.preventDefault();}
      else if(e.code==='ShiftLeft'||e.code==='ShiftRight')keys[e.code]=true;
      else if(e.code==='KeyC'&&!e.repeat&&!e.ctrlKey&&!e.metaKey)crouchOn=!crouchOn;
    };
    const onKeyUp=e=>{keys[e.code]=false;};
    const onLockChange=()=>{   // esc while the mouse is captured only releases it (no key event), so a lost pointer lock opens the pause panel too
      const locked=document.pointerLockElement===canvas;
      if(on&&wasLocked&&!locked&&!paused)setPause(true);
      wasLocked=locked;
    };
    const onMove=e=>{
      if(!on||paused)return;
      if(document.pointerLockElement===canvas||drag){T.ty-=e.movementX*.0022;T.tp=Math.max(-1.2,Math.min(1.2,T.tp-e.movementY*.0022));hintEl.classList.add('off');}
    };
    const onDown=()=>{if(on&&!paused)drag=true;};
    const onUp=()=>{drag=false;};
    const onClick=()=>{if(on&&!paused)lock();};
    window.addEventListener('keydown',onKeyCap,true);window.addEventListener('keydown',onKeyDown);window.addEventListener('keyup',onKeyUp);
    window.addEventListener('blur',clearKeys);window.addEventListener('mousemove',onMove);window.addEventListener('mouseup',onUp);
    document.addEventListener('pointerlockchange',onLockChange);
    canvas.addEventListener('mousedown',onDown);canvas.addEventListener('click',onClick);
    function open(v,cb){
      if(v===on)return;
      if(v){
        on=true;paused=false;exitCb=cb||null;crouchOn=false;clearKeys();
        Object.assign(T,{x:0,z:0,yaw:0,pitch:0,ty:0,tp:0,m:0,spr:0,cr:0,cy:0,cv:0,bob:0,vx:0,vz:0,gx:0,gz:0,land:0,tired:false,wait:0});Object.assign(TB,makeBob());   // you spawn at the middle, looking straight at the mirror
        setChar();T.st=chr.stam;
        for(const c of scene.children){if(c.isLight||mine.has(c)||!c.visible)continue;c.visible=false;hid.push(c);}   // hide the map (lights stay, so nothing recompiles)
        root.visible=true;
        sv={bg:scene.background,fog:scene.fog?scene.fog.color.getHex():0,fd:scene.fog?scene.fog.density:0,far:camera.far};
        scene.background=SKY;if(scene.fog){scene.fog.color.copy(SKY);scene.fog.density=.002;}
        camera.far=FAR;camera.updateProjectionMatrix();
        hintEl.classList.remove('off');hintEl.classList.add('on');
        pauseBack.textContent='back to inventory';
        pauseBack.onclick=()=>{const f=exitCb;open(false);if(f)f();};
        lock();
      }else{
        on=false;paused=false;pauseEl.classList.remove('on');unlock();clearKeys();
        root.visible=false;for(const c of hid)c.visible=true;hid.length=0;
        if(sv){camera.far=sv.far;scene.background=sv.bg;if(scene.fog){scene.fog.color.setHex(sv.fog);scene.fog.density=sv.fd;}sv=null;}
        camera.fov=72;camera.updateProjectionMatrix();
        hintEl.classList.remove('on');stamEl.classList.remove('show','tired');
        pauseBack.textContent='back to menu';pauseBack.onclick=null;
        exitCb=null;
      }
    }
    return{
      on:()=>on,
      open,
      resize(w,h){rt.setSize(Math.max(64,w),Math.max(64,h));},
      tick(dt){
        update(dt);
        floor.position.set(T.x,0,T.z);
        S.x=T.x;S.z=T.z;S.yaw=T.yaw;S.m=T.m;S.cr=T.cr;S.spr=T.spr;
        cat.update(dt,S);
        reflect();POST.render();
      },
      dispose(){
        if(on)open(false);
        window.removeEventListener('keydown',onKeyCap,true);window.removeEventListener('keydown',onKeyDown);window.removeEventListener('keyup',onKeyUp);
        window.removeEventListener('blur',clearKeys);window.removeEventListener('mousemove',onMove);window.removeEventListener('mouseup',onUp);
        document.removeEventListener('pointerlockchange',onLockChange);
        canvas.removeEventListener('mousedown',onDown);canvas.removeEventListener('click',onClick);
      }
    };
  })();
  const resize=()=>{
    const w=window.innerWidth,h=window.innerHeight,pr=Math.min(window.devicePixelRatio||1,2);
    const sc=Math.max(2,Math.round(h/pixRows())),lw=Math.ceil(w/sc),lh=Math.ceil(h/sc);
    renderer.setPixelRatio(pr);renderer.setSize(w,h,false);
    POST.setSize(lw,lh,sc*pr);
    camera.aspect=w/h;camera.updateProjectionMatrix();
    MIRROR.resize(lw*2,lh*2);VOID.resize(lw*2,lh*2);
  };
  window.addEventListener('resize',resize);resize();
  // ---------- the shop: a little sewer room built far outside the map (so none of the map shows), with a shopkeeper cat behind a counter ----------
  // Built once with the preview. Its lamps sit at intensity 0 until the shop is opened, so opening it never changes the light count (no shader recompiles).
  const SHOP=(function(){
    const OX=-90,OZ=-90,RW=9,RD=8,RH=3.7;                    // room centre on the floor; width (x), depth (z), height
    const rg=(function(){let a=0x51a0b7;return()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};})();   // fixed layout every time
    const g=new THREE.Group();g.position.set(OX,0,OZ);g.visible=false;scene.add(g);
    // the same brick / floor / ceiling textures as the map, re-tiled for this room's size
    const tx=(t,rx,ry)=>{const c=t.clone();c.needsUpdate=true;c.wrapS=c.wrapT=THREE.RepeatWrapping;c.repeat.set(rx,ry);return c;};
    const surf=(t,rx,ry)=>{const m=tx(t,rx,ry);if(t.bumpTex)m.bumpTex=tx(t.bumpTex,rx,ry);return mk(m);};
    const wallA=surf(wallTex,RW/CELL,RH/H),wallB=surf(wallTex,RD/CELL,RH/H),floorM=surf(floorTex,RW/4,RD/4),ceilM=surf(ceilTex,RW/CELL,RD/CELL);
    const woodT=(function(){
      const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');
      x.fillStyle='#4a3e33';x.fillRect(0,0,64,64);
      for(let i=0;i<8;i++){x.fillStyle=i%2?'rgba(0,0,0,.18)':'rgba(255,255,255,.05)';x.fillRect(0,i*8,64,8);x.fillStyle='rgba(0,0,0,.55)';x.fillRect(0,i*8,64,1);}   // planks
      for(let i=0;i<260;i++){x.fillStyle=Math.random()<.6?'rgba(0,0,0,.25)':'rgba(255,255,255,.08)';x.fillRect(Math.random()*64|0,Math.random()*64|0,3+Math.random()*10|0,1);}   // grain
      const t=new THREE.CanvasTexture(c);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;t.wrapS=t.wrapT=THREE.RepeatWrapping;return t;
    })();
    const woodM=new THREE.MeshStandardMaterial({map:woodT,roughness:.9,metalness:0});
    const colM=c=>new THREE.MeshStandardMaterial({color:c,roughness:.85,metalness:.3});
    const rustM=colM(0x6a4630),greyM=colM(0x6c6c6a),darkM=colM(0x3c3c3c);
    const glassM=new THREE.MeshStandardMaterial({color:0x3f6050,roughness:.3,metalness:.1,emissive:0x0a140e});
    const bxx=(w,h,d,m,x,y,z,ry)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.position.set(x,y,z);if(ry)o.rotation.y=ry;g.add(o);return o;};
    const cyl=(r,h,m,x,y,z,seg)=>{const o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,seg||10),m);o.position.set(x,y,z);g.add(o);return o;};
    const pl=(w,h,m,x,y,z,rx,ry)=>{const o=new THREE.Mesh(new THREE.PlaneGeometry(w,h),m);o.position.set(x,y,z);o.rotation.set(rx||0,ry||0,0);g.add(o);return o;};
    // room shell
    pl(RW,RH,wallA,0,RH/2,-RD/2,0,0);pl(RW,RH,wallA,0,RH/2,RD/2,0,Math.PI);
    pl(RD,RH,wallB,-RW/2,RH/2,0,0,Math.PI/2);pl(RD,RH,wallB,RW/2,RH/2,0,0,-Math.PI/2);
    pl(RW,RD,floorM,0,0,0,-Math.PI/2,0);pl(RW,RD,ceilM,0,RH,0,Math.PI/2,0);
    for(const z of[-2.8,0,2.8])bxx(RW,.3,.36,woodM,0,RH-.17,z);                                  // ceiling beams
    // pipes: one across the back wall, one down the corner, one along the left wall
    {const o=cyl(.14,RW,pipeMat,0,RH-.5,-RD/2+.25);o.rotation.z=Math.PI/2;}
    {const o=cyl(.16,RH,pipeMat,-RW/2+.3,RH/2,-RD/2+.3);}
    {const o=cyl(.12,RD,pipeMat,-RW/2+.22,2.7,0);o.rotation.x=Math.PI/2;}
    for(const x of[-3,-1,1,3]){const o=cyl(.19,.1,pipeMat,x,RH-.5,-RD/2+.25);o.rotation.z=Math.PI/2;}
    // the sewer tunnel the shopkeeper's stock comes out of: a black opening in the back wall with a rusted flange and a puddle in front
    {
      const t=new THREE.Mesh(new THREE.CircleGeometry(1,24),new THREE.MeshBasicMaterial({color:0x000000}));t.position.set(3.1,1.25,-RD/2+.02);g.add(t);
      const r=new THREE.Mesh(new THREE.TorusGeometry(1.03,.1,8,28),rustM);r.position.set(3.1,1.25,-RD/2+.05);g.add(r);
      const w=new THREE.Mesh(new THREE.PlaneGeometry(1.9,3.4),new THREE.MeshBasicMaterial({color:0x090c0d,transparent:true,opacity:.88}));w.rotation.x=-Math.PI/2;w.position.set(3.1,.015,-RD/2+1.8);g.add(w);
      const w2=new THREE.Mesh(new THREE.PlaneGeometry(3.4,1.5),new THREE.MeshBasicMaterial({color:0x090c0d,transparent:true,opacity:.8}));w2.rotation.x=-Math.PI/2;w2.position.set(-1.2,.012,1.6);g.add(w2);
    }
    // counter
    const CZ=-.8;
    bxx(3.8,1,.9,woodM,0,.5,CZ);bxx(4.1,.09,1.15,woodM,0,1.045,CZ);bxx(3.9,.06,.02,darkM,0,.25,CZ+.46);bxx(3.9,.06,.02,darkM,0,.85,CZ+.46);
    bxx(.5,.18,.35,rustM,-1.3,1.18,CZ+.05,.2);bxx(.52,.04,.37,darkM,-1.3,1.29,CZ+.05,.2);                  // cash tin
    bxx(.36,.02,.26,greyM,1.1,1.1,CZ+.1,.5);bxx(.3,.02,.22,rustM,1.15,1.12,CZ+.1,-.3);                     // scrap sheets
    {const o=cyl(.05,.45,pipeMat,.55,1.14,CZ+.25);o.rotation.z=Math.PI/2;o.rotation.y=.4;}                  // pipe stub
    cyl(.09,.05,greyM,-.5,1.12,CZ+.2,12);cyl(.03,.05,greyM,-.5,1.17,CZ+.2,8);                               // service bell
    // shelves along the back wall, stocked with junk
    for(const y of[1.45,2.15]){
      bxx(6.2,.07,.45,woodM,-1.1,y,-RD/2+.26);
      for(let x=-4;x<=1.9;x+=.42){
        if(rg()<.2)continue;
        const k=rg(),top=y+.035;
        if(k<.4){const w=.22+rg()*.2,h=.18+rg()*.2;bxx(w,h,.2+rg()*.1,rg()<.5?rustM:greyM,x,top+h/2,-RD/2+.26,rg()*.6-.3);}   // tin / box
        else if(k<.7){const r=.08+rg()*.05,h=.2+rg()*.12;cyl(r,h,rg()<.5?greyM:darkM,x,top+h/2,-RD/2+.26);}                    // can
        else if(k<.9){cyl(.06,.26,glassM,x,top+.13,-RD/2+.26,8);cyl(.025,.1,glassM,x,top+.31,-RD/2+.26,6);}                    // bottle
        else bxx(.4,.3,.3,woodM,x,top+.15,-RD/2+.26,rg()*.4-.2);                                                                 // little crate
      }
    }
    for(const x of[-4.25,2.1])bxx(.1,2.3,.45,woodM,x,1.15,-RD/2+.26);                                         // shelf uprights
    // crates and a barrel
    bxx(.9,.9,.9,woodM,-3.4,.45,-2.9,.1);bxx(.8,.7,.8,woodM,-3.35,1.25,-2.85,.35);bxx(.7,.6,.7,woodM,-2.5,.3,-3.2,-.2);
    cyl(.42,1,rustM,3.3,.5,-3.1,14);cyl(.435,.06,darkM,3.3,.25,-3.1,14);cyl(.435,.06,darkM,3.3,.75,-3.1,14);
    // the sign: a black plate with a white border, on two chains
    const sg=document.createElement('canvas');sg.width=128;sg.height=32;
    const sdraw=()=>{const x=sg.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,128,32);x.strokeStyle='#fff';x.lineWidth=2;x.strokeRect(1,1,126,30);x.fillStyle='#fff';x.font='24px Pixel,monospace';x.textAlign='center';x.textBaseline='middle';x.fillText('shop',64,17);};
    sdraw();
    const st=new THREE.CanvasTexture(sg);st.magFilter=st.minFilter=THREE.NearestFilter;st.generateMipmaps=false;
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{sdraw();st.needsUpdate=true;});
    {
      const sign=new THREE.Mesh(new THREE.PlaneGeometry(2,.5),new THREE.MeshBasicMaterial({map:st,side:THREE.DoubleSide}));sign.position.set(0,3,-2.9);g.add(sign);
      for(const x of[-.85,.85])cyl(.012,.7,darkM,x,RH-.35-.0,-2.9,4);
    }
    // the hanging lamp over the counter (the light itself lives outside the group so it can stay in the scene at intensity 0)
    cyl(.015,.9,darkM,1.3,RH-.45,.2,4);
    {const sh=new THREE.Mesh(new THREE.ConeGeometry(.32,.26,12,1,true),new THREE.MeshStandardMaterial({color:0x2e2e2e,roughness:.7,metalness:.4,side:THREE.DoubleSide}));sh.position.set(1.3,RH-.95,.2);g.add(sh);}
    const bulbM=new THREE.MeshBasicMaterial({color:0xffd090});
    {const b=new THREE.Mesh(new THREE.SphereGeometry(.07,8,6),bulbM);b.position.set(1.3,RH-1.02,.2);g.add(b);}
    const LAMP_BASE=2.6,lamp=new THREE.PointLight(0xffb050,0,14,2);lamp.position.set(OX+1.3,RH-1.15,OZ+.2);scene.add(lamp);
    const fill=new THREE.PointLight(0x7fa0b0,0,9,2);fill.position.set(OX+3.1,1.7,OZ-3);scene.add(fill);   // cold light coming out of the tunnel
    // the shopkeeper: the player model, facing the customer from behind the counter
    const cat=makeCat(0);cat.grp.visible=false;
    const CS={x:OX,z:OZ+CZ-1,yaw:Math.PI,m:0,cr:0,spr:0,fy:0};
    let lv=1,lnext=0;
    return{
      set(on){g.visible=on;cat.grp.visible=on;lamp.intensity=on?LAMP_BASE:0;fill.intensity=on?.8:0;},
      tick(dt,ms,t){
        if(ms>lnext){lv=Math.random()<.3?.2+Math.random()*.5:1;lnext=ms+(lv<1?40+Math.random()*110:1000+Math.random()*3500);}   // the lamp flickers like the sewer ones
        lamp.intensity=LAMP_BASE*lv;bulbM.color.setRGB(lv,.82*lv,.56*lv);
        cat.update(dt,CS);
        const sw=Math.sin(t*.31);   // the camera drifts a little; the keeper sits right of centre so the panel on the left never covers them
        camera.position.set(OX-.25+sw*.18,1.5+Math.sin(t*1.1)*.012,OZ+2.9);
        camera.lookAt(OX-1.25+sw*.1,1.3,OZ-2);
      }
    };
  })();
  let shopOn=false;
  let dist=0,yaw=0,t=0,last=performance.now(),raf=0,dead=false;
  {const p0=at(0),p1=at(3.5);yaw=Math.atan2(-(p1[0]-p0[0]),-(p1[1]-p0[1]));}
  const tick=ms=>{
    if(dead)return;
    raf=requestAnimationFrame(tick);
    try{
      const dt=Math.min(.05,Math.max(0,(ms-last)/1000));last=ms;t+=dt;
      if(shopOn){SHOP.tick(dt,ms,t);POST.render();return;}   // in the shop: no gliding through the map, no mirror, just the shop room
      if(VOID.on()){VOID.tick(dt);return;}                      // in the test world: you walk it yourself
      dist+=1.4*dt;                                                   // slow walking pace
      const p=at(dist),q=at(dist+3.5);
      camera.position.set(p[0],1.7+floorY(p[0],p[1])+Math.sin(t*1.7)*.03,p[1]);
      const ty=Math.atan2(-(q[0]-p[0]),-(q[1]-p[1]))+.45*Math.sin(t*.35);   // look along the route, drifting a little left and right
      yaw+=wrap(ty-yaw)*Math.min(1,dt*1.6);
      camera.rotation.set(Math.sin(t*.27)*.05,yaw,0);
      for(const l of lights){
        if(l.flick&&ms>l.next){l.val=Math.random()<.45?.1+Math.random()*.4:1;l.next=ms+(l.val<1?40+Math.random()*120:700+Math.random()*3500);}
        l.L.intensity=l.base*l.val;l.fm.color.setRGB(l.val,FIXG*l.val,FIXB*l.val);l.sp.material.opacity=.5*l.val;
      }
      WATER.tick(dt);
      MIRROR.render();POST.render();
    }catch(e){if(!tick.err){tick.err=1;console.error('menu preview error',e);}}
  };
  raf=requestAnimationFrame(tick);
  return{
  setDither(v){POST.setDither(v);},
  setBlur(v){POST.setBlur(v);},   // live motion blur changes from the menu settings
  setBloom(v){POST.setBloom(v);},
  setExposure(v){POST.setExposure(v);},
  setFocus(v){POST.setFocus(v);},
  setFlare(v){POST.setFlare(v);},
  setPixel(){resize();},   // live pixelation changes from the menu settings   // live dither changes from the menu settings
  shop(v){v=!!v;if(v===shopOn)return;shopOn=v;SHOP.set(v);camera.fov=v?58:72;camera.updateProjectionMatrix();},   // switch between the gliding map view and the shop room
  testWorld(v,onBack){if(shopOn)return;VOID.open(!!v,onBack);},   // open / close the test world; onBack runs when its pause button (back to inventory) is pressed
  stop(){
    VOID.dispose();
    dead=true;cancelAnimationFrame(raf);window.removeEventListener('resize',resize);
    try{renderer.dispose();renderer.forceContextLoss();}catch(_){}
    if(canvas.parentNode)canvas.parentNode.removeChild(canvas);
  }};
}

// ---------- player ----------
// sprint now matches the creature's chase speed (V_CHASE) and lasts about 10s; run dry and you are winded until it refills a bit
const P={x:START.c*CELL,z:START.r*CELL,yaw:GEN.yaw,pitch:0,bob:0,m:0,st:0,spr:0,tired:false,wait:0,cr:0,cy:0,cv:0,vt:0,vx:0,vz:0,land:0};   // cr = how crouched you are (0..1); cy/cv = spring position/velocity that drives the camera height
camera.rotation.order='YXZ';
const hint=document.getElementById('hint');
hint.innerHTML=hint.innerHTML.replace('Find the 6 fuse boxes','Find the '+NFUSE+' fuse boxes');
function solid(x,z){   // walls, pillars and narrowed halls
  const c=Math.round(x/CELL),r=Math.round(z/CELL);
  if(r<0||c<0||r>=R||c>=C)return true;
  const ch=MAP[r][c];
  if(ch==='#')return AREA?!areaOpen(x,z):true;   // the air inside the hidden area is not rock (it still is for the player: see solidP)
  if(ch==='P')return Math.abs(x-c*CELL)<.75&&Math.abs(z-r*CELL)<.75;
  return false;
}
function free(x,z){
  return !(solid(x-RAD,z-RAD)||solid(x+RAD,z-RAD)||solid(x-RAD,z+RAD)||solid(x+RAD,z+RAD));
}

// ---------- vents, collision (player only: the creature keeps using solid()/free(), so it can never get in) ----------
function ductOpen(x,z){ // is this point inside a duct you can crawl through?
  const c=Math.round(x/CELL),r=Math.round(z/CELL);
  if(r<0||c<0||r>=R||c>=C)return false;
  const id=r*C+c;let m=VMASK[id];
  if(!m)return false;
  const e=VENTRY[id],cap=(e>=0&&!VOPEN[e])?VENTS.entries[e].bit:0,half=CELL/2;   // a closed entrance: the duct stops a hair short of its cover
  const lim=b=>b===cap?half-.15:half;                                            // (a thin band of solid wall in front of the cover also stops anyone getting in from the room side)
  const dx=x-c*CELL,dz=z-r*CELL,ax=Math.abs(dx),az=Math.abs(dz);
  if(ax<VHW&&az<VHW)return true;
  if(ax<VHW)return dz<0?!!(m&1)&&-dz<lim(1):!!(m&4)&&dz<lim(4);
  if(az<VHW)return dx>0?!!(m&2)&&dx<lim(2):!!(m&8)&&-dx<lim(8);
  return false;
}
function solidP(x,z){
  if(AREA){const q=aCell(x,z);if(q)return !onDeck(q);}   // inside the hidden area you can only stand on the catwalks
  return solid(x,z)&&!(P.cr>(ME.flies?FLY_LANDED:.5)&&ductOpen(x,z));
}   // you only fit through an open duct while crouched (a flyer has to land first)
function freeP(x,z){
  return !(solidP(x-RAD,z-RAD)||solidP(x+RAD,z-RAD)||solidP(x-RAD,z+RAD)||solidP(x+RAD,z+RAD));
}
function inVent(x,z){return ductOpen(x,z)||ductOpen(x-RAD,z-RAD)||ductOpen(x+RAD,z-RAD)||ductOpen(x-RAD,z+RAD)||ductOpen(x+RAD,z+RAD);}
const MOVE=['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];
window.addEventListener('keydown',e=>{
  if(MOVE.includes(e.code)){keys[e.code]=true;hint.classList.add('off');e.preventDefault();}
});
window.addEventListener('keydown',e=>{
  if(e.code==='KeyF'&&!e.repeat){flashOn=!flashOn;flash.intensity=flashOn?FL_ON:0;}
});
window.addEventListener('keydown',e=>{if(e.code==='ShiftLeft'||e.code==='ShiftRight')keys[e.code]=true;});
let crouchOn=false;   // C is a toggle: press to crouch, press again to stand. Kept apart from keys[], which is cleared on key release, pause and focus loss
window.addEventListener('keydown',e=>{if(e.code==='KeyC'&&!e.repeat&&!e.ctrlKey&&!e.metaKey)crouchOn=!crouchOn;});
window.addEventListener('keyup',e=>{keys[e.code]=false;});
window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
let drag=false;
canvas.addEventListener('mousedown',()=>{drag=true;});
window.addEventListener('mouseup',()=>{drag=false;});
canvas.addEventListener('click',()=>{
  if(CAUGHT)return;   // spectators keep a free cursor so the menu button can be clicked
  try{const r=canvas.requestPointerLock();if(r&&r.catch)r.catch(()=>{});}catch(_){}
});
// mouse look glides: the mouse moves a TARGET direction, and your view eases toward it. LOOK_GLIDE = how long (s) it takes to cover about two thirds of a turn.
// 0 = the old instant snap; around .02 is a hint of smoothing, .04 is gentle, .1 or more starts to feel floaty.
const LOOK_GLIDE=.04;
const LOOK={ty:null,tp:0,ay:0,ap:0};   // target yaw/pitch, and the yaw/pitch this smoothing last set (so a turn made by anything else is noticed)
function lookInit(){if(LOOK.ty===null){LOOK.ty=LOOK.ay=P.yaw;LOOK.tp=LOOK.ap=P.pitch;}}
function smoothLook(dt){
  lookInit();
  LOOK.ty+=wrapA(P.yaw-LOOK.ay);LOOK.tp+=P.pitch-LOOK.ap;   // something else turned you (arrow keys, being caught): carry the target along so it is not dragged back
  if(LOOK_GLIDE>0){const k=1-Math.exp(-dt/LOOK_GLIDE);P.yaw+=wrapA(LOOK.ty-P.yaw)*k;P.pitch+=(LOOK.tp-P.pitch)*k;}
  else{P.yaw=LOOK.ty;P.pitch=LOOK.tp;}
  LOOK.ay=P.yaw;LOOK.ap=P.pitch;
}
window.addEventListener('mousemove',e=>{
  if(document.pointerLockElement===canvas||drag){
    lookInit();
    LOOK.ty-=e.movementX*.0022;
    LOOK.tp=Math.max(-1.2,Math.min(1.2,LOOK.tp-e.movementY*.0022));
    hint.classList.add('off');
  }
});
const stamEl=document.getElementById('stam'),stamFill=stamEl.firstChild;
// ---------- chase camera: a dolly zoom when the creature starts chasing YOU, and a little extra contrast for as long as it lasts ----------
const CHFX={ch:0,t:9,cool:0,was:false,fov:0,back:0};
const DZ_FOV=20,DZ_BACK=.28,DZ_ATK=.14,DZ_REL=.95,DZ_COOLDOWN=6;   // FOV kick (degrees), pull-back (metres), snap-out time, ease-back time, min seconds between kicks
function chaseFx(dt){
  const on=!CAUGHT&&!WON&&MP.hunted()===1;                          // only when it is chasing me, not a teammate
  CHFX.cool=Math.max(0,CHFX.cool-dt);
  if(on&&!CHFX.was&&CHFX.cool<=0){CHFX.t=0;CHFX.cool=DZ_COOLDOWN;}
  CHFX.was=on;
  CHFX.ch+=((on?1:0)-CHFX.ch)*Math.min(1,dt*(on?3:1.2));            // contrast eases in fast, out slowly
  let k=0;
  if(CHFX.t<DZ_ATK+DZ_REL){
    CHFX.t+=dt;
    const t=CHFX.t,sm=u=>u*u*(3-2*u);
    k=t<DZ_ATK?sm(t/DZ_ATK):1-sm(Math.min(1,(t-DZ_ATK)/DZ_REL));   // snaps out, then eases back
  }
  CHFX.fov=DZ_FOV*k;CHFX.back=DZ_BACK*k;
  POST.setChase(CHFX.ch);
}
function updatePlayer(dt){
  smoothLook(dt);
  P.yaw+=((keys.ArrowLeft?1:0)-(keys.ArrowRight?1:0))*2*dt;
  let f=((keys.KeyW||keys.ArrowUp)?1:0)-((keys.KeyS||keys.ArrowDown)?1:0);
  let s=(keys.KeyD?1:0)-(keys.KeyA?1:0);
  const mag=Math.hypot(f,s);
  if(mag){f/=mag;s/=mag;}
  // sprint: hold Shift while moving forward; costs stamina, locked out while winded
  const inV=inVent(P.x,P.z);                                     // any part of you in a duct: you cannot stand up
  const crouching=crouchOn||inV||(ME.flies&&P.tired);                 // crouching cancels sprinting; a duct keeps you down whatever the toggle says, and so does a flyer running out of stamina
  const sprinting=!!(keys.ShiftLeft||keys.ShiftRight)&&f>0&&!P.tired&&P.st>0&&!crouching;
  const winging=ME.flies&&(!crouching||P.cr<=FLY_LANDED);            // wings going: in the air, on the way down or taking off
  if(sprinting||winging){
    P.st=Math.max(0,P.st-(sprinting?STAM.drain:STAM.fly)*dt);P.wait=STAM.delay;
  }else if(P.wait>0)P.wait-=dt;
  else P.st=Math.min(ME.stam,P.st+(mag?STAM.regenWalk:STAM.regenStill)*dt);
  if(P.st<=0&&!P.tired){P.tired=true;if(ME.flies)crouchOn=true;}      // out of breath; a flyer lands, and stays down until you press C again
  if(P.tired&&P.st>=STAM.recover)P.tired=false;
  P.spr+=((sprinting?1:0)-P.spr)*Math.min(1,dt*6);
  // crouch: a slightly underdamped spring drives the camera height, so dropping down and standing back up both overshoot a little
  if(ME.flies){P.land=Math.max(0,Math.min(1,P.land+(crouching?dt/FLY_LAND:-dt/FLY_RISE)));P.cy=P.cr=P.land*P.land*(3-2*P.land);P.cv=0;}   // a flyer flies down to the floor, easing out of the hover and into the touchdown
  else{const d=Math.min(dt,.03);P.cv+=(((crouching?1:0)-P.cy)*140-P.cv*14)*d;P.cy+=P.cv*d;P.cr=Math.max(0,Math.min(1,P.cy));}
  P.vt+=((ductOpen(P.x,P.z)?1:0)-P.vt)*Math.min(1,dt*6);   // 0..1: how far into a duct you are (lowers the view further, crawling is a bit quicker than a crouch-walk)
  const spd=moveSpeed(ME,P.spr,P.cr,P.vt)*(ME.flies?1:wade(P.x,P.z));   // flyers are not slowed by water
  const sn=Math.sin(P.yaw),cs=Math.cos(P.yaw);
  let vx=(-sn*f+cs*s)*spd,vz=(-cs*f-sn*s)*spd;   // the speed the keys are asking for
  if(ME.flies){
    // hovering has momentum: it eases up to speed, curves through turns and glides to a stop. Landed (crouched) it grips the floor, so ducts stay easy to steer
    const rate=(mag?FLY_ACCEL:FLY_BRAKE)+(FLY_GRIP-(mag?FLY_ACCEL:FLY_BRAKE))*P.cr*P.cr*P.cr,k=1-Math.exp(-rate*dt);   // it only gets that grip as it touches down
    P.vx+=(vx-P.vx)*k;P.vz+=(vz-P.vz)*k;flyGust(P,dt,mag);vx=P.vx;vz=P.vz;
  }
  if(freeP(P.x+vx*dt,P.z))P.x+=vx*dt;else P.vx=0;   // bumping a wall drops the momentum into it, and you still slide along it
  if(freeP(P.x,P.z+vz*dt))P.z+=vz*dt;else P.vz=0;
  const moving=mag||(ME.flies&&Math.hypot(P.vx,P.vz)>1);   // a flyer keeps its flying animation while it is still gliding
  P.m+=((moving?1:0)-P.m)*Math.min(1,dt*8);
  if(mag)P.bob+=dt*(9+4*P.spr-3*P.cr);
  // dolly zoom: the camera slides back a touch while the FOV kicks wide (never into a wall)
  const bk=CHFX.back;let bx=0,bz=0;
  if(bk>.001){bx=Math.sin(P.yaw)*bk;bz=Math.cos(P.yaw)*bk;if(!freeP(P.x+bx,P.z+bz)){bx*=.4;bz*=.4;if(!freeP(P.x+bx,P.z+bz)){bx=0;bz=0;}}}
  P.fy=floorY(P.x,P.z);camBob(PB,dt,ME,P);   // the view bobs the way this character's body moves: a cat's footfalls, a fly's hover in the air and its scuttle on the floor
  camera.position.set(P.x+bx+cs*PB.lat-sn*PB.fwd,Math.max(1.7+baseY(ME,P.fy,P.cr)-.75*P.cy-.3*P.vt+PB.y,P.fy<WL?WL+.25:-9),P.z+bz-sn*PB.lat-cs*PB.fwd);
  camera.rotation.set(P.pitch-P.cv*.008+PB.pit+GUNCAM.pit,P.yaw+GUNCAM.yaw,PB.roll+GUNCAM.roll);   // the head dips a touch as you drop down / rise, plus the bob's nod and roll
  // sprinting widens the view a little, crouching narrows it
  const fv=72+8*P.spr-4*P.cr+CHFX.fov;
  if(Math.abs(camera.fov-fv)>.02){camera.fov=fv;camera.updateProjectionMatrix();}
  // stamina bar: only visible when not full
  stamEl.classList.toggle('show',P.st<ME.stam-.5||P.tired);
  stamEl.classList.toggle('tired',P.tired);
  stamFill.style.transform='scaleX('+(P.st/ME.stam)+')';
}

// ---------- the creature (built from Creature.html, kept in its own scope) ----------
const CREATURE=(function(){
// PS1 look: snap vertices to a coarse screen grid in the vertex shader
const U={snap:{value:1},res:{value:new THREE.Vector2(320,240)}};
function patch(m){
  m.onBeforeCompile=s=>{
    s.uniforms.snap=U.snap;s.uniforms.res=U.res;
    s.vertexShader='uniform float snap;uniform vec2 res;\n'+s.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nif(snap>.5){vec2 g=res*.5;gl_Position.xy=floor(gl_Position.xy/gl_Position.w*g+.5)/g*gl_Position.w;}');
    // the creature keeps its original black-and-white look even though the world now has colour
    s.fragmentShader=s.fragmentShader.replace('#include <dithering_fragment>','#include <dithering_fragment>\ngl_FragColor.rgb=vec3(dot(gl_FragColor.rgb,vec3(.299,.587,.114)));');
  };
  return m;
}
// tiny nearest-filtered textures
function tex(base,blots,veins,S=64){
  const c=document.createElement('canvas');c.width=c.height=S;const g=c.getContext('2d');
  g.fillStyle=base;g.fillRect(0,0,S,S);
  for(let i=0;i<blots;i++){
    g.fillStyle='rgba('+(6+Math.random()*14|0)+','+(2+Math.random()*4|0)+','+(2+Math.random()*4|0)+','+(.25+Math.random()*.4)+')';
    g.beginPath();g.arc(Math.random()*S,Math.random()*S,2+Math.random()*7,0,7);g.fill();
  }
  g.strokeStyle='rgba(2,0,3,.6)';g.lineWidth=1;
  for(let i=0;i<veins;i++){
    g.beginPath();let x=Math.random()*S,y=Math.random()*S;g.moveTo(x,y);
    for(let k=0;k<5;k++){x+=Math.random()*12-6;y+=Math.random()*12-6;g.lineTo(x,y);}g.stroke();
  }
  const d=g.getImageData(0,0,S,S),p=d.data;
  for(let i=0;i<p.length;i+=4){const n=(Math.random()-.5)*36;p[i]+=n;p[i+1]+=n;p[i+2]+=n;}
  g.putImageData(d,0,0);
  const t=new THREE.CanvasTexture(c);
  t.magFilter=t.minFilter=THREE.NearestFilter;t.wrapS=t.wrapT=THREE.RepeatWrapping;return t;
}
const lam=t=>patch(new THREE.MeshLambertMaterial({map:t,flatShading:true}));
const skin=lam(tex('#070708',26,14)),bone=lam(tex('#0e0e0f',6,0)),mouth=lam(tex('#25070a',10,6));
const glow=patch(new THREE.MeshBasicMaterial({color:0xb8a86c,fog:false}));
const black=patch(new THREE.MeshBasicMaterial({color:0x000000}));
// helpers
const Y=new THREE.Vector3(0,1,0);
function seg(a,b,r1,r2,m,n=5){
  const A=new THREE.Vector3(...a),B=new THREE.Vector3(...b),d=B.clone().sub(A),L=d.length();
  const o=new THREE.Mesh(new THREE.CylinderGeometry(r2,r1,L,n,1),m);
  o.position.copy(A).add(B).multiplyScalar(.5);o.quaternion.setFromUnitVectors(Y,d.normalize());return o;
}
function M(g,m,p,s){const o=new THREE.Mesh(g,m);o.position.set(...p);if(s)o.scale.set(...s);return o;}
const sph=(r,w=6,h=5)=>new THREE.SphereGeometry(r,w,h);

// ---------- creature (faces +Z) ----------
const root=new THREE.Group();scene.add(root);

const pel=new THREE.Group();pel.position.set(0,1,0);root.add(pel);
const tor=new THREE.Group();pel.add(tor);   // pivots at the pelvis: tor.rotation.x is the lean (0 = standing straight up)
tor.add(M(new THREE.CylinderGeometry(.24,.17,.6,6),skin,[0,.3,0],[1,1,.62]));
tor.add(M(sph(.17),skin,[0,0,0],[1.1,.8,.8]));
for(let i=0;i<5;i++){ // exposed ribs
  const y=.15+i*.09,t=M(new THREE.TorusGeometry(.18+.07*(y/.6),.016,4,8),bone,[0,y,0],[1,.68,1]);t.rotation.x=Math.PI/2;tor.add(t);
}
for(let i=0;i<6;i++){const y=.1+i*.09;tor.add(M(sph(.03,4,3),bone,[0,y,-(.17+.07*(y/.6))*.62-.01]));} // spine spikes
tor.add(seg([0,.5,0],[0,.78,.04],.05,.04,skin)); // neck
// head
const head=new THREE.Group();head.position.set(0,.78,.04);head.scale.setScalar(.5);tor.add(head);
head.add(M(sph(.26,7,5),skin,[0,.28,0],[.95,1.25,.85]));
// face cut out of a photo (unlit so it glows out of the black): upper face is fixed to the skull, the lower jaw slides down to open the mouth
const faceMat=src=>{const t=new THREE.TextureLoader().load(src);t.magFilter=t.minFilter=THREE.NearestFilter;return patch(new THREE.MeshBasicMaterial({map:t,alphaTest:.5}));};


const HINGE=.17,FW=.5,UH=.426,JH=.828,PADU=.359,JDROP=.12;
const fu=new THREE.Mesh(new THREE.PlaneGeometry(FW,UH),faceMat(FACE_UP));fu.position.set(0,HINGE+UH/2,.225);head.add(fu);
const jaw=new THREE.Group();jaw.position.set(0,HINGE,0);head.add(jaw);
const fj=new THREE.Mesh(new THREE.PlaneGeometry(FW,JH),faceMat(FACE_JAW));fj.position.set(0,PADU-JH/2,.219);jaw.add(fj);
// black mouth interior fills the gap between upper face and jaw when the jaw drops past the photo's open mouth
const mouthIn=new THREE.Mesh(new THREE.PlaneGeometry(.42,1),patch(new THREE.MeshBasicMaterial({color:0x000000})));mouthIn.position.z=.212;head.add(mouthIn);
// arms: upper arm .33, forearm .30, hand .2 (fingertips hang to mid-thigh, like a person's)
function arm(s){
  const g=new THREE.Group();g.position.set(.27*s,.52,0);tor.add(g);
  g.add(M(sph(.07),skin,[0,0,0]));g.add(seg([0,0,0],[0,-.33,0],.065,.05,skin));
  const fg=new THREE.Group();fg.position.set(0,-.33,0);g.add(fg);
  fg.add(M(sph(.055),skin,[0,0,0]));fg.add(seg([0,0,0],[0,-.3,0],.05,.035,skin));
  const h=new THREE.Group();h.position.set(0,-.3,0);fg.add(h);
  h.add(M(sph(.05),skin,[0,-.03,0],[1,1.2,.7]));
  for(let i=0;i<4;i++){const x=(i-1.5)*.03;h.add(seg([x,-.05,0],[x*1.3,-.22-(i%2)*.04,.025],.016,.004,bone,4));}
  return{g,fg};
}
const AL=arm(-1),AR=arm(1);
// legs: thigh .47, shin .45, hip about 1m up. g = hip, k = knee, f = foot
function leg(s){
  const g=new THREE.Group();g.position.set(.11*s,1,0);root.add(g);
  g.add(M(sph(.09),skin,[0,0,0]));g.add(seg([0,0,0],[0,-.47,0],.095,.065,skin,6));
  const k=new THREE.Group();k.position.set(0,-.47,0);g.add(k);
  k.add(M(sph(.065),skin,[0,0,0]));k.add(seg([0,0,0],[0,-.45,0],.065,.042,skin));
  const f=new THREE.Group();f.position.set(0,-.45,0);k.add(f);
  f.add(seg([0,0,0],[0,-.05,.19],.04,.03,skin));
  for(let i=-1;i<=1;i++)f.add(seg([i*.03,-.05,.18],[i*.05,-.06,.3],.02,.004,bone,4));
  return{g,k,f};
}
const LL=leg(-1),LR=leg(1);


const SCREAM=false;let mode='idle',mt=0,yaw=0,snap=0,hipS=1;const CHASE_HIP=.9;
const hash=n=>{const x=Math.sin(n*12.9898)*43758.5453;return x-Math.floor(x);};
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const cur={tx:.02,ty:0,hx:0,hy:0,hz:0,jaw:.35,alx:0,alz:-.05,afl:-.1,arx:0,arz:.05,afr:-.1,ll:0,lr:0,kl:0,kr:0,ry:0,rz:0};
// angles: hip/shoulder + swings the limb BACK, elbow/knee - bends forward (elbow) / + bends back (knee)
function pose(t,tg){
  const st=Math.floor(t*12),r=n=>hash(st*7.13+n);
  const camYaw=Math.max(-1.3,Math.min(1.3,wrap(yaw)));
  if(mode==='idle'){
    // stands tall and still; head slowly turns to stare at you, with a rare one-frame twitch
    const tw=(t%3.7)<.12&&hash(Math.floor(t/3.7))>.4;
    Object.assign(tg,{tx:.02+Math.sin(t*1.2)*.01,ty:0,hx:Math.sin(t*1.2)*.01,hy:camYaw,hz:tw?.4:.05,jaw:.35+Math.sin(t*.8)*.03+(tw?.3:0),
      alx:Math.sin(t*.7)*.02,alz:-.05,afl:-.1,arx:Math.sin(t*.7+1)*.02,arz:.05,afr:-.1,ll:0,lr:0,kl:0,kr:0,ry:0,rz:0});
  }else if(mode==='walk'){
    // upright walk: opposite arm and leg swing, knees bend on the swing, head tracking you
    const ph=t*4.2,s=Math.sin(ph),c=Math.cos(ph);
    Object.assign(tg,{tx:.06,ty:s*.06,hx:Math.sin(t*2.1)*.03,hy:camYaw*.5+Math.sin(t*.9)*.1,hz:s*.04,jaw:.4+Math.sin(t*1.3)*.04,
      alx:s*.4,alz:-.06,afl:-.25-Math.max(0,-s)*.35,arx:-s*.4,arz:.06,afr:-.25-Math.max(0,s)*.35,
      ll:-s*.45,lr:s*.45,kl:Math.max(0,c)*.8,kr:Math.max(0,-c)*.8,ry:0,rz:s*.02});
  }else if(mode==='stalk'){
    // slow, deliberate creep: leaning in from the hips, chin down, hands curled in front
    const ph=t*1.8,s=Math.sin(ph),c=Math.cos(ph);
    Object.assign(tg,{tx:.28+s*.02,ty:s*.05,hx:.25,hy:camYaw*.8+Math.sin(t*.5)*.12,hz:Math.sin(t*.6)*.12,jaw:.6+(r(1)-.5)*.1,
      alx:-.3+s*.25,alz:-.2,afl:-.55,arx:-.3-s*.25,arz:.2,afr:-.55,
      ll:-s*.38,lr:s*.38,kl:Math.max(0,c)*.7,kr:Math.max(0,-c)*.7,ry:0,rz:s*.025});
  }else if(mode==='stun'){
    // STUNNED (not used by the game yet: CREATURE.setMode('stun')). First half a second: a hard recoil, head snapped back, jaw wide, arms flung out.
    // After that: dazed, swaying, hands clutching its head, knees sagging, with a sharp spasm every 1.3 s.
    const k=n=>hash(Math.floor(t*30)*3.1+n)-.5;
    if(mt<.45){
      const sh=1-mt/.45;
      Object.assign(tg,{tx:-.2+k(1)*.2*sh,ty:k(2)*.5*sh,hx:-.7+k(3)*.3*sh,hy:k(4)*.5*sh,hz:k(5)*.4*sh,jaw:1.3,
        alx:-.3,alz:-.7,afl:-.3+k(6)*sh,arx:-.3,arz:.7,afr:-.3+k(7)*sh,ll:.35,lr:-.25,kl:.3,kr:.15,ry:0,rz:k(8)*.15*sh});
    }else{
      const w=t*2.2,sp=(t%1.3)<.1;
      Object.assign(tg,{tx:.4+Math.sin(w)*.1,ty:Math.sin(t*1.5)*.25,hx:.15+Math.sin(t*2.7)*.12-(sp?.3:0),hy:Math.sin(t*1.3)*.5+(r(1)-.5)*.08,hz:Math.sin(t*1.9)*.25+(sp?.15:0),jaw:.55+Math.sin(t*3.1)*.08+(sp?.35:0),
        alx:-.8,alz:-.3+Math.sin(t*3)*.05,afl:-2.3+Math.sin(t*3.4)*.1,arx:-.8,arz:.3+Math.sin(t*3+1.5)*.05,afr:-2.3+Math.sin(t*3.4+1.5)*.1,
        ll:Math.sin(w)*.2,lr:-Math.sin(w)*.2,kl:.55+Math.sin(w)*.1,kr:.55-Math.sin(w)*.1,ry:0,rz:Math.sin(w)*.06});
    }
  }else{
    // CHASE, Officer Earl style: dead upright, torso rigid, head locked on you and level, jaw hanging open and still, elbows fixed at exactly 90 degrees (the swinging knee bends to 90 too and holds it)
    // and pumping stiffly, knees driven high, perfectly even rhythm. No flailing, no wobble: it just comes straight at you.
    // The hips stay at one fixed height (CHASE_HIP), so there is no bounce at all. The planted leg flexes its knee just enough to keep the foot on the floor
    // (ik), the other leg drives its knee up.
    const p=t*15,s=Math.sin(p),c=Math.cos(p);
    const KNEE_LIFT=.9,sw=x=>KNEE_LIFT*Math.pow(Math.max(0,x),1.5);   // extra thigh lift on the swing leg, peaking mid-swing (about 70 degrees up at .9)
    const hl=s*.65-.1-sw(-c),hr=-s*.65-.1-sw(c);
    const ik=h=>Math.max(.12,Math.acos(Math.min(1,(CHASE_HIP-.06-.47*Math.cos(h))/.45))-h);
    Object.assign(tg,{tx:.09,ty:0,hx:0,hy:camYaw,hz:0,jaw:.85,
      alx:-s*.95,alz:-.04,afl:-Math.PI/2,arx:s*.95,arz:.04,afr:-Math.PI/2,
      ll:hl,lr:hr,kl:c>0?ik(hl):Math.min(Math.PI/2,.12+(-c)*20),kr:c<0?ik(hr):Math.min(Math.PI/2,.12+c*20),ry:0,rz:0});
  }
}
function anim(dt,t){
  mt+=dt;
  const tg={};pose(t,tg);
  const a=mode==='chase'?1:1-Math.exp(-dt*(mode==='stalk'?2.5:mode==='stun'?(mt<.45?16:6):3));
  for(const k in tg)cur[k]+=(tg[k]-cur[k])*a;
  tor.rotation.x=cur.tx;tor.rotation.y=cur.ty;
  head.rotation.set(cur.hx-cur.tx,cur.hy,cur.hz);   // hx is relative to the world, so the lean is subtracted
  snap=Math.max(0,snap-.08);
  const op=Math.max(0,Math.min(2.2,(cur.jaw-.3)/.6-snap*.8));jaw.position.y=HINGE+(op<1?JDROP*(1-op):-(op-1)*.5);
  const gap=HINGE-jaw.position.y;mouthIn.visible=gap>.002;mouthIn.scale.y=Math.max(gap,.001);mouthIn.position.y=(HINGE+jaw.position.y)/2;
  AL.g.rotation.set(cur.alx-cur.tx,0,cur.alz);AL.fg.rotation.x=cur.afl;
  AR.g.rotation.set(cur.arx-cur.tx,0,cur.arz);AR.fg.rotation.x=cur.afr;
  for(const[L,h,kn]of[[LL,cur.ll,cur.kl],[LR,cur.lr,cur.kr]]){L.g.rotation.x=h;L.k.rotation.x=kn;L.f.rotation.x=-(h+kn)*.7;}
  // plant the feet: the hips sit at whatever height the lower of the two feet needs, so the body dips as the legs spread and never floats or sinks
  const reach=(h,kn)=>.47*Math.cos(h)+.45*Math.cos(h+kn),hipT=mode==='chase'?CHASE_HIP:.06+Math.max(reach(cur.ll,cur.kl),reach(cur.lr,cur.kr))+cur.ry;
  hipS+=(hipT-hipS)*Math.min(1,dt*20);   // quick smoothing so entering or leaving the chase does not pop
  pel.position.y=LL.g.position.y=LR.g.position.y=hipS;pel.rotation.z=cur.rz;
}
root.scale.setScalar(1);   // the model is built at real size now: about 2m tall
return{root,U,anim,setMode(m){if(m!==mode){mode=m;mt=0;}},setYaw(v){yaw=v;}};
})();

// ---------- creature AI: patrols, stalks, chases; plus the "seen and gone" watcher ----------
const wrapA=a=>Math.atan2(Math.sin(a),Math.cos(a));
const caughtEl=document.getElementById('caught');
let CAUGHT=false,WON=false,OVER=false;
const cell=(x,z)=>[Math.round(z/CELL),Math.round(x/CELL)];
const cpos=(r,c)=>({x:c*CELL,z:r*CELL});
const pass=(r,c)=>r>=0&&c>=0&&r<R&&c<C&&MAP[r][c]!=='#'&&MAP[r][c]!=='P';
const pick=a=>a[(Math.random()*a.length)|0];
function bfs(sr,sc){
  const d=new Int16Array(R*C).fill(-1),pv=new Int16Array(R*C).fill(-1),q=[sr*C+sc];d[q[0]]=0;
  for(let i=0;i<q.length;i++){
    const k=q[i],r=(k/C)|0,c=k%C;
    for(const[dr,dc]of[[1,0],[-1,0],[0,1],[0,-1]]){
      const nr=r+dr,nc=c+dc,nk=nr*C+nc;
      if(pass(nr,nc)&&d[nk]<0){d[nk]=d[k]+1;pv[nk]=k;q.push(nk);}
    }
  }
  return{d,pv};
}
function pathFrom(m,sr,sc,k){
  const p=[];if(m.d[k]<0)return p;
  while(k!==sr*C+sc){p.push([(k/C)|0,k%C]);k=m.pv[k];}
  return p.reverse();
}
function los(ax,az,bx,bz){
  const n=Math.ceil(Math.hypot(bx-ax,bz-az)/.5);
  for(let i=1;i<n;i++){const t=i/n;if(solid(ax+(bx-ax)*t,az+(bz-az)*t))return false;}
  return true;
}
function ring(minD,maxD,needLos,pred){
  const out=[];
  for(let r=0;r<R;r++)for(let c=0;c<C;c++){
    if(!pass(r,c))continue;
    const p=cpos(r,c),d=Math.hypot(p.x-P.x,p.z-P.z);
    if(d<minD||d>maxD)continue;
    if(needLos&&!los(p.x,p.z,P.x,P.z))continue;
    if(pred&&!pred(p,d))continue;
    out.push(p);
  }
  return out;
}
// ---------- equipped item: press V to use it (once per round): the smoke bomb or the flashbang ----------
// A round is one game from the moment it starts until you are caught, escape, or go back to the menu, so the "used" flag simply starts false every boot.
const SMOKE=(function(){
  const R_MAX=5.6,GROW=1.4,LIFE=20,FADE=5,PUFFS=28;           // radius (m), seconds to billow out, seconds it lasts, seconds it thins away at the end, sprites per cloud
  // ducts are open air up to their own low ceiling: a bomb thrown from (or into) an open one flies along it and clacks off the metal like any wall.
  // (same test the gun's ray uses for the duct crawler)
  const bSolid=(x,z,y)=>solid(x,z)&&!(ductOpen(x,z)&&y>0&&y<VH+.05);
  function ductLos(ax,az,bx,bz){   // a clear line along open ducts (and out through an open vent mouth): what lets a flash reach you inside a duct
    const n=Math.ceil(Math.hypot(bx-ax,bz-az)/.25);
    for(let i=1;i<n;i++){const t=i/n,x=ax+(bx-ax)*t,z=az+(bz-az)*t;if(solid(x,z)&&!ductOpen(x,z))return false;}
    return true;
  }
  const clouds=[],puffTex=(function(){                          // one soft round puff, shared by every sprite
    const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
    const gr=g.createRadialGradient(32,32,2,32,32,31);gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(.5,'rgba(255,255,255,.55)');gr.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=gr;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(c);
  })();
  const fogBase=new THREE.Color(HAZE),fogSmoke=new THREE.Color(0x70757a),FOG_D=.05;
  const fxEl=document.getElementById('smokefx'),hudEl=document.getElementById('itemhud'),flEl=document.getElementById('flashfx');
  let bomb=null,sk=0;
  const FLASH_RANGE=35,bursts=[],fv=new THREE.Vector3();   // flashbang: how far away you can still be dazzled (m), the bright burst sprites, a scratch vector
  let flA=0,flHold=0,flFade=1,flPeak=1;                    // white-out: current opacity, seconds it holds at full, seconds it takes to fade, strongest opacity of this flash
  const eff=c=>{const g=Math.min(1,c.age/GROW),e=1-(1-g)*(1-g),f=Math.min(1,Math.max(0,(LIFE-c.age)/FADE));return{r:R_MAX*(c.rs||1)*e*(f>0.35?1:f/0.35),a:f};};   // c.rs: a cloud set off inside a duct is a small one   // current radius and thickness
  // does a straight line from (ax,az) to (bx,bz) pass through smoke? Smoke does not leak through walls, and anyone right next to you is still seen.
  function blocks(ax,az,bx,bz){
    if(!clouds.length)return false;
    const dx=bx-ax,dz=bz-az,L2=dx*dx+dz*dz;
    if(L2<2.2*2.2)return false;
    for(const c of clouds){
      const r=eff(c).r*.9;if(r<1)continue;
      const t=Math.max(0,Math.min(1,((c.x-ax)*dx+(c.z-az)*dz)/L2)),qx=ax+dx*t,qz=az+dz*t;
      if(Math.hypot(qx-c.x,qz-c.z)<r&&los(c.x,c.z,qx,qz))return true;
    }
    return false;
  }
  function spawn(x,z){
    const grp=new THREE.Group();grp.position.set(x,floorY(x,z),z);scene.add(grp);
    const ps=[],rs=(solid(x,z)&&ductOpen(x,z))?.3:1;   // in a duct: small, low and fine-grained, so it fills the duct without puffing out through the walls
    for(let i=0;i<PUFFS;i++){
      const a=Math.random()*Math.PI*2,rr=Math.sqrt(Math.random())*.85;
      const m=new THREE.SpriteMaterial({map:puffTex,color:0x70757a,transparent:true,depthWrite:false,fog:false,opacity:0,rotation:Math.random()*6.28});
      const sp=new THREE.Sprite(m);grp.add(sp);
      ps.push({sp,m,ox:Math.cos(a)*rr,oz:Math.sin(a)*rr,oy:(.25+Math.random()*2.9)*rs,sz:(3.4+Math.random()*2.2)*(rs<1?.5:1),op:.42+Math.random()*.22,spin:(Math.random()-.5)*.25});
    }
    clouds.push({x,z,age:0,grp,ps,rs});
    SFX.hiss(x,z);
  }
  // the canister itself: olive-drab can with a yellow smoke band, a tapered steel shoulder, a fuse neck and a blinking red light. Built along the Y axis; the outer group faces the direction of travel and the inner one tumbles end over end.
  // the flashbang: a silver aluminium canister with black end caps, two rings of exhaust slots, a fuse head and a fast-blinking white light (same axes and tumbling as the smoke can)
  function makeFlashModel(){
    const mat=(col,met,rou)=>new THREE.MeshStandardMaterial({color:col,metalness:met,roughness:rou});
    const out=new THREE.Group(),tum=new THREE.Group();out.add(tum);
    const part=(geo,m,y)=>{const o=new THREE.Mesh(geo,m);o.position.y=y;tum.add(o);return o;};
    const steel=mat(0xb4b9be,.85,.38),dark=mat(0x16171a,.3,.7);
    part(new THREE.CylinderGeometry(.046,.046,.15,20),steel,0);                    // aluminium body
    part(new THREE.CylinderGeometry(.0475,.0475,.026,20),dark,.088);               // black top cap
    part(new THREE.CylinderGeometry(.0475,.0475,.026,20),dark,-.088);              // black base cap
    part(new THREE.CylinderGeometry(.03,.035,.02,16),mat(0x3a3d41,.85,.35),.111);  // fuse head
    part(new THREE.CylinderGeometry(.016,.016,.024,14),mat(0x2b2e31,.85,.4),.133); // fuse neck
    for(const y of[-.03,.03])for(let i=0;i<8;i++){                                 // two rings of exhaust slots
      const a=i/8*Math.PI*2,v=part(new THREE.BoxGeometry(.012,.026,.008),dark,y);
      v.position.x=Math.sin(a)*.0465;v.position.z=Math.cos(a)*.0465;v.rotation.y=a;
    }
    const led=part(new THREE.SphereGeometry(.01,10,8),new THREE.MeshBasicMaterial({color:0xffffff,fog:false}),.15);   // blinking light
    out.scale.setScalar(1.25);
    out.userData={tum,led};
    return out;
  }
  // the smoke canister: olive-drab can with a yellow smoke band, a tapered steel shoulder, a fuse neck and a blinking red light
  function makeBombModel(kind){
    if(kind==='flash')return makeFlashModel();
    const mat=(col,met,rou)=>new THREE.MeshStandardMaterial({color:col,metalness:met,roughness:rou});
    const out=new THREE.Group(),tum=new THREE.Group();out.add(tum);
    const part=(geo,m,y)=>{const o=new THREE.Mesh(geo,m);o.position.y=y;tum.add(o);return o;};
    part(new THREE.CylinderGeometry(.055,.055,.17,20),mat(0x4f5a46,.45,.6),0);                 // body
    part(new THREE.CylinderGeometry(.0585,.0585,.012,20),mat(0x2b2e31,.8,.4),-.08);            // base rim
    part(new THREE.CylinderGeometry(.0565,.0565,.024,20),mat(0xc9b24a,.2,.7),.03);             // smoke-colour band
    part(new THREE.CylinderGeometry(.036,.055,.022,20),mat(0x2b2e31,.8,.4),.096);              // tapered shoulder
    part(new THREE.CylinderGeometry(.02,.02,.028,16),mat(0x3a3d41,.85,.35),.121);              // fuse neck
    const led=part(new THREE.SphereGeometry(.011,10,8),new THREE.MeshBasicMaterial({color:0xff5a4a,fog:false}),.14);   // blinking light
    out.scale.setScalar(1.25);
    out.userData={tum,led};
    return out;
  }
  function disposeModel(o){o.traverse(n=>{if(n.geometry)n.geometry.dispose();if(n.material)n.material.dispose();});}
  // ---- bombs fly the same way on every screen: the thrower sends the START (position, velocity, tumble) and everyone else flies it themselves with the same physics on the same map.
  // The physics runs in fixed 1/120 s slices, so frame rate does not change where it ends up. Only the bang (below) is still the thrower's word.
  const BSTEP=1/120,rbombs={};   // physics slice (s); other players' bombs in flight, by thrower
  function newBomb(kind,s){   // s = {x,y,z,vx,vy,vz,ang,spin}
    const mesh=makeBombModel(kind);scene.add(mesh);
    const b={kind,mesh,led:mesh.userData.led,tum:mesh.userData.tum,x:s.x,y:s.y,z:s.z,vx:s.vx,vy:s.vy,vz:s.vz,t:0,rest:0,lastHit:-1,ang:s.ang,spin:s.spin,acc:0,grounded:false,done:false,face:Math.atan2(s.vx,s.vz)};
    mesh.position.set(b.x,b.y,b.z);mesh.rotation.y=b.face;b.tum.rotation.x=b.ang;
    return b;
  }
  function dropRemote(id){const b=rbombs[id];if(!b)return;scene.remove(b.mesh);disposeModel(b.mesh);delete rbombs[id];}
  function throwRemote(id,s){   // someone else threw one: fly it here too (it waits where it lands until their bang arrives)
    dropRemote(id);
    const b=newBomb(s.k==='flash'?'flash':'smoke',s);b.remote=true;b.wait=0;rbombs[id]=b;
    SFX.throwSnd(s.x,s.z);
  }
  function throwBomb(kind){   // kind: 'smoke' (default) or 'flash'; both are thrown, bounce and make the same throw / impact sounds
    kind=kind==='flash'?'flash':'smoke';
    const fx=-Math.sin(P.yaw)*Math.cos(P.pitch),fz=-Math.cos(P.yaw)*Math.cos(P.pitch),fy=Math.sin(P.pitch);
    let sx=P.x+fx*.5,sz=P.z+fz*.5;if(bSolid(sx,sz,camera.position.y-.15)){sx=P.x;sz=P.z;}       // hard against a wall: it leaves from your own spot (inside a duct, the metal is the wall)
    const q=v=>+v.toFixed(3);   // rounded first, so the copy everyone else flies starts from exactly the numbers yours does
    const s={x:q(sx),y:q(camera.position.y-.15),z:q(sz),vx:q(fx*11),vy:q(fy*11+2.6),vz:q(fz*11),ang:q(Math.random()*6.28),spin:q(11+Math.random()*3)};
    bomb=newBomb(kind,s);
    SFX.throwSnd();if(SMOKE.sendThrow)SMOKE.sendThrow(kind,s);
  }
  function explode(){
    const b=bomb,x=b.x,z=b.z;scene.remove(b.mesh);disposeModel(b.mesh);bomb=null;
    if(b.kind==='flash'){flashBurst(x,z);if(SMOKE.sendFlash)SMOKE.sendFlash(x,z);}   // flashbang: bang, burst of light, white-out for whoever is looking, blinds the creature
    else{spawn(x,z);if(SMOKE.send)SMOKE.send(x,z);}                                   // smoke bomb: a cloud
  }
  // a flashbang going off at (x,z): runs on every player's screen (the thrower's own and, through the database, everyone else's)
  function flashBurst(x,z){
    SFX.flashBoom(x,z);
    const m=new THREE.SpriteMaterial({map:puffTex,color:0xffffff,transparent:true,depthWrite:false,fog:false,blending:THREE.AdditiveBlending});   // a bright burst everyone nearby can see
    const sp=new THREE.Sprite(m);sp.position.set(x,floorY(x,z)+.5,z);sp.scale.set(1.5,1.5,1);scene.add(sp);bursts.push({sp,m,age:0});
    if(!WON&&!CAUGHT){                                                                 // looking at it (on screen, nothing in the way, in range): your screen flashes white
      const d=Math.hypot(x-P.x,z-P.z);
      if(d<FLASH_RANGE){
        camera.updateMatrixWorld();
        fv.set(x,floorY(x,z)+.4,z).project(camera);
        if(fv.z<1&&Math.abs(fv.x)<1.05&&Math.abs(fv.y)<1.1&&(los(P.x,P.z,x,z)||ductLos(P.x,P.z,x,z))&&!blocks(P.x,P.z,x,z)){
          const centre=1-Math.min(1,Math.max(Math.abs(fv.x),Math.abs(fv.y)))*.5;     // looking straight at it hits harder than catching it at the edge of the screen
          const s=Math.max(.15,1-d/FLASH_RANGE)*(.65+.35*centre);                      // and closer is harder too
          const peak=Math.min(1,.6+s*.8);
          if(peak>flA){flPeak=peak;flA=peak;flHold=.25+1.6*s;flFade=1+3.2*s;}
        }
      }
    }
    if(NET.isHost)flashCreature(x,z);                                                  // only the host runs the creature
  }
  function advanceBomb(b,dt){   // one physics slice
    b.t+=dt;
    b.vy-=16*dt;
    let nx=b.x+b.vx*dt,nz=b.z+b.vz*dt,ny=b.y+b.vy*dt;
    if(bSolid(nx,b.z,b.y)){b.vx*=-.3;nx=b.x;}                             // bounce a little off walls
    if(bSolid(b.x,nz,b.y)){b.vz*=-.3;nz=b.z;}
    const ceilY=(solid(nx,nz)&&ductOpen(nx,nz))?VH-.1:H-.15;               // inside a duct the ceiling is the duct's own
    if(ny>ceilY){ny=ceilY;b.vy=-Math.abs(b.vy)*.3;}
    const gy=floorY(nx,nz)+.07;                                            // the canister lies on its side, so its centre sits about 7 cm up
    b.grounded=false;
    if(ny<=gy){
      ny=gy;b.grounded=true;
      if(-b.vy>1&&b.t-b.lastHit>.1){SFX.thud(Math.min(1,Math.max(.15,-b.vy/9)),b.x,b.z);b.lastHit=b.t;}   // the thud scales with how fast it came down (placed in the map for whoever is listening)
      if(Math.abs(b.vy)>2.5){b.vy=-b.vy*.35;b.vx*=.6;b.vz*=.6;b.spin*=.6;}
      else{b.vy=0;b.vx*=.5;b.vz*=.5;b.rest+=dt;}
    }
    b.x=nx;b.y=ny;b.z=nz;
    const sp=Math.hypot(b.vx,b.vz);if(sp>.6)b.face=Math.atan2(b.vx,b.vz);   // faces the way it is travelling
    if(b.grounded){                                                        // on the floor: stop tumbling and settle onto its side, lying along its heading
      b.spin*=Math.max(0,1-8*dt);
      const tg=Math.round((b.ang-Math.PI/2)/Math.PI)*Math.PI+Math.PI/2;
      b.ang+=(tg-b.ang)*Math.min(1,dt*10);
    }else b.ang+=b.spin*dt;                                                // in the air: tumbles end over end
    if(b.rest>.45||b.t>2.4)b.done=true;                                    // pops shortly after landing (or after 2.4 s in the air)
  }
  function stepBomb(b,dt){   // runs the physics in fixed slices, then poses the model
    b.acc=Math.min(b.acc+dt,.25);
    while(b.acc>=BSTEP&&!b.done){b.acc-=BSTEP;advanceBomb(b,BSTEP);}
    b.mesh.position.set(b.x,b.y,b.z);b.mesh.rotation.y=b.face;b.tum.rotation.x=b.ang;
    b.led.material.color.setHex(Math.floor(b.t*(b.kind==='flash'?16:10))%2?(b.kind==='flash'?0xffffff:0xff5a4a):(b.kind==='flash'?0x1c1c1c:0x3a1512));   // the light blinks while the fuse burns (the flashbang's faster)
  }
  function update(dt){
    if(bomb){stepBomb(bomb,dt);if(bomb.done)explode();}
    for(const id in rbombs){                                              // other players' bombs: they only fly and wait; the bang comes from the thrower
      const b=rbombs[id];stepBomb(b,dt);
      if(b.done){b.wait+=dt;if(b.wait>3)dropRemote(id);}                   // (the bang never came: it goes away quietly)
    }
    for(let i=clouds.length-1;i>=0;i--){
      const c=clouds[i];c.age+=dt;
      if(c.age>=LIFE){scene.remove(c.grp);c.ps.forEach(p=>p.m.dispose());clouds.splice(i,1);continue;}
      const e=eff(c),k=e.r/R_MAX;
      for(const p of c.ps){
        p.sp.position.set(p.ox*e.r,p.oy,p.oz*e.r);
        const sz=p.sz*(.3+.7*k);p.sp.scale.set(sz,sz,1);
        p.m.opacity=p.op*e.a*Math.min(1,k*3);p.m.rotation+=p.spin*dt;
      }
    }
    // standing in it: the view whites out and the fog closes in
    let tgt=0;
    if(!WON&&clouds.length)for(const c of clouds){
      const r=eff(c).r,d=Math.hypot(P.x-c.x,P.z-c.z);
      if(r>1&&d<r&&los(c.x,c.z,P.x,P.z))tgt=Math.max(tgt,Math.min(1,(r-d)/(r*.5)));
    }
    sk+=(tgt-sk)*Math.min(1,dt*(tgt>sk?5:2));
    fxEl.style.opacity=sk<.01?'0':(.93*sk).toFixed(3);
    scene.fog.density=FOG_D+.4*sk;scene.fog.color.copy(fogBase).lerp(fogSmoke,sk);
    for(let i=bursts.length-1;i>=0;i--){                                  // flashbang burst: a white glow that swells and fades in under half a second
      const o=bursts[i];o.age+=dt;const k=o.age/.5;
      if(k>=1){scene.remove(o.sp);o.m.dispose();bursts.splice(i,1);continue;}
      const sz=1.5+9*(1-(1-k)*(1-k));o.sp.scale.set(sz,sz,1);o.m.opacity=1-k;
    }
    if(WON||CAUGHT){flA=0;flHold=0;}                                      // the white-out: holds at full, then fades away
    else if(flHold>0)flHold-=dt;
    else if(flA>0)flA=Math.max(0,flA-flPeak*dt/flFade);
    flEl.style.opacity=flA<.01?'0':Math.min(1,flA).toFixed(3);
    // item hint, bottom right
    const live=!!EQ_ITEM&&!CAUGHT&&!WON&&!OVER;
    hudEl.style.opacity=live?'.9':'0';
    if(EQ_ITEM){hudEl.textContent=itemUsed?EQ_ITEM.name+' used':'v - '+EQ_ITEM.name;hudEl.classList.toggle('used',itemUsed);}
  }
  return{blocks,spawn,update,throwBomb,send:null,sendFlash:null,sendThrow:null,throwRemote,dropRemote,flashRemote:(x,z)=>flashBurst(x,z),busy:()=>!!bomb};
})();
// ---------- the gun: V with the gun equipped. It rises from the bottom of YOUR screen, fires once with a recoil kick and sinks away again (one use per round) ----------
// Nothing else is drawn: no hand, no arm. Other players do not see it rise: it just appears in front of the shooter, fires with the same recoil and vanishes.
const GUN=(function(){
  const gs=new THREE.Scene(),root=new THREE.Group();gs.add(root);   // own little scene drawn over the world (no wall can swallow it); root follows the camera, the gun moves inside it
  gs.add(new THREE.AmbientLight(0xffffff,.8));
  const key=new THREE.DirectionalLight(0xffffff,1);key.position.set(-.5,.9,.7);key.target.position.set(0,0,-.5);root.add(key);root.add(key.target);
  const mzL=new THREE.PointLight(0xffc060,0,1.4,2);root.add(mzL);   // the muzzle flash lights the gun for a moment
  const flTex=(function(){
    const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
    const gr=g.createRadialGradient(32,32,1,32,32,31);gr.addColorStop(0,'rgba(255,255,235,1)');gr.addColorStop(.25,'rgba(255,210,120,.9)');gr.addColorStop(1,'rgba(255,140,40,0)');
    g.fillStyle=gr;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(c);
  })();
  const starTex=(function(){   // a ragged star of flash: hot core, a few uneven spikes
    const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');g.translate(64,64);g.lineCap='round';
    for(let i=0;i<7;i++){const a=i/7*Math.PI*2+.3,l=(18+((i*37)%5)*5)*1.5,x=Math.cos(a)*l,y=Math.sin(a)*l;
      const gr=g.createLinearGradient(0,0,x,y);gr.addColorStop(0,'rgba(255,240,200,.95)');gr.addColorStop(1,'rgba(255,150,50,0)');
      g.strokeStyle=gr;g.lineWidth=7-(i%3)*1.6;g.beginPath();g.moveTo(0,0);g.lineTo(x,y);g.stroke();}
    const gr=g.createRadialGradient(0,0,1,0,0,26);gr.addColorStop(0,'rgba(255,255,240,1)');gr.addColorStop(1,'rgba(255,190,90,0)');g.fillStyle=gr;g.fillRect(-64,-64,128,128);
    return new THREE.CanvasTexture(c);
  })();
  const smokeTex=(function(){   // a soft grey wisp of powder smoke
    const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
    for(let i=0;i<6;i++){const x=22+((i*13)%21),y=22+((i*29)%21),r=14+(i%3)*4;const gr=g.createRadialGradient(x,y,1,x,y,r);gr.addColorStop(0,'rgba(255,255,255,.35)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);}
    return new THREE.CanvasTexture(c);
  })();
  const shellGeo=new THREE.CylinderGeometry(.0042,.0042,.019,10),shellMat=new THREE.MeshStandardMaterial({color:0xd8aa50,metalness:.6,roughness:.35});   // the spent brass casing
  const rr=()=>Math.random()*2-1;
  // the pistol: black slide with serrations and sights, frame, trigger guard and trigger, a leaned-back grip with side panels. Faces -z, origin = the middle of the grip.
  function makeModel(){
    const mat=(c,m,r)=>new THREE.MeshStandardMaterial({color:c,metalness:m,roughness:r});
    const steel=mat(0x44484e,.55,.4),frameM=mat(0x2c2e33,.5,.5),poly=mat(0x1c1c1e,.1,.85),panel=mat(0x2a2522,.05,.95),sightM=mat(0xe8e8e8,.1,.6),dark=mat(0x0d0d0e,.3,.6);
    const g=new THREE.Group(),sl=new THREE.Group();g.add(sl);
    const box=(p,w,h,l,m,x,y,z)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,l),m);o.position.set(x,y,z);p.add(o);return o;};
    box(sl,.028,.032,.19,steel,0,.03,-.05);                                         // slide
    for(let i=0;i<5;i++)box(sl,.0295,.026,.0035,dark,0,.03,.012+i*.0085);           // rear serrations
    box(sl,.005,.007,.008,sightM,0,.0505,-.134);                                    // front sight
    box(sl,.006,.007,.008,sightM,-.0085,.0505,.034);box(sl,.006,.007,.008,sightM,.0085,.0505,.034);   // rear sight
    const bar=new THREE.Mesh(new THREE.CylinderGeometry(.0075,.0075,.022,14),dark);bar.rotation.x=Math.PI/2;bar.position.set(0,.028,-.15);sl.add(bar);   // barrel tip
    box(g,.024,.022,.15,frameM,0,.008,-.045);                                       // frame
    box(g,.012,.004,.052,frameM,0,-.016,-.07);box(g,.012,.02,.004,frameM,0,-.006,-.095);   // trigger guard
    const tr=box(g,.006,.017,.006,steel,0,-.004,-.05);tr.rotation.x=.3;             // trigger
    const gp=new THREE.Group();gp.position.set(0,-.003,.018);gp.rotation.x=-.2;g.add(gp);   // grip, leaned back
    box(gp,.03,.1,.044,poly,0,-.05,0);box(gp,.0315,.075,.03,panel,0,-.052,.002);box(gp,.031,.007,.047,frameM,0,-.1,.001);
    const fm=new THREE.SpriteMaterial({map:flTex,color:0xffd890,transparent:true,depthWrite:false,fog:false,blending:THREE.AdditiveBlending,opacity:0});
    const fs=new THREE.Sprite(fm);fs.position.set(0,.03,-.19);fs.scale.set(.13,.13,1);g.add(fs);   // muzzle flash (only visible for an instant)
    const fm2=new THREE.SpriteMaterial({map:starTex,color:0xffe8b0,transparent:true,depthWrite:false,fog:false,blending:THREE.AdditiveBlending,opacity:0});
    const fs2=new THREE.Sprite(fm2);fs2.position.set(0,.03,-.2);fs2.scale.set(.2,.2,1);g.add(fs2);   // the sharper, shorter star of the flash
    const sm=new THREE.SpriteMaterial({map:smokeTex,color:0xcfcfcf,transparent:true,depthWrite:false,fog:false,opacity:0});
    const ss=new THREE.Sprite(sm);ss.position.set(0,.03,-.17);ss.scale.set(.03,.03,1);g.add(ss);   // powder smoke curling off the muzzle after the shot
    // every shot is a little different: sideways push, twist, roll, flash size and shape, where the casing flies
    return{g,sl,tr,fm,fm2,sm,fs,fs2,ss,rnd:{dx:rr(),yw:rr(),rl:rr(),f:Math.random(),f2:Math.random(),rot:Math.random()*6.28,e:rr(),e2:rr(),e3:rr()}};
  }
  const killModel=m=>{m.g.traverse(n=>{if(n.geometry)n.geometry.dispose();if(n.material&&n.material!==m.fm)n.material.dispose();});m.fm.dispose();};
  // timeline of your own gun (s): rise, a moment of aim, BANG + recoil, hold, sink away
  const RISE=.38,FIRE=.52,HOLD=.6,LOWER=.34,END=FIRE+HOLD+LOWER;
  const AIM={x:.085,y:-.125,z:-.45,rx:.07},OUT={x:.12,y:-.58,z:-.38,rx:-.55};   // where it sits raised, and where it waits below the screen
  const easeOut=k=>1-Math.pow(1-k,3),easeIn=k=>k*k*k,easeIO=k=>k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2,clamp01=k=>k<0?0:k>1?1:k;
  // a shot has two parts, the way a real hand takes it. The PUSH drives the whole gun straight back into the palm and it springs home fast.
  // The FLIP is the muzzle climbing, which the wrist then pulls back down past where it was aimed, once, before it settles.
  const kickPush=d=>d<0?0:d<.03?easeOut(d/.03):Math.exp(-(d-.03)*12);
  const kickFlip=d=>{if(d<0)return 0;if(d<.045)return easeOut(d/.045);const u=d-.045;return Math.exp(-u*6.5)*Math.cos(u*12);};
  const slideK=d=>d<0?0:d<.02?easeOut(d/.02):d<.04?1:d<.12?1-easeIO((d-.04)/.08):0;   // the slide slams back, hangs for a breath and snaps forward
  const trigK=d=>d<-.17?0:d<0?easeOut((d+.17)/.17):d<.09?1:Math.max(0,1-(d-.09)/.07);   // the trigger is squeezed back just before the shot and let out after
  let view=null,rem=[];
  const fv=new THREE.Vector3(),fe=new THREE.Euler(),fr=new THREE.Euler(0,0,0,'YXZ');
  function show(m,a,dF,tt){ // the gun's pose inside whatever it hangs from: a = how far it is raised (0..1), dF = seconds since the shot (negative before it), tt = seconds since it appeared
    const o=OUT,t=AIM,r=m.rnd,kp=kickPush(dF),kf=kickFlip(dF);
    const sw=a*a*(1-.85*clamp01(kp));   // a held gun is never dead still: a slow breathing sway, which the shot knocks out of it
    const sx=(.0018*Math.sin(tt*1.7)+.0008*Math.sin(tt*3.3+1))*sw,sy=(.0024*Math.sin(tt*1.15+.6)+.0008*Math.sin(tt*2.9))*sw;
    m.g.position.set(o.x+(t.x-o.x)*a+sx+.008*r.dx*kp,o.y+(t.y-o.y)*a+sy+.016*kf,o.z+(t.z-o.z)*a+.085*kp);
    m.g.rotation.set(o.rx+(t.rx-o.rx)*a+.34*kf+sy*1.5,.045*r.yw*kp+sx*1.2,.07*r.rl*kp);   // muzzle flip, plus a twist and a roll that differ every shot
    m.sl.position.z=.045*slideK(dF);
    const tk=trigK(dF);m.tr.rotation.x=.3+.6*tk;m.tr.position.z=-.05+.004*tk;
    const fa=dF>=0&&dF<.07?1-dF/.07:0,fb=dF>=0&&dF<.045?1-dF/.045:0;
    m.fm.opacity=fa;const w1=(.11+.05*r.f)*(1.3-.5*fa);m.fs.scale.set(w1,w1,1);      // the glow blooms as it dies
    m.fm2.opacity=fb;m.fm2.rotation=r.rot;const w2=(.17+.08*r.f2)*(1.1-.25*fb);m.fs2.scale.set(w2,w2,1);
    const u=clamp01((dF-.02)/.9);
    m.sm.opacity=dF>.02&&u<1?.34*(1-u)*Math.min(1,u*10):0;
    m.ss.position.set(.004*r.dx*u,.03+.07*u,-.17-.05*u);const ws=.03+.12*u;m.ss.scale.set(ws,ws,1);
    return Math.max(fa,fb*.7);
  }
  const eject=v=>{   // the spent casing flips out of the ejection port, tumbling, and falls away out of the bottom of your screen
    const g=v.m.g,r=v.m.rnd;g.updateMatrix();
    const m=new THREE.Mesh(shellGeo,shellMat);m.position.set(.017,.037,-.015).applyMatrix4(g.matrix);m.rotation.set(rr()*3,rr()*3,rr()*3);root.add(m);
    v.shells.push({m,age:0,v:new THREE.Vector3(1.1+.5*r.e,1.0+.5*r.e2,.4+.3*r.e3).applyQuaternion(g.quaternion),w:new THREE.Vector3(rr()*35,rr()*35,rr()*35)});
  };
  function cancel(){if(view){root.remove(view.m.g);killModel(view.m);for(const sh of view.shells)root.remove(sh.m);view=null;}mzL.intensity=0;GUNCAM.pit=GUNCAM.yaw=GUNCAM.roll=0;}
  function shoot(){   // the moment of firing: bang, then the shot goes out to the other players (and to the creature, which only the host runs)
    SFX.gunshot(1,0);
    const sh={x:+camera.position.x.toFixed(2),y:+camera.position.y.toFixed(2),z:+camera.position.z.toFixed(2),yaw:+P.yaw.toFixed(3),pitch:+P.pitch.toFixed(3)};
    if(api.send)api.send(sh);
    if(NET.isHost)gunShot(sh);
  }
  const RFIRE=.18,REND=RFIRE+.6;   // other players' view: it appears, fires after a beat, and vanishes
  const api={
    send:null,
    fire(){if(view)return;SFX.guncock();view={t:0,shot:false,ejected:false,shells:[],m:makeModel()};root.add(view.m.g);show(view.m,0,-1,0);},
    // someone else fired: the gun appears in front of them (v = their eye and aim; getPose = their current smoothed pose, if they are still around)
    remoteShot(v,getPose){
      SFX.guncock(v.x,v.z);   // the gun being cocked as it appears in front of them
      const m=makeModel();m.g.rotation.order='YXZ';m.ss.visible=false;   // (no powder smoke on other players' guns: it would glow in the dark)

      m.g.traverse(n=>{if(n.material&&n.material.emissive)n.material.emissive.setHex(0x1c1c1c);});   // out in the dark world it would be a black blob otherwise
      scene.add(m.g);rem.push({v,getPose,m,t:0,fired:false});
    },
    // compile the gun's shaders once up front so the first shot does not hitch
    warm(){try{const m=makeModel();root.add(m.g);renderer.compile(gs,camera);root.remove(m.g);killModel(m);}catch(_){}},
    update(dt){
      if(view){
        if(CAUGHT||WON||OVER)cancel();
        else{
          view.t+=dt;const t=view.t;
          if(!view.shot&&t>=FIRE){view.shot=true;shoot();}
          if(t>=END)cancel();
          else{
            const a=t<RISE?easeOut(t/RISE):t<FIRE+HOLD?1:1-easeIn((t-FIRE-HOLD)/LOWER);
            const dF=t-FIRE,fl=show(view.m,a,dF,t);
            mzL.position.set(view.m.g.position.x,view.m.g.position.y+.05,view.m.g.position.z-.22);mzL.intensity=fl*2.2;
            if(view.shot&&!view.ejected&&dF>=.012){view.ejected=true;eject(view);}
            // the shot throws your view up and a hair sideways, then it settles (the gun is drawn on the camera, so the world jolts behind it); only the picture moves, your aim does not
            const cf=kickFlip(dF-.008),cp=kickPush(dF);GUNCAM.pit=.032*cf;GUNCAM.yaw=.007*view.m.rnd.yw*cp;GUNCAM.roll=.012*view.m.rnd.rl*cp;
            for(let i=view.shells.length-1;i>=0;i--){   // the casing: falls under gravity while it spins
              const sh=view.shells[i];sh.age+=dt;sh.v.y-=9.8*dt;sh.m.position.addScaledVector(sh.v,dt);sh.m.rotation.x+=sh.w.x*dt;sh.m.rotation.y+=sh.w.y*dt;sh.m.rotation.z+=sh.w.z*dt;
              if(sh.age>1||sh.m.position.y<-.7){root.remove(sh.m);view.shells.splice(i,1);}
            }
          }
        }
      }
      for(let i=rem.length-1;i>=0;i--){
        const o=rem[i],v=o.v;o.t+=dt;
        const r=o.getPose();                                              // follow the shooter if they move or turn while it is out
        const x=r?r.x:v.x,z=r?r.z:v.z,yaw=r?r.yaw:v.yaw,pitch=r?r.pitch:v.pitch;
        const ey=r?1.7+baseY(r.char,floorY(x,z),r.cr||0)-.75*(r.cr||0):v.y;
        if(!o.fired&&o.t>=RFIRE){
          o.fired=true;
          SFX.gunshotAt(v.x,v.z);   // louder when close, panned toward where it came from, dull behind walls
        }
        if(o.t>=REND){scene.remove(o.m.g);killModel(o.m);rem.splice(i,1);continue;}
        const dF=o.t-RFIRE;
        show(o.m,1,dF,o.t);                                                 // same pose as the shooter's own gun, then placed in front of their eye
        fe.set(pitch,yaw,0,'YXZ');
        fv.copy(o.m.g.position).applyEuler(fe);
        o.m.g.position.set(x+fv.x,ey+fv.y,z+fv.z);
        o.m.g.rotation.set(pitch+o.m.g.rotation.x,yaw+o.m.g.rotation.y,o.m.g.rotation.z);
      }
    },
    draw(){   // drawn over the finished world picture (see POST)
      if(!view)return;
      camera.updateMatrixWorld();camera.matrixWorld.decompose(root.position,root.quaternion,root.scale);
      const ac=renderer.autoClear;renderer.autoClear=false;renderer.clearDepth();renderer.render(gs,camera);renderer.autoClear=ac;
    }
  };
  POST.setOverlay(api.draw);
  return api;
})();
// which item is held (the inventory on the menu keeps it in localStorage: pt_equipped, owned items in pt_item_<id>)
const ITEMS={smoke:{name:'smoke bomb',use:()=>SMOKE.throwBomb('smoke')},flashbang:{name:'flashbang',use:()=>SMOKE.throwBomb('flash')},gun:{name:'gun',quiet:true,use:()=>GUN.fire()}};   // quiet: the gun makes its own noise at the moment it fires
let EQ_ITEM=(function(){let e='',n=0;try{e=localStorage.getItem('pt_equipped')||'';n=parseInt(localStorage.getItem('pt_item_'+e),10)||0;}catch(_){}return(e&&n>0&&ITEMS[e])?ITEMS[e]:null;})();
if(EQ_ITEM===ITEMS.gun)GUN.warm();
let itemUsed=false;     // no longer used up for the round: an item is simply gone once thrown, and EQ_ITEM goes back to null until you pick up another from a locker
const ITEM_NOISE={send:null};   // set by the multiplayer code: how a guest reports the noise to the host (who runs the creature)
function makeItemNoise(){
  if(NET.freeRoam)return;
  if(NET.isHost)itemNoise(P.x,P.z);else if(ITEM_NOISE.send)ITEM_NOISE.send(P.x,P.z);
}
window.addEventListener('keydown',e=>{
  if(e.code!=='KeyV'||e.repeat||e.ctrlKey||e.metaKey||e.altKey)return;
  if(!EQ_ITEM||itemUsed||CAUGHT||WON||OVER)return;
  if(document.getElementById('fpanel').classList.contains('on'))return;   // busy at a fuse box
  const it=EQ_ITEM;EQ_ITEM=null;it.use();if(!it.quiet)makeItemNoise();   // using it empties your hands: a locker can give you the next one
});

// creature speeds (m/s). Its chase (6.3) is just 0.1 faster than your sprint (6.2), so it slowly gains on you even while you sprint
const DV=v=>+(v*DIFF.vmul+DIFF.vadd).toFixed(3);   // difficulty adjusts its moving speeds (not the slow stalk or the blind stumble)
const V_PATROL=DV(2.5),V_STALK=1.3,V_HUNT=DV(4.1),V_CHASE=DV(6.2);
const STARE_LEN=[1.5,1.95];   // how long (s) it stares before the chase starts: the length of each voice line (0 = hello, 1 = I see you)
const V_BLIND=1.8,BLIND_R=11,BLIND_TIME=10;   // flashbang: how slowly it stumbles about (m/s), how close (m) a flashbang has to go off to blind it, and the longest it stays blind (s)
// how often you meet it (all in seconds, [min,max]); lower = more encounters
const WATCH_FIRST=[11,20],WATCH_AFTER=[17,28],WATCH_VANISH=[22,39]; // wait before the next "stands and stares" appearance: at the start / after a chase / after it vanishes
const PING_EVERY=[34,56];      // it learns where a player is and hunts them this often (the old "minute ping", which was never actually triggered)
const WANDER_TO_PLAYER=.62;     // chance a patrol walk heads toward a player instead of a random spot
const PLACE_FAR=16;            // when it respawns, at least this many cells away from you (was 24)
const rw=a=>a[0]+Math.random()*(a[1]-a[0]);
const K={x:0,z:0,h:0,th:0,st:'patrol',sub:'idle',path:[],pi:0,wait:8,seeT:0,stalkT:0,chaseT:0,lost:0,repath:0,blindT:0,blindRe:0,
  nextWatch:rw(WATCH_FIRST),watchT:0,seenT:0,awayT:0,hops:0,ct:0,stareT:0,sl:0};
// can anyone see this spot? (inside roughly their view cone with a clear line). The creature only ever pops in, out or closer while nobody can see it.
function seenFrom(v,x,z){const dx=x-v.x,dz=z-v.z,d=Math.hypot(dx,dz);if(d<1.5)return true;const fx=-Math.sin(v.yaw),fz=-Math.cos(v.yaw);return (dx*fx+dz*fz)/d>.3&&los(v.x,v.z,x,z);}
function seenByAny(x,z){const vs=K.viewers&&K.viewers.length?K.viewers:[{x:P.x,z:P.z,yaw:P.yaw}];for(const v of vs)if(seenFrom(v,x,z))return true;return false;}
function flickerLamps(){const n=performance.now();for(const l of lights)if(l.flick){l.val=.05;l.next=n+250+Math.random()*250;}}
function placeFar(){
  const[pr,pc]=cell(P.x,P.z),m=bfs(pr,pc);let mx=0;
  for(let k=0;k<R*C;k++)if(m.d[k]>mx)mx=m.d[k];
  const lim=Math.min(PLACE_FAR,mx*.7),best=[];
  for(let k=0;k<R*C;k++)if(m.d[k]>=lim)best.push(k);
  const hid=best.filter(k=>{const q=cpos((k/C)|0,k%C);return !seenByAny(q.x,q.z);});
  const k=hid.length?pick(hid):best.length?pick(best):pr*C+pc,p=cpos((k/C)|0,k%C);
  K.x=p.x;K.z=p.z;K.path=[];K.pi=0;K.sub='idle';K.wait=1+Math.random()*2;
}
function moveToward(tx,tz,sp,dt){
  const dx=tx-K.x,dz=tz-K.z,d=Math.hypot(dx,dz);if(d<1e-3)return;
  const s=Math.min(sp*wade(K.x,K.z)*dt,d),nx=K.x+dx/d*s,nz=K.z+dz/d*s;
  if(free(nx,nz)){K.x=nx;K.z=nz;}else if(free(nx,K.z))K.x=nx;else if(free(K.x,nz))K.z=nz;
}
function followPath(sp,dt){
  if(K.pi>=K.path.length)return false;
  const[r,c]=K.path[K.pi],w=cpos(r,c);
  K.th=Math.atan2(w.x-K.x,w.z-K.z);moveToward(w.x,w.z,sp,dt);
  if(Math.hypot(w.x-K.x,w.z-K.z)<.4)K.pi++;
  return K.pi<K.path.length;
}
function repath(tr,tc){
  const[sr,sc]=cell(K.x,K.z),m=bfs(sr,sc);
  K.path=pathFrom(m,sr,sc,tr*C+tc);K.pi=0;
}
function newDest(){
  const[sr,sc]=cell(K.x,K.z),m=bfs(sr,sc),c=[];
  for(let k=0;k<R*C;k++)if(m.d[k]>=8&&m.d[k]<=40)c.push(k);
  if(!c.length){K.wait=3;return;}
  let k;
  if(Math.random()<WANDER_TO_PLAYER){ // often wander toward whoever it is hunting
    const[pr0,pc0]=cell(P.x,P.z),dd=q=>Math.abs(((q/C)|0)-pr0)+Math.abs(q%C-pc0);
    c.sort((x,y)=>dd(x)-dd(y));k=c[Math.floor(Math.random()*Math.min(5,c.length))];
  }else k=pick(c);
  K.path=pathFrom(m,sr,sc,k);K.pi=0;K.sub='walk';
}
function vanish(){placeFar();K.st='patrol';K.nextWatch=rw(WATCH_VANISH);K.seeT=0;flickerLamps();}
function startWatch(){
  const c=ring(11,22,true,(p,d)=>!seenByAny(p.x,p.z));
  if(!c.length){K.nextWatch=3;return;}   // nowhere unseen right now: try again soon rather than popping in view
  const p=pick(c);K.x=p.x;K.z=p.z;K.st='watch';K.watchT=0;K.seenT=0;K.awayT=0;K.hops=0;
}
// you looked away after seeing it: it is either gone, or standing much closer when you look back
function hop(dist){
  K.seenT=0;K.awayT=0;
  if(Math.random()<.4)return vanish();
  const nd=Math.max(6.5,dist*.6),c=ring(nd-1.5,nd+1.5,true,p=>!seenByAny(p.x,p.z));
  if(!c.length)return vanish();
  const p=pick(c);K.x=p.x;K.z=p.z;flickerLamps();
}
function startChase(){   // it no longer runs straight at you: it stops dead, stares and says a voice line first ('stare'), and only then does the chase (scream and all) begin
  if(K.st==='chase'||K.st==='stare')return;
  K.st='stare';K.stareT=0;K.sl=Math.random()<.5?0:1;K.path=[];K.pi=0;
}
function backToPatrol(wait){K.st='patrol';K.sub='idle';K.wait=wait;K.seeT=0;K.nextWatch=rw(WATCH_AFTER);}
if(!NET.freeRoam)placeFar();K.wait=2;

// the minute ping: it learns where you are right now and heads straight there
function pingCreature(){
  if(K.st==='caught'||K.st==='blind'||K.st==='stun'||K.st==='stare'||WON)return;   // a blinded or stunned creature cannot be sent anywhere until it wears off
  const[pr,pc]=cell(P.x,P.z);
  if(K.st==='chase'){K.lost=0;K.chaseT=Math.min(K.chaseT,6);return;}  // already on you: it just keeps coming
  K.st='hunt';K.huntT=0;K.hr=pr;K.hc=pc;K.repath=0;K.seeT=0;repath(pr,pc);
}

// ---------- noise: loud things (sprinting for a long time, ripping a vent, fixing a fuse) pull it to the AREA they came from ----------
// It walks (quietly, no chase music) to a spot a few cells away from the noise, looks around a couple more spots nearby, then goes back to
// patrolling. It never knows where the player is exactly: if it happens to see them while it is there, it chases like it always does.
const V_INVEST=DV(3.6);            // m/s while it walks over to a noise (between its patrol and hunt speed)
const NOISE_SPREAD=[2,5];      // it heads for a spot this many cells (4 m each) away from the noise itself
const NOISE_SEARCH=2;          // how many more spots around the area it checks after arriving
const RUN_NOISE_AFTER=4;       // seconds of non-stop sprinting before it is heard (and again every this many seconds while you keep going)
function pickNoiseSpot(){
  const[sr,sc]=cell(K.x,K.z),m=bfs(sr,sc),[nr,nc]=cell(K.noiseX,K.noiseZ);
  const near=(lo,hi)=>{const o=[];for(let r=0;r<R;r++)for(let c=0;c<C;c++){if(!pass(r,c)||m.d[r*C+c]<0)continue;const d=Math.hypot(r-nr,c-nc);if(d>=lo&&d<=hi)o.push(r*C+c);}return o;};
  let c=near(NOISE_SPREAD[0],NOISE_SPREAD[1]);
  if(!c.length)c=near(0,NOISE_SPREAD[1]+4);
  if(!c.length)return backToPatrol(1);
  K.path=pathFrom(m,sr,sc,pick(c));K.pi=0;K.sub='walk';
}
function hearNoise(x,z){
  if(K.st!=='patrol'&&K.st!=='investigate')return;   // already hunting, chasing, staring at someone or making a catch: it has what it wants
  K.noiseX=x;K.noiseZ=z;K.st='investigate';K.invT=0;K.invLeft=NOISE_SEARCH;K.seeT=0;
  pickNoiseSpot();
}
// using an item (smoke bomb, flashbang, anything added later) is loud. It only draws the creature over if it is NOT already close to the person using it
const ITEM_NOISE_NEAR=14;   // metres: closer than this and it is already on top of you, so the noise changes nothing
function itemNoise(x,z){
  if(NET.freeRoam||WON)return;
  if(inVent(x,z)){ductNoise(x,z);return;}   // used inside a duct: only the duct crawler hears it (the regular creature does not)
  if(Math.hypot(K.x-x,K.z-z)<ITEM_NOISE_NEAR)return;
  hearNoise(x,z);           // (it still ignores the noise if it is busy hunting, chasing, staring or blind)
}
// a flashbang went off at (x,z): if the creature is close enough with nothing in the way it is BLINDED (not stunned): it forgets whatever it was doing and stumbles around at random until it wears off
function flashCreature(x,z){
  if(NET.freeRoam||WON||K.st==='caught'||K.st==='stun')return;    // free roam has no creature; it never lets go of someone it has already caught; a stunned one is already out of it
  const d=Math.hypot(K.x-x,K.z-z);
  if(d>BLIND_R||!los(x,z,K.x,K.z))return;
  const T=BLIND_TIME*(1-.5*d/BLIND_R);                            // 10 s right next to it, 5 s at the edge of the range
  if(K.st!=='blind'){K.st='blind';K.blindT=0;K.blindRe=0;K.sub='idle';}
  K.blindT=Math.max(K.blindT,T);K.path=[];K.pi=0;
}
// a gun shot: it is STUNNED (the existing stun animation) when the bullet hits it, and otherwise the bang is noise like any other item
const STUN_TIME=6,GUN_RANGE=45;   // seconds it stays stunned, and how far a bullet carries (m)
function stunCreature(){
  if(NET.freeRoam||WON||K.st==='caught')return;
  if(K.st==='stun'){K.stunT=Math.max(K.stunT,STUN_TIME);return;}
  K.st='stun';K.stunT=STUN_TIME;K.path=[];K.pi=0;K.sub='idle';
}
function gunShot(sh){   // runs on the host only (the host runs the creature): sh = the shooter's eye (x,y,z) and where they were looking
  if(NET.freeRoam||WON)return;
  if(ductGunHit(sh)){stunDuct();return;}   // the duct crawler is blind: a bullet is the only thing that stuns it
  const cp=Math.cos(sh.pitch),dx=-Math.sin(sh.yaw)*cp,dy=Math.sin(sh.pitch),dz=-Math.cos(sh.yaw)*cp,h2=dx*dx+dz*dz;
  if(h2>1e-6&&K.st!=='caught'){
    const hx=K.x-sh.x,hz=K.z-sh.z,s=(hx*dx+hz*dz)/h2,along=s*Math.sqrt(h2);       // how far along the shot it passes the creature
    if(s>0&&along<GUN_RANGE){
      const miss=Math.abs(hx*dz-hz*dx)/Math.sqrt(h2),yy=sh.y+dy*s,fy=floorY(K.x,K.z);
      if(miss<.6+.012*along&&yy>fy-.1&&yy<fy+2.1&&los(sh.x,sh.z,K.x,K.z)){stunCreature();return;}   // a hit: stunned
    }
  }
  itemNoise(sh.x,sh.z);   // a miss: the bang draws it over, unless it is already close (same as the smoke bomb and the flashbang)
}
function blindDest(){   // blind: pick any spot a few cells away, with no idea where the players are
  const[sr,sc]=cell(K.x,K.z),m=bfs(sr,sc),c=[];
  for(let k=0;k<R*C;k++)if(m.d[k]>=2&&m.d[k]<=7)c.push(k);
  if(!c.length){K.path=[];K.pi=0;K.th=Math.random()*6.283;return;}
  K.path=pathFrom(m,sr,sc,pick(c));K.pi=0;
}
function updateCreature(dt,t){
  if(WON){CREATURE.root.visible=false;return;}
  const dx=P.x-K.x,dz=P.z-K.z,dist=Math.hypot(dx,dz),rawSees=dist<24&&los(K.x,K.z,P.x,P.z),hid=rawSees&&SMOKE.blocks(K.x,K.z,P.x,P.z),sees=rawSees&&!hid;   // smoke between it and you (or around either of you) hides you from it
  const fx=-Math.sin(P.yaw),fz=-Math.cos(P.yaw);
  const inView=sees&&(-dx*fx-dz*fz)/Math.max(dist,.01)>.6,toP=Math.atan2(dx,dz);
  let mode='idle',face=null;
  const[pr,pc]=cell(P.x,P.z);
  if(!hid||!K.ls)K.ls=[pr,pc];                                     // where you were the last time it had a clear look at you
  if(K.st==='caught'){
    mode='chase';face=toP;K.ct+=dt;
    if(dist>1)moveToward(P.x,P.z,2.5,dt);
  }else if(K.st==='stun'){
    mode='stun';K.stunT-=dt;                                         // reeling from the shot: it cannot move, see or catch anyone until it recovers
    if(K.stunT<=0)backToPatrol(1.5);
  }else if(K.st==='blind'){
    mode='walk';K.blindT-=dt;K.blindRe-=dt;                          // walks around at random (it changes its mind every few seconds) and cannot see or catch anyone
    if(K.blindRe<=0||K.pi>=K.path.length){blindDest();K.blindRe=1.5+Math.random()*2.5;}
    followPath(V_BLIND,dt);
    if(K.blindT<=0)backToPatrol(1.5);                                // the effect wore off: back to normal
  }else if(K.st==='stare'){
    mode='idle';face=toP;K.stareT+=dt;                               // frozen on the spot, eyes on you, while the voice line plays; a flashbang or a bullet still interrupts it
    if(dist<1.25&&sees){K.st='caught';K.ct=0;}                       // you walked right into it
    else if(K.stareT>=STARE_LEN[K.sl]){K.st='chase';K.chaseT=0;K.lost=0;K.repath=0;}   // line finished: now the scream and the chase
  }else if(K.st==='hunt'){
    mode='chase';K.huntT+=dt;K.repath-=dt;
    if(K.repath<=0){K.repath=1;repath(K.hr,K.hc);}
    const more=followPath(V_HUNT,dt);
    if(sees&&dist<14)startChase();
    else if(!more||K.huntT>45)backToPatrol(4);
  }else if(K.st==='watch'){
    face=toP;K.watchT+=dt;
    if(inView){K.seenT+=dt;K.awayT=0;}else if(K.seenT>1)K.awayT+=dt;
    const hidden=!seenByAny(K.x,K.z);                                // never pop out of existence in front of anyone
    if(hidden&&(dist<5||(K.seenT===0&&K.watchT>16)))vanish();
    else if(K.hops>=1&&K.seenT>2.5&&dist<14)startChase();
    else if(hidden&&K.awayT>.5){K.hops++;hop(dist);}
  }else if(K.st==='patrol'){
    K.nextWatch-=dt;
    if(K.sub==='idle'){K.wait-=dt;if(K.wait<=0)newDest();}
    else{mode='walk';if(!followPath(V_PATROL,dt)){K.sub='idle';K.wait=.5+Math.random()*1.5;}}
    if(sees&&dist<17)startChase();                                  // seen: no more crouching and creeping up, it goes straight into the chase
    else if(K.nextWatch<=0&&dist>14)startWatch();
  }else if(K.st==='investigate'){
    K.invT+=dt;
    if(K.sub==='idle'){                                              // arrived: look around, then check another spot nearby
      K.wait-=dt;
      if(K.wait<=0){if(K.invLeft>0){K.invLeft--;pickNoiseSpot();}else backToPatrol(2);}
    }else{mode='walk';if(!followPath(V_INVEST,dt)){K.sub='idle';K.wait=1+Math.random()*1.5;}}
    if(sees&&dist<17)startChase();                                  // same as patrolling: if it sees you, it chases
    else if(K.invT>60)backToPatrol(3);
  }else if(K.st==='stalk'){
    mode='stalk';K.stalkT+=dt;K.repath-=dt;
    if(K.repath<=0){K.repath=.5;repath(pr,pc);}
    followPath(V_STALK,dt);
    if(sees)K.lost=0;else K.lost+=dt;
    if(dist<8||(K.stalkT>9&&sees))startChase();
    else if(K.lost>6)backToPatrol(2);
  }else{ // chase
    mode='chase';K.chaseT+=dt;K.repath-=dt;
    if(K.repath<=0){K.repath=.25;if(hid)repath(K.ls[0],K.ls[1]);else repath(pr,pc);}   // hidden by smoke: it only runs to where it last saw you
    if(sees&&dist<10){K.th=toP;moveToward(P.x,P.z,V_CHASE,dt);}else followPath(V_CHASE,dt);
    if(sees)K.lost=0;else K.lost+=dt;
    if(dist<1.25&&sees){K.st='caught';K.ct=0;}
    else if(K.lost>5||K.chaseT>18)backToPatrol(3);
  }
  K.h+=wrapA((face!==null?face:K.th)-K.h)*Math.min(1,dt*(K.st==='chase'||K.st==='stare'?10:4));
  CREATURE.root.position.set(K.x,floorY(K.x,K.z),K.z);CREATURE.root.rotation.y=K.h;
  CREATURE.setMode(mode);CREATURE.setYaw(wrapA(toP-K.h));CREATURE.anim(dt,t);
  return mode;
}


// ---------- the duct crawler (built from duct-crawler.html): a blind thing that lives only inside the vents ----------
// DCM = its model: the viewer's own mesh builders and crawl animation, drawn with three.js (vertex colours, flat shaded, snapped to the same pixel grid as the creature)
function makeDCM(){
const SC=1.5;   // the model was made for a narrower duct than the game's vents, so it is drawn this much bigger
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const vlen=a=>Math.hypot(a[0],a[1],a[2]),norm=a=>{const l=vlen(a)||1;return [a[0]/l,a[1]/l,a[2]/l];};
const lerp=(a,b,t)=>a+(b-a)*t,mixc=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)];
const sm=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);};
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function hash3(x,y,z){let h=Math.imul(x|0,374761393)^Math.imul(y|0,668265263)^Math.imul(z|0,1274126177);h=Math.imul(h^(h>>>13),1103515245);h^=h>>>16;return (h>>>0)/4294967296;}
function vnoise(x,y,z){
  const xi=Math.floor(x),yi=Math.floor(y),zi=Math.floor(z);let xf=x-xi,yf=y-yi,zf=z-zi;
  xf=xf*xf*(3-2*xf);yf=yf*yf*(3-2*yf);zf=zf*zf*(3-2*zf);
  const h=(a,b,c)=>hash3(xi+a,yi+b,zi+c);
  return lerp(lerp(lerp(h(0,0,0),h(1,0,0),xf),lerp(h(0,1,0),h(1,1,0),xf),yf),lerp(lerp(h(0,0,1),h(1,0,1),xf),lerp(h(0,1,1),h(1,1,1),xf),yf),zf);
}
// 4x4 column-major
const mI=()=>[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
function mMul(a,b){const o=new Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}return o;}
function mRot(rx,ry,rz){
  const cx=Math.cos(rx),sx=Math.sin(rx),cy=Math.cos(ry),sy=Math.sin(ry),cz=Math.cos(rz),sz=Math.sin(rz);
  const X=[1,0,0,0,0,cx,sx,0,0,-sx,cx,0,0,0,0,1],Y=[cy,0,-sy,0,0,1,0,0,sy,0,cy,0,0,0,0,1],Z=[cz,sz,0,0,-sz,cz,0,0,0,0,1,0,0,0,0,1];
  return mMul(Y,mMul(X,Z));
}
function mTRS(t,r){const m=mRot(r[0],r[1],r[2]);m[12]=t[0];m[13]=t[1];m[14]=t[2];return m;}
const mP=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
const mV=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2],m[1]*p[0]+m[5]*p[1]+m[9]*p[2],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]];
const mVT=(m,p)=>[m[0]*p[0]+m[1]*p[1]+m[2]*p[2],m[4]*p[0]+m[5]*p[1]+m[6]*p[2],m[8]*p[0]+m[9]*p[1]+m[10]*p[2]];   // transpose of the rotation part = inverse for a rigid transform
// a matrix whose +Y axis runs from A towards B; 'up' picks which way the local X/Z axes face
function segMat(A,B,up){
  const y=norm(sub(B,A));let x=cross(up,y);if(vlen(x)<1e-4)x=cross([1,0,0],y);x=norm(x);const z=cross(x,y);
  return [x[0],x[1],x[2],0,y[0],y[1],y[2],0,z[0],z[1],z[2],0,A[0],A[1],A[2],1];
}

// ---------- meshes: p = xyz list, i = triangle indices, c = one rgb per triangle ----------
const M0=()=>({p:[],i:[],c:[]});
function ellipsoid(rx,ry,rz,ns=10,nr=7){
  const m=M0();
  for(let j=0;j<=nr;j++){const th=j/nr*Math.PI,y=Math.cos(th),rr=Math.sin(th);for(let i=0;i<ns;i++){const a=i/ns*6.28318;m.p.push(Math.cos(a)*rr*rx,y*ry,Math.sin(a)*rr*rz);}}
  for(let j=0;j<nr;j++)for(let i=0;i<ns;i++){const a=j*ns+i,b=j*ns+(i+1)%ns,c=(j+1)*ns+i,d=(j+1)*ns+(i+1)%ns;m.i.push(a,c,b,b,c,d);}
  return m;
}
function cyl(r0,r1,len,ns=6,caps=true){   // along +Y from 0 to len
  const m=M0();
  for(let i=0;i<ns;i++){const a=i/ns*6.28318;m.p.push(Math.cos(a)*r0,0,Math.sin(a)*r0);}
  for(let i=0;i<ns;i++){const a=i/ns*6.28318;m.p.push(Math.cos(a)*r1,len,Math.sin(a)*r1);}
  for(let i=0;i<ns;i++){const j=(i+1)%ns;m.i.push(i,ns+i,j,j,ns+i,ns+j);}
  if(caps){const b=m.p.length/3;m.p.push(0,0,0,0,len,0);for(let i=0;i<ns;i++){const j=(i+1)%ns;m.i.push(b,j,i,b+1,ns+i,ns+j);}}
  return m;
}
function box(w,h,d){
  const m=M0(),x=w/2,y=h/2,z=d/2;
  m.p.push(-x,-y,-z,x,-y,-z,x,y,-z,-x,y,-z,-x,-y,z,x,-y,z,x,y,z,-x,y,z);
  m.i.push(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5);
  return m;
}
function tube(path,radii,ns=5,closed=false){   // a pipe along a list of points
  const m=M0(),n=path.length;
  for(let k=0;k<n;k++){
    const a=path[closed?(k+n-1)%n:Math.max(0,k-1)],b=path[closed?(k+1)%n:Math.min(n-1,k+1)];
    const t=norm(sub(b,a));let n1=cross(t,[0,1,0]);if(vlen(n1)<1e-3)n1=cross(t,[1,0,0]);n1=norm(n1);const n2=cross(t,n1);
    const r=Array.isArray(radii)?radii[k]:radii;
    for(let i=0;i<ns;i++){const q=i/ns*6.28318,c=Math.cos(q)*r,s=Math.sin(q)*r;m.p.push(path[k][0]+n1[0]*c+n2[0]*s,path[k][1]+n1[1]*c+n2[1]*s,path[k][2]+n1[2]*c+n2[2]*s);}
  }
  const rings=closed?n:n-1;
  for(let k=0;k<rings;k++){const k2=(k+1)%n;for(let i=0;i<ns;i++){const j=(i+1)%ns;m.i.push(k*ns+i,k2*ns+i,k*ns+j,k*ns+j,k2*ns+i,k2*ns+j);}}
  return m;
}
function placeM(m,M,sc){
  const o=M0();o.i=m.i.slice();o.c=m.c.slice();
  for(let k=0;k<m.p.length;k+=3){const p=mP(M,sc?[m.p[k]*sc[0],m.p[k+1]*sc[1],m.p[k+2]*sc[2]]:[m.p[k],m.p[k+1],m.p[k+2]]);o.p.push(p[0],p[1],p[2]);}
  return o;
}
const place=(m,o={})=>{const s=o.s==null?null:(Array.isArray(o.s)?o.s:[o.s,o.s,o.s]);return placeM(m,mTRS(o.t||[0,0,0],o.r||[0,0,0]),s);};
function merge(list){
  const o=M0();
  for(const m of list){const b=o.p.length/3;for(const v of m.p)o.p.push(v);for(const i of m.i)o.i.push(i+b);for(const c of m.c)o.c.push(c);}
  return o;
}
function paint(m,fn){
  m.c=[];
  for(let t=0;t<m.i.length;t+=3){
    const a=m.i[t]*3,b=m.i[t+1]*3,c=m.i[t+2]*3;
    const x=(m.p[a]+m.p[b]+m.p[c])/3,y=(m.p[a+1]+m.p[b+1]+m.p[c+1])/3,z=(m.p[a+2]+m.p[b+2]+m.p[c+2])/3;
    const col=fn(x,y,z,t/3);m.c.push(col[0],col[1],col[2]);
  }
  return m;
}
function cut(m,pred){   // drop triangles whose centre satisfies pred
  const o=M0();
  for(let t=0;t<m.i.length;t+=3){
    const a=m.i[t]*3,b=m.i[t+1]*3,c=m.i[t+2]*3;
    const x=(m.p[a]+m.p[b]+m.p[c])/3,y=(m.p[a+1]+m.p[b+1]+m.p[c+1])/3,z=(m.p[a+2]+m.p[b+2]+m.p[c+2])/3;
    if(pred(x,y,z))continue;
    const base=o.p.length/3;
    for(const q of [a,b,c])o.p.push(m.p[q],m.p[q+1],m.p[q+2]);
    o.i.push(base,base+1,base+2);
    if(m.c.length)o.c.push(m.c[t],m.c[t+1],m.c[t+2]);
  }
  return o;
}

// ---------- palette ----------
const SKIN=[152,142,126],SKIN2=[116,124,108],BRUISE=[92,64,82],BLOOD=[102,12,14],WET=[150,22,26],RAW=[156,46,52],BONE=[198,188,160],FAT=[200,168,104],
      GUT=[152,66,80],GUT2=[112,40,58],HAIR=[22,18,16],TEETH=[190,172,126],DARK=[8,3,4],LUNG=[124,56,66];
const jit=(c,i,a=14)=>{const j=(hash3(i,7,3)-.5)*a;return [c[0]+j,c[1]+j*.9,c[2]+j*.9];};
function skinFn(bl=.7,extra){
  return (x,y,z,i)=>{
    let c=mixc(SKIN,SKIN2,sm(.35,.7,vnoise(x*40+3,y*40,z*40)));
    c=mixc(c,[84,98,108],(1-sm(0,.035,Math.abs(vnoise(x*28+9,y*28,z*28+2)-.5)))*.4);
    c=mixc(c,BRUISE,sm(.58,.8,vnoise(x*55+11,y*55,z*55+5))*.8);
    c=mixc(c,BLOOD,sm(.78-.22*bl,.92-.22*bl,vnoise(x*60+21,y*60+3,z*60))*Math.min(1,bl*1.3));
    if(extra)c=extra(c,x,y,z)||c;
    return jit(c,i);
  };
}
const boneFn=(bl=.5)=>(x,y,z,i)=>jit(mixc(BONE,BLOOD,sm(.55-.25*bl,.85-.25*bl,vnoise(x*50+4,y*50,z*50+9))*.9),i,18);

// ---------- scene graph ----------
class Node{constructor(){this.t=[0,0,0];this.r=[0,0,0];this.kids=[];this.mesh=null;this.local=null;this.world=null;}add(n){this.kids.push(n);return n;}}
function updateNode(n,parent){const L=n.local||mTRS(n.t,n.r);n.world=parent?mMul(parent,L):L;for(const k of n.kids)updateNode(k,n.world);}

// ============================================================
//  THE CREATURE
//  Its own space: +Z is forward, +Y is up, the floor is y=0.
// ============================================================
const ARM_A=.40,ARM_B=.40;
function buildHead(){
  const parts=[],S=skinFn,J=c=>(x,y,z,i)=>jit(c,i);
  // cranium, with a patch of bare skull over the right temple
  parts.push(paint(place(ellipsoid(.092,.105,.1,14,10),{t:[0,.02,0]}),S(.7,(c,x,y,z)=>{
    const d=Math.hypot(x-.055,y-.085,z-.02);if(d<.045)return mixc(BONE,BLOOD,sm(.02,.045,d));
    if(y>.06&&z<-.02)return mixc(c,HAIR,.5);
  })));
  // brow ridge, cheekbones, ears
  parts.push(paint(place(ellipsoid(.082,.014,.03,10,4),{t:[0,.046,.08]}),S(.8)));
  for(const s of [1,-1]){
    parts.push(paint(place(ellipsoid(.02,.016,.03,6,4),{t:[s*.062,-.04,.06]}),S(.7)));
    parts.push(paint(place(ellipsoid(.008,.027,.018,6,5),{t:[s*.093,-.01,-.005],r:[0,0,s*.15]}),S(s<0?1:.6,c=>s<0?mixc(c,RAW,.4):c)));
  }
  // upper face
  parts.push(paint(place(ellipsoid(.068,.075,.082,12,8),{t:[0,-.06,.028]}),S(.9,(c,x,y,z)=>{if(y<-.075)return mixc(c,BLOOD,.55);})));
  // torn open cheek showing the jaw bone and back teeth
  parts.push(paint(place(ellipsoid(.014,.034,.04,6,5),{t:[.062,-.075,.04]}),(x,y,z,i)=>jit(mixc(RAW,BLOOD,.4),i)));
  parts.push(paint(place(box(.01,.012,.014),{t:[.07,-.085,.045]}),J(TEETH)));
  parts.push(paint(place(box(.01,.012,.014),{t:[.07,-.07,.03]}),J(TEETH)));
  // gums, torn lip remnants and upper teeth (a few are missing)
  parts.push(paint(place(ellipsoid(.062,.011,.072,10,4),{t:[0,-.108,.03]}),J(RAW)));
  for(const s of [1,-1])parts.push(paint(place(ellipsoid(.012,.007,.02,5,4),{t:[s*.05,-.1,.07],r:[0,s*.5,0]}),(x,y,z,i)=>jit(mixc(RAW,SKIN,.4),i)));
  for(let k=-4;k<=4;k++){
    if(k===2||k===-3)continue;
    const a=k*.19,h=(Math.abs(k)===3?.03:.022)+hash3(k,1,1)*.008;
    parts.push(paint(place(box(Math.abs(k)<2?.016:.013,h,.009),{t:[Math.sin(a)*.062,-.118,.03+Math.cos(a)*.066],r:[0,a,0]}),(x,y,z,i)=>jit(mixc(TEETH,BLOOD,y<-.12?.35:0),i)));
  }
  // the dark inside of the mouth
  parts.push(paint(place(ellipsoid(.05,.04,.06,8,5),{t:[0,-.1,.03]}),()=>DARK));
  // eye sockets: raw red rims with empty black holes (the left one is bigger and torn, the bone rim shows)
  for(const s of [1,-1]){
    const big=s>0?1.15:1,ty=s>0?.03:.018;
    parts.push(paint(place(ellipsoid(.036*big,.034*big,.016,10,7),{t:[s*.042,ty,.085]}),(x,y,z,i)=>jit(mixc(RAW,BLOOD,.35),i)));
    parts.push(paint(place(ellipsoid(.025*big,.024*big,.014,8,6),{t:[s*.042,ty-.002,.0915]}),()=>DARK));
    if(s>0){const rim=[];for(let a=0;a<10;a++){const q=a/10*6.28318;rim.push([s*.042+Math.cos(q)*.037*big,ty+Math.sin(q)*.035*big,.093]);}
      parts.push(paint(tube(rim,.0045,4,true),boneFn(.45)));}
    parts.push(paint(place(ellipsoid(.0075,.058,.006,5,5),{t:[s*.047,ty-.07,.074]}),(x,y,z,i)=>jit(BLOOD,i,20)));
    parts.push(paint(place(ellipsoid(.005,.04,.005,5,5),{t:[s*.034,ty-.062,.077]}),(x,y,z,i)=>jit(mixc(BLOOD,WET,.4),i,20)));
  }
  // flap of eyelid skin hanging off the bigger socket
  parts.push(paint(place(box(.03,.02,.003),{t:[.052,.058,.097],r:[.3,0,.5]}),S(.8)));
  // the nose is gone: a ragged hole, a splinter of nasal bone above it
  parts.push(paint(place(ellipsoid(.019,.025,.012,7,5),{t:[0,-.02,.092]}),J(RAW)));
  parts.push(paint(place(ellipsoid(.011,.017,.01,6,5),{t:[0,-.022,.096]}),()=>DARK));
  parts.push(paint(place(box(.01,.022,.006),{t:[0,.008,.094],r:[.25,0,0]}),boneFn(.5)));
  // thin dark hair, matted down the back and side of the skull
  for(let k=0;k<26;k++){
    const a=2.0+hash3(k,2,2)*2.4,e=.25+hash3(k,3,2)*1.0;
    const P=[Math.sin(a)*Math.cos(e)*.088,.02+Math.sin(e)*.1,Math.cos(a)*Math.cos(e)*.095];
    const out=norm([P[0],P[1]-.02,P[2]]),dir1=norm(add(mul(out,.45),[0,-1,-.25])),mid=add(P,mul(dir1,.07)),dir2=norm([dir1[0]*.5,-1,dir1[2]*.5-.1]),end=add(mid,mul(dir2,.06+hash3(k,5,5)*.07));
    parts.push(paint(placeM(cyl(.0045,.003,.1,3,false),segMat(P,mid,[0,0,1])),()=>HAIR));
    parts.push(paint(placeM(cyl(.003,.0015,.1,3,false),segMat(mid,end,[0,0,1])),()=>HAIR));
  }
  const head=merge(parts);
  // the lower jaw hangs from a hinge and is broken: it swings to one side
  const jp=[];
  jp.push(paint(place(ellipsoid(.058,.028,.07,12,7),{t:[0,-.032,.06]}),S(1,(c,x,y,z)=>{if(z>.1)return mixc(c,BLOOD,.7);})));
  jp.push(paint(place(ellipsoid(.05,.012,.06,8,4),{t:[0,-.004,.062]}),J(RAW)));
  for(const s of [1,-1])jp.push(paint(tube([[s*.058,.032,.0],[s*.062,-.03,.012],[s*.054,-.046,.06],[s*.026,-.05,.1],[0,-.05,.112]],.0065,5),boneFn(.5)));  // mandible
  jp.push(paint(place(ellipsoid(.022,.016,.014,6,5),{t:[0,-.045,.112]}),S(.9)));   // chin
  for(let k=-4;k<=4;k++){
    if(k===-1)continue;
    const a=k*.2;
    jp.push(paint(place(box(Math.abs(k)<2?.015:.013,.017+hash3(k,9,1)*.008+(Math.abs(k)===3?.007:0),.009),{t:[Math.sin(a)*.048,.004,.062+Math.cos(a)*.052],r:[0,a,0]}),(x,y,z,i)=>jit(mixc(TEETH,BLOOD,.25),i)));
  }
  return {head,jaw:merge(jp)};
}
function buildHeadMesh(){return buildHead();}

function buildTorso(){
  const P=[];
  // intact chest and shoulders at the front
  P.push(paint(place(ellipsoid(.18,.125,.16,12,8),{t:[0,0,.13]}),skinFn(.55)));
  for(const s of [1,-1])P.push(paint(place(ellipsoid(.062,.05,.07,8,6),{t:[s*.16,.01,.16]}),skinFn(.6)));
  P.push(paint(place(ellipsoid(.1,.04,.08,8,5),{t:[0,.07,.17]}),skinFn(.6)));   // trapezius
  // the rear half of the skin shell: ragged, with the whole top and right side torn away
  const rag=(x,y,z)=>.02+.07*(vnoise(z*18,3,7)-.5)+.03*(vnoise(z*40,9,1)-.5);
  let shell=ellipsoid(.172,.123,.2,14,9);
  shell=place(shell,{t:[0,0,-.1]});
  shell=cut(shell,(x,y,z)=>(x-y*.5)<rag(x,y,z)||z<-.25+.06*(vnoise(x*30,y*30,5)-.5));
  P.push(paint(shell,(x,y,z,i)=>{
    let c=skinFn(.75)(x,y,z,i);const s=(x-y*.5)-rag(x,y,z);
    if(s<.03||z<-.2)c=mixc(c,mixc(RAW,FAT,vnoise(x*70,y*70,z*70)),.8);return c;
  }));
  // dark chest cavity and the lungs still in it
  P.push(paint(place(ellipsoid(.125,.082,.22,10,7),{t:[0,0,-.14]}),()=>[30,5,7]));
  for(const s of [1,-1]){
    P.push(paint(place(ellipsoid(.058,.05,.11,8,6),{t:[s*.06,.012,-.09],r:[0,0,0]}),(x,y,z,i)=>jit(mixc(LUNG,BLOOD,.5*vnoise(x*50,y*50,z*50)),i)));
  }
  P.push(paint(place(ellipsoid(.032,.03,.04,7,5),{t:[-.012,-.04,-.04]}),(x,y,z,i)=>jit(mixc(RAW,WET,.4),i)));   // heart
  P.push(paint(place(ellipsoid(.07,.035,.05,8,5),{t:[-.03,-.045,-.2]}),(x,y,z,i)=>jit([92,28,34],i)));   // liver
  for(const s of [1,-1])P.push(paint(place(ellipsoid(.022,.018,.2,6,6),{t:[s*.04,.078,-.1]}),(x,y,z,i)=>jit(mixc(RAW,BLOOD,.3+.5*vnoise(x*60,y*200,z*60)),i,18)));   // muscle along the spine
  // the ribs, with grey cartilage toward the breastbone
  for(let k=0;k<7;k++){
    const z=-k*.036,rx=.158-k*.0075,ry=.108-k*.0055,path=[];
    for(let a=0;a<18;a++){const q=a/18*6.28318;path.push([Math.cos(q)*rx,Math.sin(q)*ry,z+(1-Math.sin(q))*.014]);}
    const bf=boneFn(.55);P.push(paint(tube(path,.0085-k*.0003,5,true),(x,y,z2,i)=>y<-.07?jit([172,174,150],i):bf(x,y,z2,i)));
  }
  P.push(paint(place(box(.028,.008,.2),{t:[0,-.103,-.08]}),boneFn(.5)));   // breastbone
  // the spine runs past the last rib and is simply snapped off
  const sp=[];
  for(let k=0;k<12;k++){
    const z=.06-k*.04,y=.088-.0007*k*k*.8;
    const v=place(box(.032,.024,.032),{t:[0,y,z],r:[.05*k*0.2,0,0]});sp.push(paint(v,boneFn(.7)));
    sp.push(paint(place(box(.07,.01,.012),{t:[0,y-.004,z]}),boneFn(.6)));
    sp.push(paint(place(box(.01,.026,.02),{t:[0,y+.02,z]}),boneFn(.6)));
    sp.push(paint(place(box(.026,.006,.026),{t:[0,y,z-.02]}),()=>[120,96,84]));   // disc
  }
  P.push(...sp);
  // the ragged tear where it ends
  const ringZ=-.255;
  P.push(paint(place(ellipsoid(.138,.098,.03,12,5),{t:[0,0,ringZ]}),(x,y,z,i)=>jit(mixc(RAW,FAT,vnoise(x*60,y*60,z*60)),i)));
  P.push(paint(place(ellipsoid(.1,.07,.012,10,4),{t:[0,0,ringZ-.025]}),()=>[28,4,6]));
  for(let k=0;k<16;k++){
    const q=k/16*6.28318,rr=.8+hash3(k,4,4)*.25;
    const x=Math.cos(q)*.125*rr,y=Math.sin(q)*.088*rr,len=.04+hash3(k,6,6)*.09;
    const sp1=cyl(.026,0,len,4,false);
    P.push(paint(place(sp1,{t:[x,y,ringZ-.02],r:[-1.5708+Math.sin(q)*.4,Math.cos(q)*-.4,0]}),(x2,y2,z2,i)=>jit(mixc(RAW,mixc(FAT,BLOOD,.4),sm(0,len,y2)),i)));
  }
  // loose flaps of skin
  for(let k=0;k<6;k++){
    const z=-.03-k*.04,s=k%2?1:-1;
    P.push(paint(place(box(.014,.05,.034),{t:[s*.15,-.07,z],r:[0,0,s*.35]}),skinFn(.8)));
  }
  // broken-off collar bones
  for(const s of [1,-1])P.push(paint(place(cyl(.008,.007,.12,4),{t:[s*.02,.095,.2],r:[0,0,-s*1.3]}),boneFn(.5)));
  return merge(P);
}

// ---------- arms and hands ----------
function handMesh(){
  const P=[],skin=skinFn(.55);
  P.push(paint(place(ellipsoid(.03,.03,.024,8,6),{t:[0,0,0]}),skin));
  P.push(paint(place(ellipsoid(.04,.047,.015,8,6),{t:[0,.048,-.003]}),skinFn(.8,c=>mixc(c,[70,40,40],.35))));
  P.push(paint(place(ellipsoid(.014,.03,.014,5,5),{t:[-.034,.032,-.006],r:[0,0,.5]}),skin));   // thumb pad
  for(let k=0;k<3;k++)P.push(paint(placeM(cyl(.0045,.003,.075,4,false),mTRS([-.015+k*.015,.01,.012],[0,0,0])),()=>[132,126,112]));   // tendons on the back
  const mk=(base,splay,lens,curl,r0)=>{
    let p=base.slice(),bend=0;
    for(let s=0;s<lens.length;s++){
      bend+=curl;
      const R=mRot(-bend,0,splay),d=mV(R,[0,1,0]),rr=r0*(1-.18*s);
      P.push(paint(placeM(cyl(rr,r0*(1-.18*(s+1)),lens[s],5,true),mTRS(p,[-bend,0,splay])),(x,y,z,i)=>jit(mixc(mixc(SKIN,SKIN2,.5),BLOOD,s===lens.length-1?.8:.25),i,16)));
      P.push(paint(place(ellipsoid(rr*1.12,rr*1.12,rr*1.12,5,4),{t:p}),(x,y,z,i)=>jit(mixc(SKIN,SKIN2,.5),i,16)));   // knuckle
      p=add(p,mul(d,lens[s]));
    }
    // a nail: some torn off, some yellowed
    P.push(paint(place(box(.009,.014,.004),{t:add(p,[0,-.004,.006]),r:[-bend,0,splay]}),()=>hash3(Math.round(base[0]*1000),Math.round(base[1]*1000),1)>.5?[60,14,14]:[150,128,98]));
  };
  const L=[[.066,.052,.04],[.074,.058,.043],[.07,.055,.04],[.058,.046,.034]];
  for(let k=0;k<4;k++)mk([-.027+k*.018,.092,0],(k-1.5)*-.14,L[k],.22+k*.02,.0095);
  mk([-.036,.03,0],1.0,[.05,.042,.034],.15,.011);   // thumb
  return merge(P);
}
function armMeshes(side){
  const wound=(a,b)=>(c,x,y,z)=>{
    const g=sm(a,a+.03,y)*(1-sm(b-.03,b,y));
    const n=vnoise(x*70,y*70,z*70);
    if(g>0&&n>.3)return mixc(c,mixc(RAW,BLOOD,.4*n),g*.9);
    if(y>a+.04&&y<b-.04&&n>.78)return BONE;
  };
  const prof=(L,r)=>tube(r.map((_,k)=>[0,k/(r.length-1)*L,0]),r,7);
  const up=merge([prof(ARM_A,[.04,.05,.049,.044,.038,.036]),place(ellipsoid(.056,.056,.056,8,6),{})]);
  paint(up,skinFn(.5,side>0?wound(.12,.27):undefined));
  const fo=merge([prof(ARM_B,[.04,.043,.036,.03,.025,.024]),place(ellipsoid(.042,.042,.042,8,6),{}),place(ellipsoid(.02,.03,.02,6,5),{t:[0,.01,-.034]})]);   // elbow point
  if(side<0)fo.bone=1;
  paint(fo,skinFn(.6,side<0?wound(.1,.3):(c,x,y)=>y>.3?mixc(c,BLOOD,.5):c));
  if(side<0){const b=paint(place(cyl(.011,.006,.1,5),{t:[.022,.19,-.008],r:[0,0,-.55]}),boneFn(.6));const m=merge([fo,b]);return {up,fo:m};}   // snapped bone through the forearm
  return {up,fo};
}

const STRIDE=.7,ZF=.86,STANCE=.55,ease=x=>x*x*(3-2*x);
function ik(Sh,T,a,b,pole){
  let d=sub(T,Sh),dl=vlen(d);const maxd=a+b-.002,mind=Math.abs(a-b)+.01;
  dl=clamp(dl,mind,maxd);const dir=norm(d),Tc=add(Sh,mul(dir,dl));
  const along=(a*a-b*b+dl*dl)/(2*dl),h=Math.sqrt(Math.max(0,a*a-along*along));
  let pp=sub(pole,mul(dir,dot(pole,dir)));pp=norm(pp);
  return {E:add(add(Sh,mul(dir,along)),mul(pp,h)),W:Tc};
}
const S={t:0,phase:0,lunge:0,I:0,C:0,stun:0,h:0,gutsInit:false};
let HOLD=mI();const prevPh=[0,0],stepEv=[];
const world=new Node(),crea=world.add(new Node()),body=crea.add(new Node());
const TORSO=buildTorso();
body.mesh=TORSO;
const HM=buildHeadMesh();
const neck=body.add(new Node());neck.mesh=paint(merge([tube([[0,0,0],[0,.25,0],[0,.5,0],[0,.75,0],[0,1,0]],[.056,.047,.04,.04,.045],8),place(cyl(.011,.008,1,4),{t:[.034,0,0]}),place(cyl(.011,.008,1,4),{t:[-.034,0,0]})]),skinFn(.75,(c,x,y)=>y<.12?mixc(c,mixc(RAW,FAT,.3),.6):c));
const head=body.add(new Node());head.mesh=HM.head;
const jaw=head.add(new Node());jaw.mesh=HM.jaw;
const HAND=handMesh();
const arms=[];
for(const side of [1,-1]){
  const am=armMeshes(side),a={side,up:new Node(),fo:new Node(),hand:new Node(),prevP:0};
  a.up.mesh=am.up;a.fo.mesh=am.fo;
  a.hand.mesh=side>0?placeM(HAND,mI(),[1.35,1.35,1.35]):placeM(HAND,mI(),[-1.35,1.35,1.35]);
  body.add(a.up);body.add(a.fo);body.add(a.hand);arms.push(a);
}
const GL=.075*SC,guts=[];
function gutChain(anchor,n,r0,r1){
  const g={anchor,n,id:guts.length,pts:[],prev:[],r:[]};
  for(let i=0;i<n;i++)g.r.push(lerp(r0,r1,i/(n-1)));
  g.node=world.add(new Node());guts.push(g);return g;
}
gutChain([.03,-.055,-.285],14,.036*SC,.018*SC);
gutChain([-.05,.005,-.285],11,.026*SC,.014*SC);
function pose(dt){
  const t=S.t,ph=S.phase,g=1-S.lunge,L=ease(clamp(S.lunge,0,1)),I=S.I,C=S.C,ST=S.stun;
  const tw=(k,r)=>hash3(Math.floor(t*r),k,13);
  // body: it hauls itself along, rocking from shoulder to shoulder
  const bob=Math.sin(ph*Math.PI*4)*lerp(.014,.02,C)*g,roll=Math.sin(ph*Math.PI*2)*lerp(.08,.13,C)*g+(Math.sin(t*.6)*.04+Math.sin(t*1.8)*.012)*I+ST*Math.sin(t*38)*.07,yaw=Math.sin(ph*Math.PI*2+1)*lerp(.07,.12,C)*g+Math.sin(t*.35)*.05*I;
  const bodyY=lerp(lerp(.285,.19,I),.215,C)+bob+Math.sin(t*1.8)*.005*I,pitch=lerp(lerp(-.12,-.04,I),-.02,C)-L*.2-ST*.22+Math.sin(t*.9)*.01;
  crea.t=[0,0,0];
  body.t=[0,bodyY,0];body.r=[pitch,yaw+Math.sin(t*3.1)*.02*L,roll];
  const Wc=mTRS(crea.t,[0,0,0]),Wb=mMul(Wc,mTRS(body.t,body.r));
  const Rb=mRot(body.r[0],body.r[1],body.r[2]);   // body orientation only
  const toBody=p=>mVT(Rb,sub(p,body.t));          // creature-space point -> body space
  const dirBody=d=>mVT(Rb,d);
  // arms
  for(let ai=0;ai<2;ai++){
    const a=arms[ai],side=a.side;
    const p=(ph+(ai?.5:0))%1;
    // where the hand wants to be, in creature space
    let x=side*.36,y=.03,z,plant=1;
    if(p<STANCE){z=ZF-STRIDE*(p/STANCE);}
    else{
      const u=(p-STANCE)/(1-STANCE),e=ease(u);
      z=ZF-STRIDE+STRIDE*e;y=.03+lerp(.2,.11,C)*Math.sin(Math.PI*u);x+=side*lerp(.06,.1,C)*Math.sin(Math.PI*u);
      plant=p<.6?1-(p-STANCE)/.05:(p>.9?(p-.9)/.1:0);plant=clamp(plant,0,1);
    }
    if(I>.001){   // idle: both hands planted wide and low, one lifts and twitches now and then
      const lift=hash3(Math.floor(t*.35),ai,5)>.82?Math.sin(Math.PI*((t*.35)%1))*.06:0;
      x=lerp(x,side*.46,I);y=lerp(y,.03+lift,I);z=lerp(z,ZF-.08-ai*.05+Math.sin(t*1.8+ai)*.01,I);plant=lerp(plant,1,I);
    }
    if(ST>.001){y+=ST*(.2+.12*Math.sin(t*11+ai*2));x+=side*ST*.14*Math.sin(t*7+ai);plant=lerp(plant,0,ST);}   // stunned: the arms flail up off the floor
    if(p<prevPh[ai]-.5&&g>.5)stepEv.push(ai);   // a hand lands: that is a footstep
    prevPh[ai]=p;
    const lt=[side*.42,.4,ZF+.35];
    const tgt=[lerp(x,lt[0],L),lerp(y,lt[1],L),lerp(z,lt[2],L)];
    const sh=[side*.2,-.005,.17];
    const T=toBody(tgt),IK=ik(sh,T,ARM_A,ARM_B,[side*.7,1,-.55]);
    const pole=[side*.7,1,-.55];
    a.up.local=segMat(sh,IK.E,pole);a.fo.local=segMat(IK.E,IK.W,pole);
    const fwd=dirBody(norm([0,-.18+.3*L,1])),limp=norm(add(norm(sub(IK.W,IK.E)),[0,-.35,.1]));
    const pl=Math.max(plant*(1-L),0);
    const hd=norm(mixc(limp,fwd,pl)),hup=dirBody([0,-1,0]);
    a.hand.local=segMat(IK.W,add(IK.W,hd),hup);
  }
  // neck and head
  const sway=Math.sin(t*1.1)*.35*g*(1-.6*I)+Math.sin(t*.45)*.6*I*g+Math.sin(t*3.3)*.1*L,roll2=Math.sin(t*.8+1)*.2*g;
  const jerk=(tw(1,2.6)>.8?(tw(2,2.6)-.5)*.8:0)*g*(1+I);
  const A=[0,.035,.25],Hc=[Math.sin(t*.9)*.015+jerk*.03,-.005-.03*I-.012*C+Math.sin(t*1.4)*.012+Math.sin(ph*Math.PI*4)*.012*C,.47+L*.04];
  neck.local=segMat(A,add(Hc,[0,0,-.05]),[1,0,0]);
  // the neck cylinder is 1 long: scale to fit
  const nl=vlen(sub(add(Hc,[0,0,-.05]),A));neck.local=mMul(neck.local,[1,0,0,0,0,nl,0,0,0,0,1,0,0,0,0,1]);
  head.local=mTRS(Hc,[lerp(lerp(lerp(.46,.72,I),.3,C),.62,L)+Math.sin(t*1.7)*.05*g-ST*1.1,sway+jerk+ST*(tw(3,30)-.5)*.6,roll2]);
  const open=.5+.12*Math.sin(t*2.3)+.18*Math.abs(Math.sin(ph*Math.PI*2))*g+L*.8+.12*I*sm(.5,1,Math.sin(t*.4))+.05*I*Math.sin(t*13)+.3*C+ST*(.7+.3*Math.sin(t*9));
  jaw.local=mMul(mTRS([.011,-.085,-.005],[open,0,.13]),mI());
  // guts
  const Wbody=mMul(HOLD,Wb);   // guts live in world space
  for(const gch of guts){
    const anc=mP(Wbody,gch.anchor);
    if(!S.gutsInit||gch.pts.length===0){
      const fxv=Math.sin(S.h),fzv=Math.cos(S.h);
      gch.pts=[];gch.prev=[];
      for(let i=0;i<gch.n;i++){const q=[anc[0]-fxv*i*GL*.9+fzv*Math.sin(i*.8+gch.id*2.1)*.07*SC*sm(0,4,i),Math.max(gch.r[i],.02),anc[2]-fzv*i*GL*.9-fxv*Math.sin(i*.8+gch.id*2.1)*.07*SC*sm(0,4,i)];gch.pts.push(q);gch.prev.push(q.slice());}
    }
    {
      gch.pts[0]=anc;gch.prev[0]=anc.slice();
      for(let i=1;i<gch.n;i++){
        const q=gch.pts[i],pv=gch.prev[i];
        const vx=(q[0]-pv[0])*.7,vy=(q[1]-pv[1])*.7-.45*dt*dt*8,vz=(q[2]-pv[2])*.7;
        pv[0]=q[0];pv[1]=q[1];pv[2]=q[2];q[0]+=vx+(vnoise(i*.8+gch.id*7,S.t*.5,gch.id)-.5)*.006*sm(0,4,i);q[1]+=vy;q[2]+=vz;
        if(q[1]<gch.r[i]){q[1]=gch.r[i];pv[0]=lerp(pv[0],q[0],.6);pv[2]=lerp(pv[2],q[2],.6);}
      }
      for(let it=0;it<4;it++){
        for(let i=1;i<gch.n;i++){
          const a=gch.pts[i-1],b=gch.pts[i],d=sub(b,a),l=vlen(d)||1e-6,k=(l-GL)/l;
          if(i===1){b[0]-=d[0]*k;b[1]-=d[1]*k;b[2]-=d[2]*k;}
          else{b[0]-=d[0]*k*.5;b[1]-=d[1]*k*.5;b[2]-=d[2]*k*.5;a[0]+=d[0]*k*.5;a[1]+=d[1]*k*.5;a[2]+=d[2]*k*.5;}
        }
        gch.pts[0]=anc;
      }
    }
    // one smooth bulging tube through the points (Catmull-Rom), instead of stiff links
    const pts=gch.pts,n=gch.n,SUB=3,path=[],rad=[],P=i=>pts[clamp(i,0,n-1)];
    for(let i=0;i<n-1;i++)for(let s=0;s<SUB;s++){
      const u=s/SUB,p0=P(i-1),p1=P(i),p2=P(i+1),p3=P(i+2),q=[0,1,2].map(k=>.5*(2*p1[k]+(-p0[k]+p2[k])*u+(2*p0[k]-5*p1[k]+4*p2[k]-p3[k])*u*u+(-p0[k]+3*p1[k]-3*p2[k]+p3[k])*u*u*u));
      const m=path.length,fl=1+.45*(1-sm(0,.14,m/(n*SUB)));
      const r=lerp(gch.r[i],gch.r[i+1],u)*(1+.3*Math.sin(m*1.25+gch.id*2)+.12*Math.sin(m*3.9))*fl;
      {const fq=.3+gch.id*.13;q[0]+=(Math.sin(m*fq+gch.id*2.3)+.5*Math.sin(m*fq*2.7+gch.id))*(.02+.06*m/(n*SUB));}q[1]=Math.max(q[1],r*.85);path.push(q);rad.push(r);
    }
    path.push(pts[n-1].slice());rad.push(gch.r[n-1]*.45);
    gch.node.mesh=paint(tube(path,rad,6),(x,y,z,i)=>{
      const k=Math.floor(i/12),a=i%12;
      let c=mixc(GUT,GUT2,.5+.5*Math.sin(k*.7+gch.id));
      c=mixc(c,BLOOD,sm(.65,.9,hash3(k,gch.id,5))*.7);
      if(k%7===3)c=mixc(c,FAT,.45);
      if(a<2)c=mixc(c,[84,44,92],.6);
      else if(a>=5&&a<=6)c=mixc(c,[200,120,124],.2);
      return jit(c,i,14);
    });
  }
  S.gutsInit=true;
}

// ---- three.js side ----
const mat=new THREE.MeshLambertMaterial({vertexColors:true,flatShading:true,side:THREE.DoubleSide,emissive:0x100808});
mat.onBeforeCompile=s=>{
  s.uniforms.snap=CREATURE.U.snap;s.uniforms.res=CREATURE.U.res;
  s.vertexShader='uniform float snap;uniform vec2 res;\n'+s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nif(snap>.5){vec2 g=res*.5;gl_Position.xy=floor(gl_Position.xy/gl_Position.w*g+.5)/g*gl_Position.w;}');
};
function toGeo(m){
  const n=m.i.length,pos=new Float32Array(n*3),col=new Float32Array(n*3);
  for(let t=0;t<n;t+=3){
    const r=(m.c[t]||200)/255,g=(m.c[t+1]||200)/255,b=(m.c[t+2]||200)/255;
    for(let j=0;j<3;j++){
      const vi=m.i[t+j]*3,o=(t+j)*3;
      pos[o]=m.p[vi];pos[o+1]=m.p[vi+1];pos[o+2]=m.p[vi+2];col[o]=r;col[o+1]=g;col[o+2]=b;
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));geo.setAttribute('color',new THREE.BufferAttribute(col,3));
  geo.computeVertexNormals();return geo;
}
const group=new THREE.Group();group.visible=false;scene.add(group);
function link(n){
  if(n.mesh){const o=new THREE.Mesh(toGeo(n.mesh),mat);o.matrixAutoUpdate=false;o.frustumCulled=false;group.add(o);n.obj=o;}
  for(const k of n.kids)link(k);
}
link(world);
function applyTree(n){
  if(n.obj){n.obj.matrix.fromArray(n.world);n.obj.matrixWorldNeedsUpdate=true;}
  for(const k of n.kids)applyTree(k);
}
return{
  show(v){group.visible=!!v;},
  reset(){S.gutsInit=false;},
  // x,z,h = where it is and which way it faces; moved = metres travelled since the last call; fl = idle / rush / lunge / stun; returns the hands that landed this frame
  update(x,z,h,dt,moved,fl){
    S.h=h;
    HOLD=mMul(mTRS([x,0,z],[0,h,0]),[SC,0,0,0,0,SC,0,0,0,0,SC,0,0,0,0,1]);
    world.local=HOLD;
    S.t+=dt;
    const lt=fl.lunge?1:0;S.lunge+=(lt-S.lunge)*(1-Math.exp(-dt*(lt?10:4)));
    S.I+=((fl.idle?1:0)-S.I)*(1-Math.exp(-dt*3));
    S.C+=((fl.rush?1:0)-S.C)*(1-Math.exp(-dt*4));
    S.stun+=((fl.stun?1:0)-S.stun)*(1-Math.exp(-dt*(fl.stun?14:4)));
    S.phase+=moved/(SC*STRIDE/STANCE)*(1-S.lunge);
    stepEv.length=0;
    pose(dt);
    updateNode(world,null);
    applyTree(world);
    for(const g of guts){   // the intestines are rebuilt every frame (they are already in world space)
      if(!g.node.mesh)continue;
      const geo=toGeo(g.node.mesh);
      if(!g.obj){g.obj=new THREE.Mesh(geo,mat);g.obj.frustumCulled=false;group.add(g.obj);}
      else{g.obj.geometry.dispose();g.obj.geometry=geo;}
    }
    return stepEv;
  }
};
}

// ---- the duct crawler's brain. It is BLIND: it never sees anyone, so smoke bombs and flashbangs do nothing to it, and only a gun can stun it.
// It hunts by sound: every footstep carries a little way (a lot further inside a vent), and it crawls through the vents to the spot nearest to the noise.
// It never leaves the ducts. It catches anyone crawling in a duct with it, and anyone standing right at a vent opening whose cover has been ripped off.
const DC_PROWL=1.2,DC_INVEST=3.0,DC_RUSH=4.4;   // m/s: wandering, going to a noise, and a noise it is close to or one made inside a vent
const DC_HUNT={every:14,rand:10,dur:11,nearest:.5};   // it does not wait for noise: every (every + up to rand) s it locks onto a player (the nearest one this often) and hunts them for dur s
const DC_AVOID=1;   // it never goes within this many duct cells of a vent entrance (the entrance cell itself and the DC_AVOID cells behind it are off limits), and it can no longer rip covers off or reach out of a vent
const DC_TP={cdMin:10,cdRand:8,farTrig:16,near:6,far:16,min:5,wide:30};   // noise teleport: cooldown (s) = cdMin + up to cdRand; it jumps if the noise is in another network or further than farTrig (m); lands near..far (m) from the noise (widens to wide if nothing fits), never closer than min to any player
const DC_ITEM={r:400,t:6};   // an item used inside a duct: how far the bang carries to the crawler (m; 400 covers the whole map, so it hears it from anywhere in the ducts), and how long (s) it stays the loudest thing it can hear
const DC_STUN=7,DC_CATCH=1.7,DC_SHOW=45;        // seconds a bullet stuns it, how close (m) counts as caught inside a duct, how near (m) you have to be for its model to be animated
const DCR={x:0,z:0,h:0,th:0,st:'prowl',tid:'',ct:0,stunT:0,path:[],pi:0,wait:3,hx:0,hz:0,hearT:99,huntT:0,huntId:'',hot:false,goal:-1,repath:0,on:false,gst:'prowl',gtid:'',nx:0,nz:0,nT:0};
const DCN=(function(){   // the biggest connected network of ducts: the only place it can be
  const comp=new Int16Array(R*C).fill(-1),lists=[];
  const nb=id=>{const r=(id/C)|0,c=id%C,m=VMASK[id],o=[];for(const[dr,dc,b]of VDIRS){if(!(m&b))continue;const n=(r+dr)*C+c+dc;if(n>=0&&n<R*C&&VMASK[n])o.push(n);}return o;};
  for(const[r,c]of VENTS.cells){
    const id=r*C+c;if(comp[id]>=0)continue;
    const q=[id];comp[id]=lists.length;
    for(let i=0;i<q.length;i++)for(const n of nb(q[i]))if(comp[n]<0){comp[n]=lists.length;q.push(n);}
    lists.push(q);
  }
  const BAD=new Uint8Array(R*C);   // duct cells too close to a vent entrance: it never goes there
  {let fr=[];for(const e of VENTS.entries){const id=e.wr*C+e.wc;if(!BAD[id]){BAD[id]=1;fr.push(id);}}
   for(let k=0;k<DC_AVOID;k++){const nx=[];for(const id of fr)for(const n of nb(id))if(!BAD[n]){BAD[n]=1;nx.push(n);}fr=nx;}
   for(const e of VENTS.entries)for(let dr=-DC_AVOID;dr<=DC_AVOID;dr++)for(let dc=-DC_AVOID;dc<=DC_AVOID;dc++){const r=e.wr+dr,c=e.wc+dc;if(r>=0&&c>=0&&r<R&&c<C)BAD[r*C+c]=1;}}   // ...and so are the walled-off ducts running right past one (diagonals and parallel ducts)
  if(VENTS.gate){   // the duct that leads to the hidden area, and every duct right beside it, are off limits too: it can never get in there, or reach anyone in it
    for(const id of VENTS.gate.conn.concat([VENTS.gate.attach])){const r0=(id/C)|0,c0=id%C;for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){const r=r0+dr,c=c0+dc;if(r>=0&&c>=0&&r<R&&c<C)BAD[r*C+c]=1;}}
  }
  let mx=0;for(const l of lists)mx=Math.max(mx,l.length);
  let cells=[],bd=1e9;   // the network closest to where you start (among the bigger ones), so you actually meet it
  for(const l of lists){if(l.length<mx*.4)continue;let m=1e9;for(const id of l)m=Math.min(m,Math.abs(((id/C)|0)-START.r)+Math.abs(id%C-START.c));if(m<bd){bd=m;cells=l;}}
  cells=cells.filter(id=>!BAD[id]);
  const pos=id=>({x:(id%C)*CELL,z:((id/C)|0)*CELL});
  function path(from,to){   // shortest way along the ducts (the cells to pass through, not counting the one it starts in)
    if(from===to)return[];
    const prev=new Map([[from,-1]]),q=[from];
    for(let i=0;i<q.length&&!prev.has(to);i++)for(const n of nb(q[i]))if(!prev.has(n)&&!BAD[n]){prev.set(n,q[i]);q.push(n);}
    if(!prev.has(to))return[];
    const p=[];for(let x=to;x!==from;x=prev.get(x))p.push(x);return p.reverse();
  }
  const okLists=lists.map(l=>l.filter(id=>!BAD[id])),all=[];for(const l of okLists)for(const id of l)all.push(id);   // every duct cell of every network it may use
  const netId=id=>id>=0&&id<R*C?comp[id]:-1;                            // which network a cell belongs to (-1: none)
  const net=id=>{const n=netId(id);return n>=0?okLists[n]:cells;};        // all the cells of that cell's network
  function nearest(x,z,n){let b=-1,bd=1e9;const src=(n!=null&&n>=0)?okLists[n]:all;for(const id of src){const q=pos(id),d=Math.hypot(q.x-x,q.z-z);if(d<bd){bd=d;b=id;}}return b;}   // n given: only inside that network
  const cellAt=(x,z)=>Math.round(z/CELL)*C+Math.round(x/CELL);
  return{cells,all,pos,path,nearest,cellAt,netId,net,bad:id=>id>=0&&id<R*C&&BAD[id]===1};
})();
// a straight line that may pass through ducts (the ordinary los() treats every duct as solid wall)
function losD(ax,az,bx,bz){const n=Math.ceil(Math.hypot(bx-ax,bz-az)/.5);for(let i=1;i<n;i++){const t=i/n,x=ax+(bx-ax)*t,z=az+(bz-az)*t;if(solid(x,z)&&!ductOpen(x,z))return false;}return true;}
function ductSpawn(){
  if(!DCN.cells.length)return false;
  const dd=id=>Math.abs(((id/C)|0)-START.r)+Math.abs(id%C-START.c),mid=DCN.cells.filter(id=>dd(id)>=8&&dd(id)<=22),far=DCN.cells.filter(id=>dd(id)>=8),pool=mid.length?mid:far.length?far:DCN.cells;
  const q=DCN.pos(pool[(Math.random()*pool.length)|0]);
  DCR.x=q.x;DCR.z=q.z;DCR.h=DCR.th=Math.random()*6.283;DCR.on=true;DCR.wait=3+Math.random()*3;return true;
}
function dcMove(tx,tz,sp,dt){   // crawl toward a point, never out of the duct
  const dx=tx-DCR.x,dz=tz-DCR.z,d=Math.hypot(dx,dz);if(d<1e-3)return;
  const s=Math.min(sp*dt,d),nx=DCR.x+dx/d*s,nz=DCR.z+dz/d*s;
  const okp=(x,z)=>ductOpen(x,z)&&!DCN.bad(DCN.cellAt(x,z));   // inside the duct, and not in the stretch next to an entrance
  if(okp(nx,nz)){DCR.x=nx;DCR.z=nz;}else if(okp(nx,DCR.z))DCR.x=nx;else if(okp(DCR.x,nz))DCR.z=nz;
  DCR.th=Math.atan2(dx,dz);
}
function dcFollow(sp,dt){
  if(DCR.pi>=DCR.path.length)return false;
  const q=DCN.pos(DCR.path[DCR.pi]);dcMove(q.x,q.z,sp,dt);
  if(Math.hypot(q.x-DCR.x,q.z-DCR.z)<.25)DCR.pi++;
  return DCR.pi<DCR.path.length;
}
// how far this player's footsteps carry right now (m). Walking is quiet, sprinting is loud, crouching is nearly silent, and inside a vent every step rings through the metal
function ductLoud(x,z,m,spr,cr,ch){
  if(!(m>.2)||!onGround(ch,cr))return 0;
  if(inVent(x,z))return 28;
  return (10+14*spr)*(1-.6*cr);
}
function ductNoise(x,z){   // (host) an item was used inside a duct at (x,z): the crawler hears it, however far away it is
  if(!DCR.on||NET.freeRoam||WON)return;
  DCR.nx=x;DCR.nz=z;DCR.nT=DC_ITEM.t;
}
// L = every player still in the game: {id,x,z,r}, r = how far their footsteps carry. Returns the id of someone it has just finished catching (or null). Host only.
function ductAI(dt,L){
  const d=DCR;let done=null;
  if(d.st==='stun'){d.stunT-=dt;if(d.stunT<=0){d.st='prowl';d.wait=1.5;}}   // reeling from the shot: it cannot move or catch anyone
  else if(d.st==='caught'){
    d.ct+=dt;const o=L.find(q=>q.id===d.tid);if(o)d.th=Math.atan2(o.x-d.x,o.z-d.z);
    if(d.ct>1.3){done=d.tid;d.st='prowl';d.wait=4;d.path=[];d.pi=0;d.hearT=99;}
  }else{
    let best=null,bs=0;
    for(const o of L){if(o.r<=0)continue;const q=Math.hypot(o.x-d.x,o.z-d.z);if(q<o.r&&o.r-q>bs){bs=o.r-q;best=o;}}
    if(d.nT>0){d.nT-=dt;const q=Math.hypot(d.nx-d.x,d.nz-d.z);if(DC_ITEM.r-q>bs){bs=DC_ITEM.r-q;best={id:'',x:d.nx,z:d.nz,r:DC_ITEM.r};}}   // an item was used in a duct: for a few seconds that is the loudest thing there is, and it comes at a rush (the noise is inside a vent)
    d.huntT-=dt;d.pingT=(d.pingT==null?10:d.pingT)-dt;
    if(d.pingT<=0&&L.length){   // it does not wait for noise: now and then it locks onto a player (often the nearest) and hunts them whatever they are doing
      d.pingT=DC_HUNT.every+Math.random()*DC_HUNT.rand;d.huntT=DC_HUNT.dur;
      const by=L.slice().sort((a,b)=>Math.hypot(a.x-d.x,a.z-d.z)-Math.hypot(b.x-d.x,b.z-d.z));
      d.huntId=(Math.random()<DC_HUNT.nearest?by[0]:L[(Math.random()*L.length)|0]).id;
    }
    if(!best&&d.huntT>0){const o=L.find(q=>q.id===d.huntId);if(o)best=o;else d.huntT=0;}   // nobody making noise: it goes for the one it picked
    if(best){d.hx=best.x;d.hz=best.z;d.hearT=0;d.hot=inVent(best.x,best.z)||Math.hypot(best.x-d.x,best.z-d.z)<12;d.st='investigate';}
    else d.hearT+=dt;
    d.tpT=(d.tpT==null?8:d.tpT)-dt;   // it hears a player: if they are in another vent network, or far from it, it pops up in THEIR network near the noise, always somewhere no player can see
    if(d.tpT<=0&&best){
      const near=DCN.nearest(best.x,best.z),tn=DCN.netId(near),nq=DCN.pos(near),nd=Math.hypot(nq.x-best.x,nq.z-best.z);   // the duct cell closest to the noise, in any network, and the network it belongs to
      const here=DCN.netId(DCN.cellAt(d.x,d.z));
      if(tn>=0&&(tn!==here||Math.hypot(best.x-d.x,best.z-d.z)>DC_TP.farTrig)){
        const unseen=(x,z)=>{for(const o of L)if(Math.hypot(o.x-x,o.z-z)<DC_TP.min||losD(o.x,o.z,x,z))return false;return true;};
        if(unseen(d.x,d.z)){   // it never vanishes in front of someone (or while it is with someone in a duct)
          const src=DCN.net(near);
          const pick=(lo,hi)=>src.filter(id=>{const q=DCN.pos(id),r=Math.hypot(q.x-best.x,q.z-best.z);return r>=lo&&r<=hi&&unseen(q.x,q.z);});
          let c=pick(DC_TP.near,Math.max(DC_TP.far,nd+6));if(!c.length)c=pick(DC_TP.min,Math.max(DC_TP.wide,nd+12));
          if(c.length){
            const q=DCN.pos(c[(Math.random()*c.length)|0]);
            d.x=q.x;d.z=q.z;d.th=Math.atan2(best.x-q.x,best.z-q.z);d.path=[];d.pi=0;d.goal=-1;d.repath=0;
            d.tpT=DC_TP.cdMin+Math.random()*DC_TP.cdRand;
          }else d.tpT=1.5;   // no hidden spot in that network right now
        }else d.tpT=1;       // someone can see it: try again in a second
      }else d.tpT=.5;        // already close enough, in the right network
    }
    const me0=DCN.cellAt(d.x,d.z);
    for(const o of L){   // catching: only someone in the duct with it
      const q=Math.hypot(o.x-d.x,o.z-d.z);
      const hit=inVent(o.x,o.z)&&q<DC_CATCH;
      if(hit){d.st='caught';d.tid=o.id;d.ct=0;d.path=[];d.pi=0;d.th=Math.atan2(o.x-d.x,o.z-d.z);return null;}
    }
    if(d.st==='investigate'){
      if(d.hearT>9){d.st='prowl';d.wait=2;d.path=[];d.pi=0;}
      else{
        d.repath-=dt;
        const nid=DCN.netId(me0),goal=DCN.nearest(d.hx,d.hz,nid);
        if(d.repath<=0&&(goal!==d.goal||(d.pi>=d.path.length&&me0!==goal))){d.repath=.35;d.goal=goal;d.path=DCN.path(me0,goal);d.pi=0;}
        const sp=best&&d.hot?DC_RUSH:DC_INVEST;
        if(d.pi<d.path.length)dcFollow(sp,dt);
        else{   // it has got as close as the ducts go
          const g=DCN.pos(goal),ph=Math.hypot(d.hx-g.x,d.hz-g.z);
          if(best&&inVent(d.hx,d.hz)&&ph<6)dcMove(d.hx,d.hz,sp,dt);                        // someone is in the duct with it: straight at them
          else d.th=Math.atan2(d.hx-d.x,d.hz-d.z);                                         // otherwise it just listens, facing the noise
        }
      }
    }else{
      if(d.pi<d.path.length){if(!dcFollow(DC_PROWL,dt))d.wait=1.5+Math.random()*3.5;}
      else{
        d.wait-=dt;
        if(d.wait<=0){
          const r0=(me0/C)|0,c0=me0%C;
          let c=DCN.net(me0).filter(id=>{const q=Math.abs(((id/C)|0)-r0)+Math.abs(id%C-c0);return q>=3&&q<=24;});
          if(c.length&&L.length&&Math.random()<.5){const o=L[(Math.random()*L.length)|0],dp=id=>{const q=DCN.pos(id);return Math.hypot(q.x-o.x,q.z-o.z);};c=c.sort((a,b)=>dp(a)-dp(b)).slice(0,4);}   // it often wanders toward a player
          d.path=c.length?DCN.path(me0,c[(Math.random()*c.length)|0]):[];d.pi=0;d.wait=d.path.length?0:2;
        }
      }
    }
  }
  d.h+=wrapA(d.th-d.h)*Math.min(1,dt*(d.st==='caught'?12:6));
  return done;
}
function stunDuct(){   // a bullet hit it
  if(!DCR.on||NET.freeRoam||WON||DCR.st==='caught')return;
  if(DCR.st==='stun'){DCR.stunT=Math.max(DCR.stunT,DC_STUN);return;}
  DCR.st='stun';DCR.stunT=DC_STUN;DCR.path=[];DCR.pi=0;
}
function ductGunHit(sh){   // does this shot (the shooter's eye and aim) hit the crawler? It has to get into the duct, so only an open vent opening lets a bullet through a wall
  if(!DCR.on||NET.freeRoam||WON)return false;
  const cp=Math.cos(sh.pitch),dx=-Math.sin(sh.yaw)*cp,dy=Math.sin(sh.pitch),dz=-Math.cos(sh.yaw)*cp,cy=floorY(DCR.x,DCR.z)+.45;
  const s=(DCR.x-sh.x)*dx+(cy-sh.y)*dy+(DCR.z-sh.z)*dz;
  if(s<=0||s>GUN_RANGE)return false;
  if(Math.hypot(sh.x+dx*s-DCR.x,sh.y+dy*s-cy,sh.z+dz*s-DCR.z)>.95)return false;
  const n=Math.ceil(s/.25);
  for(let i=1;i<n;i++){const t=s*i/n,x=sh.x+dx*t,y=sh.y+dy*t,z=sh.z+dz*t;if(solid(x,z)&&!(ductOpen(x,z)&&y>0&&y<VH+.05))return false;}
  return true;
}
// placing and animating the model, and its footsteps (the host and the guests both run this)
const DCS={sp:0,acc:0,px:0,pz:0,have:false};
let DCM=null,DUCT_OK=false;
function ductShow(dt,x,z,h,st){
  if(!DCM)return;
  if(WON){DCM.show(false);return;}
  let moved=DCS.have?Math.hypot(x-DCS.px,z-DCS.pz):0;
  if(moved>3){moved=0;DCM.reset();}
  DCS.px=x;DCS.pz=z;DCS.have=true;
  DCS.sp+=(moved/Math.max(dt,.001)-DCS.sp)*Math.min(1,dt*6);
  const step=()=>SFX.dcStep(x,z,DCS.sp);
  if(Math.hypot(x-P.x,z-P.z)<DC_SHOW){
    DCM.show(true);
    const ev=DCM.update(x,z,h,dt,moved,{idle:DCS.sp<.12&&st!=='caught',rush:DCS.sp>2.1||st==='caught',lunge:st==='caught',stun:st==='stun'});
    for(let i=0;i<ev.length;i++)step();   // every hand that lands makes a step
    DCS.acc=0;
  }else{   // too far away to bother animating: it still makes its steps (about one per .8 m)
    DCM.show(false);DCS.acc+=moved;
    while(DCS.acc>=.82){DCS.acc-=.82;step();}
  }
}
try{
  if(!NET.freeRoam&&VENTS.cells.length&&DCN.cells.length){DCM=makeDCM();DUCT_OK=true;if(NET.isHost&&!ductSpawn())DUCT_OK=false;}
}catch(e){console.error('duct crawler',e);DUCT_OK=false;}

// ---------- sound: chase sting + footsteps (positional: louder when close, panned, muffled through walls) ----------
const SFX=(function(){
  const AC=window.AudioContext||window.webkitAudioContext;
  let ac=null,master=null,buf={},steps=null,sting=null,voice=null,prev='patrol',chaseT=0,pend=false,lastN=null,lastClip=-1;
  // the player's own footsteps: five separate steps cut from one sample [start, length] in seconds, one played per stride
  const PF=[[.14,.36],[.76,.34],[1.38,.36],[2.64,.36],[3.30,.25]];
  // inside a vent the steps are different: twenty crawl steps cut from vent_footsteps.mp3 [start, length] in seconds
  const VF=[[0.15,0.816],[1.116,1.108],[2.374,0.647],[3.171,1.39],[4.711,1.368],[6.229,1.577],[7.955,1.23],[9.335,1.23],[10.716,1.575],[12.44,1.006],[13.597,1.234],[14.98,1.032],[16.162,0.911],[17.223,1.463],[18.836,1.233],[20.219,1.553],[21.921,1.07],[23.142,1.406],[24.698,1.209],[26.057,1.239]];
  let lastVClip=-1;
  function raw(u){const b=atob(u.split(',')[1]),a=new Uint8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a.buffer;}
  function mono(b){ // footsteps are panned by hand, so fold them down to one channel
    if(b.numberOfChannels<2)return b;
    const o=ac.createBuffer(1,b.length,b.sampleRate),d=o.getChannelData(0);
    for(let c=0;c<b.numberOfChannels;c++){const s=b.getChannelData(c);for(let i=0;i<b.length;i++)d[i]+=s[i]/b.numberOfChannels;}
    return o;
  }
  try{
    if(AC){
      ac=new AC();master=ac.createGain();master.gain.value=.9;master.connect(ac.destination);
      for(const k in SFX_DATA)ac.decodeAudioData(raw(SFX_DATA[k]),b=>{buf[k]=(k==='steps'||k==='splash'||k==='fbopen'||k==='fbclose'||k==='dcfoot')?mono(b):b;},()=>{});
    }
  }catch(_){ac=null;}
  // browsers keep audio locked until the player does something
  const unlock=()=>{if(ac&&ac.state==='suspended')ac.resume();};
  ['keydown','mousedown','click','touchstart'].forEach(ev=>window.addEventListener(ev,unlock,{passive:true}));
  document.addEventListener('visibilitychange',()=>{if(!ac)return;if(document.hidden)ac.suspend();else ac.resume();});

  function fade(n,tc){ // fade a playing chain out, then stop it
    const t=ac.currentTime;n.g.gain.cancelScheduledValues(t);n.g.gain.setTargetAtTime(0,t,tc);
    try{n.src.stop(t+tc*6+.05);}catch(_){}
  }
  function startSteps(){
    const src=ac.createBufferSource();src.buffer=buf.steps;src.loop=true;
    const lp=ac.createBiquadFilter();lp.type='lowpass';lp.frequency.value=18000;
    const g=ac.createGain();g.gain.value=0;
    let pan=null;
    if(ac.createStereoPanner){pan=ac.createStereoPanner();src.connect(lp);lp.connect(pan);pan.connect(g);}
    else{src.connect(lp);lp.connect(g);}
    g.connect(master);src.start();
    steps={src,lp,pan,g};
  }
  function startSting(){
    const src=ac.createBufferSource();src.buffer=buf.start;
    const g=ac.createGain();g.gain.value=.85;src.connect(g);g.connect(master);src.start();
    src.onended=()=>{if(sting&&sting.src===src)sting=null;};
    sting={src,g};
  }
  function playerStep(){
    const vent=!!buf.vfoot&&inVent(P.x,P.z);   // crawling through a duct: use the vent footsteps instead of the room ones
    const set=vent?VF:PF,sample=vent?buf.vfoot:buf.pfoot;
    if(!sample)return;
    const prevClip=vent?lastVClip:lastClip;
    let i;do{i=Math.floor(Math.random()*set.length);}while(i===prevClip);
    if(vent)lastVClip=i;else lastClip=i;
    const [o,dur]=set[i],t=ac.currentTime,
      v=vent?.85*(.9+Math.random()*.2):(.45+.5*P.spr)*(1-.65*P.cr)*(.85+Math.random()*.3)*(WATER.depth(P.x,P.z)>.3?.45:1),
      hold=vent?dur-.08:dur*.65;   // a duct step keeps its echo ringing; the room steps are cut short
    const src=ac.createBufferSource();src.buffer=sample;
    src.playbackRate.value=vent?.97+Math.random()*.06:.95+Math.random()*.1+P.spr*.06;
    const g=ac.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(v,t+.004);
    g.gain.setValueAtTime(v,t+hold);g.gain.linearRampToValueAtTime(0,t+dur);
    src.connect(g);g.connect(master);src.start(t,o,dur);
  }
  const ping=()=>playOne('pingsfx',.9);   // the creature's ping (it has a fix on a player and is hunting) and the exit door unlocking: weird_thing_idk.mp3
  function playOne(k,vol){ // one-shot UI sound (fuse switch click, power-on)
    if(!ac||ac.state!=='running'||!buf[k])return;
    const src=ac.createBufferSource();src.buffer=buf[k];
    const g=ac.createGain();g.gain.value=vol;src.connect(g);g.connect(master);src.start();
  }
  function scrap(){ // picking up a scrap: a soft, low metallic clink (pitch varies a little each time)
    if(!ac||ac.state!=='running')return;
    const t=ac.currentTime,f0=520*(.9+Math.random()*.2);
    [[1,.07,.22],[2.76,.035,.12],[5.4,.015,.07]].forEach(([m,v,len])=>{   // inharmonic partials, like a small bell
      const o=ac.createOscillator(),g=ac.createGain();o.type='sine';o.frequency.value=f0*m;
      g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(v,t+.004);g.gain.exponentialRampToValueAtTime(.0005,t+len);
      o.connect(g);g.connect(master);o.start(t);o.stop(t+len+.02);
    });
  }
  function clang(x,z){ // a vent cover being pulled or kicked off: vent_cover_remove.mp3 (with a position: someone else's, placed in the map)
    if(x==null)playOne('ventrip',.9);else playPlaced('ventrip',x,z,.9,50,0);
  }
  const click=()=>playOne('click',1),powerOn=()=>playOne('poweron',.9);
  // a fuse box door swinging open / shut: open_fusebox.mp3 / close_fusebox.mp3. With no position it is flat (you are the one at the box); with one it is placed in the map like footsteps (panned, quieter with distance, dull behind walls, gone beyond 30 m)
  const fuseDoor=(open,x,z)=>{const k=open?'fbopen':'fbclose';return x==null?playOne(k,.85):playPlaced(k,x,z,.85,30,0);};
  let nbuf=null;
  function splash(vol,pan){ // water splash: your water_splash.mp3 (falls back to a generated splash until it has loaded)
    if(!ac||ac.state!=='running')return;
    const t=ac.currentTime;
    let dest=master;
    if(ac.createStereoPanner){const p=ac.createStereoPanner();p.pan.value=Math.max(-1,Math.min(1,pan||0));p.connect(master);dest=p;}
    if(buf.splash){
      const src=ac.createBufferSource();src.buffer=buf.splash;
      src.playbackRate.value=.92+Math.random()*.18;                       // a little pitch variation so steps do not sound identical
      const dur=Math.min(buf.splash.duration,.95),v=Math.min(1.2,vol*2.2); // the recording is quiet, so it is boosted; each play is faded out so quick steps do not pile up
      const g=ac.createGain();g.gain.setValueAtTime(v,t);g.gain.setValueAtTime(v,t+dur*.55);g.gain.linearRampToValueAtTime(0,t+dur);
      src.connect(g);g.connect(dest);src.start(t,0,dur);
      return;
    }
    if(!nbuf){nbuf=ac.createBuffer(1,(ac.sampleRate*.6)|0,ac.sampleRate);const d=nbuf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;}
    const src=ac.createBufferSource();src.buffer=nbuf;
    const bp=ac.createBiquadFilter();bp.type='bandpass';bp.Q.value=.8;
    bp.frequency.setValueAtTime(2600+Math.random()*900,t);bp.frequency.exponentialRampToValueAtTime(600,t+.28);
    const g=ac.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(vol*.55,t+.006);g.gain.exponentialRampToValueAtTime(.001,t+.32);
    src.connect(bp);bp.connect(g);g.connect(dest);
    src.start(t,Math.random()*.2,.4);src.stop(t+.4);
  }
  // ---- sounds out in the map: louder when close, panned toward where they are, and dull (low-passed and a bit quieter) when a wall is in the way ----
  function calc(x,z,range,minV){   // range = metres until it reaches its quietest (minV, 0..1)
    const dx=x-P.x,dz=z-P.z,d=Math.hypot(dx,dz),open=los(x,z,P.x,P.z);
    return{f:Math.max(minV,1-d/range)*(open?1:.7),pan:d>.01?Math.max(-1,Math.min(1,(dx*Math.cos(P.yaw)-dz*Math.sin(P.yaw))/d))*.85:0,open};
  }
  function route(c){   // an input node that plays through the speakers panned and muffled the way calc() says
    const lp=ac.createBiquadFilter();lp.type='lowpass';lp.frequency.value=c.open?18000:700;
    if(ac.createStereoPanner){const pn=ac.createStereoPanner();pn.pan.value=c.pan;lp.connect(pn);pn.connect(master);}else lp.connect(master);
    return lp;
  }
  function playBufTo(k,vol,dst,off){const src=ac.createBufferSource();src.buffer=buf[k];const g=ac.createGain();g.gain.value=vol;src.connect(g);g.connect(dst);src.start(0,off||0);}
  function playPlaced(k,x,z,vol,range,minV,off){   // a one-shot recording that happens at (x,z)
    if(!ac||ac.state!=='running'||!buf[k])return false;
    const c=calc(x,z,range,minV);playBufTo(k,vol*c.f,route(c),off);return true;
  }
  // every item sound takes an optional position: with none it is flat (your own hands), with one it is placed in the map for whoever is listening
  const flashBoom=(x,z)=>x==null?playOne('flashboom',.85):playPlaced('flashboom',x,z,.85,80,.2);   // a flashbang going off
  function gunshotAt(x,z){   // another player's shot
    if(!ac||ac.state!=='running')return;
    if(playPlaced('gunshot',x,z,.8,80,.3,.06))return;
    const c=calc(x,z,80,.3);gunshot(c.f,c.pan);   // (not decoded yet: the generated fallback)
  }
  // the duct crawler's footstep: placed in the map like the others, but a duct is a hollow tube, so it only goes dull when real wall (not duct) is in the way; loud, and carries about 46 m
  function dcStep(x,z,sp){
    if(!ac||ac.state!=='running'||!buf.dcfoot)return;
    const dx=x-P.x,dz=z-P.z,d=Math.hypot(dx,dz),range=46;
    if(d>=range)return;
    const open=losD(x,z,P.x,P.z),pan=d>.01?Math.max(-1,Math.min(1,(dx*Math.cos(P.yaw)-dz*Math.sin(P.yaw))/d))*.85:0;
    const f=Math.max(.12,Math.pow(1-d/range,.7))*(open?1:.8),t=ac.currentTime,dur=Math.min(buf.dcfoot.duration,sp>2?.55:1.1),v=2.2*f;   // (was .95 and 34 m)
    const src=ac.createBufferSource();src.buffer=buf.dcfoot;src.playbackRate.value=.94+Math.random()*.12+Math.min(.12,sp*.03);
    const g=ac.createGain();g.gain.setValueAtTime(v,t);g.gain.setValueAtTime(v,t+dur*.6);g.gain.linearRampToValueAtTime(0,t+dur);
    const cp=ac.createDynamicsCompressor();cp.threshold.value=-12;cp.knee.value=8;cp.ratio.value=10;cp.attack.value=.002;cp.release.value=.12;   // so the extra volume never clips
    src.connect(g);g.connect(cp);cp.connect(route({pan,open}));src.start(t,0,dur);
  }
  // another player's footsteps: one per stride they cover, from where they are (quiet, panned and dull behind walls; gone beyond about 24 m)
  function remoteStep(r){
    if(!ac||ac.state!=='running')return;
    if(!onGround(r.char,r.cr)){r.sx=undefined;return;}                  // a flyer in the air makes no steps
    if(r.sx===undefined){r.sx=r.x;r.sz=r.z;r.sa=0;return;}
    const mv=Math.hypot(r.x-r.sx,r.z-r.sz);r.sx=r.x;r.sz=r.z;
    if(mv>2.5){r.sa=0;return;}                                          // jumped (lag spike): no step
    r.sa+=mv;
    const vent=!!buf.vfoot&&inVent(r.x,r.z),sample=vent?buf.vfoot:buf.pfoot;
    const sp=moveSpeed(r.char,r.spr,r.cr,r.char.flies&&vent?1:0)*(r.char.flies?1:wade(r.x,r.z)),stride=Math.max(.5,sp/((9+4*r.spr-3*r.cr)/Math.PI));   // the same stride your own steps have
    if(!sample||r.sa<stride)return;
    r.sa=0;
    const c=calc(r.x,r.z,24,0);if(c.f<=.02)return;
    const set=vent?VF:PF;let i;do{i=Math.floor(Math.random()*set.length);}while(i===r.sc&&set.length>1);r.sc=i;
    const [o,dur]=set[i],t=ac.currentTime,
      v=(vent?.85*(.9+Math.random()*.2):(.45+.5*r.spr)*(1-.65*r.cr)*(.85+Math.random()*.3)*(WATER.depth(r.x,r.z)>.3?.45:1))*c.f,
      hold=vent?dur-.08:dur*.65;
    const src=ac.createBufferSource();src.buffer=sample;
    src.playbackRate.value=vent?.97+Math.random()*.06:.95+Math.random()*.1+r.spr*.06;
    const g=ac.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(v,t+.004);
    g.gain.setValueAtTime(v,t+hold);g.gain.linearRampToValueAtTime(0,t+dur);
    src.connect(g);g.connect(route(c));src.start(t,o,dur);
  }
  // ---- a flyer's wings: a faint buzz made on the spot (no recording), for as long as it is in the air ----
  const BUZZ_VOL=.013,BUZZ_SPRINT=1.6,BUZZ_PITCH=.72,BUZZ_RANGE=16;   // loudness while hovering or flying, how much louder sprinting is (1 = no change), pitch while hovering or flying (lower = deeper; sprinting rises to 1), metres at which another flyer fades out
  function makeBuzz(){
    const t=ac.currentTime,all=[];
    const osc=(type,f)=>{const o=ac.createOscillator();o.type=type;o.frequency.value=f;all.push(o);return o;};
    const amp=v=>{const g=ac.createGain();g.gain.value=v;return g;};
    const a=osc('sawtooth',196),b=osc('sawtooth',203);            // two wings, slightly out of tune with each other
    const bp=ac.createBiquadFilter();bp.type='bandpass';bp.frequency.value=620*BUZZ_PITCH;bp.Q.value=.8;   // thin and nasal
    const flutter=amp(.8),out=amp(0),lp=ac.createBiquadFilter();lp.type='lowpass';lp.frequency.value=18000;
    a.connect(bp);b.connect(bp);bp.connect(flutter);flutter.connect(out);out.connect(lp);
    let pan=null;
    if(ac.createStereoPanner){pan=ac.createStereoPanner();lp.connect(pan);pan.connect(master);}else lp.connect(master);
    const lfo=(f,depth,targets)=>{const o=osc('sine',f),g=amp(depth);o.connect(g);targets.forEach(x=>g.connect(x));};
    lfo(.7,11,[a.frequency,b.frequency]);                         // the pitch drifts up and down...
    lfo(5.3,5,[a.frequency,b.frequency]);                         // ...and wavers
    lfo(23,.2,[flutter.gain]);                                    // a fast flutter in the loudness
    a.detune.value=b.detune.value=1200*Math.log2(BUZZ_PITCH);     // starts at the deep hovering pitch
    all.forEach(o=>o.start(t));
    let lv=0,lpan=0,lcut=18000,lk=BUZZ_PITCH;
    return{
      set(v,p,cut,spr){   // loudness, left/right, muffling, and how hard it is sprinting (only touched when they change)
        const now=ac.currentTime,k=BUZZ_PITCH+(1-BUZZ_PITCH)*Math.max(0,Math.min(1,spr||0));
        if(Math.abs(k-lk)>.003){lk=k;[a,b].forEach(o=>o.detune.setTargetAtTime(1200*Math.log2(k),now,.05));bp.frequency.setTargetAtTime(620*k,now,.05);}
        if(Math.abs(v-lv)>.0002||(v===0&&lv!==0)){lv=v;out.gain.setTargetAtTime(v,now,.05);}
        if(pan&&Math.abs(p-lpan)>.01){lpan=p;pan.pan.setTargetAtTime(p,now,.05);}
        if(cut!==lcut){lcut=cut;lp.frequency.setTargetAtTime(cut,now,.08);}
      },
      end(){out.gain.setTargetAtTime(0,ac.currentTime,.03);all.forEach(o=>o.stop(ac.currentTime+.25));}
    };
  }
  // how loud a flyer's wings are: full in the air, fading out as it comes down to crouch, gone once it has landed
  const buzzLevel=(spr,cr)=>BUZZ_VOL*Math.max(0,1-cr/FLY_LANDED)*(1+(BUZZ_SPRINT-1)*spr);
  let myBuzz=null;
  function ownBuzz(){
    if(!ME.flies||ac.state!=='running')return;
    const v=CAUGHT||WON||OVER?0:buzzLevel(P.spr,P.cr);
    if(!myBuzz&&v>0)myBuzz=makeBuzz();
    if(myBuzz)myBuzz.set(v,0,18000,P.spr);
  }
  // another flyer's wings, from where they are (quieter with distance, panned, dull behind walls). gone = they have left the game
  function remoteBuzz(r,alive,gone){
    if(gone){if(r.bz){r.bz.end();r.bz=null;}return;}
    if(!r.char.flies||!ac||ac.state!=='running')return;
    let v=0,c=null;
    if(alive&&!WON&&!OVER&&Number.isFinite(r.x+r.z+r.spr+r.cr)){c=calc(r.x,r.z,BUZZ_RANGE,0);v=buzzLevel(r.spr,r.cr)*c.f;}
    if(!r.bz&&v>0)r.bz=makeBuzz();
    if(r.bz)r.bz.set(v,c?c.pan:0,c&&!c.open?700:18000,c?r.spr:0);
  }
  function playAt(k,vol,pan,off){ // like playOne, but panned (other players' sounds) and starting part-way into the recording
    if(!ac||ac.state!=='running'||!buf[k])return false;
    const src=ac.createBufferSource();src.buffer=buf[k];
    const g=ac.createGain();g.gain.value=vol;src.connect(g);
    if(pan&&ac.createStereoPanner){const pn=ac.createStereoPanner();pn.pan.value=Math.max(-1,Math.min(1,pan));g.connect(pn);pn.connect(master);}else g.connect(master);
    src.start(0,off||0);return true;
  }
  const guncock=(x,z)=>x==null?playOne('guncock',1):playPlaced('guncock',x,z,1,40,0);   // the gun being cocked as it comes up from the bottom of your screen (gun_cock.mp3)
  function gunshot(vol,pan){ // a pistol shot: gunshot.mp3 (vol 0..1, pan -1..1 for other players' shots). The first .06 s of the file is quiet lead-in, skipped so the bang lands exactly on the muzzle flash.
    if(!ac||ac.state!=='running')return;
    if(playAt('gunshot',.8*(vol==null?1:vol),pan,.06))return;
    const t=ac.currentTime,v=Math.max(0,Math.min(1,vol==null?1:vol));   // (fallback while the recording is still decoding: the old generated shot)
    let dest=master;
    if(ac.createStereoPanner){const pn=ac.createStereoPanner();pn.pan.value=Math.max(-1,Math.min(1,pan||0));pn.connect(master);dest=pn;}
    const noise=(len)=>{const n=Math.floor(ac.sampleRate*len),b=ac.createBuffer(1,n,ac.sampleRate),d=b.getChannelData(0);for(let i=0;i<n;i++)d[i]=Math.random()*2-1;const s=ac.createBufferSource();s.buffer=b;return s;};
    const crack=noise(.2),hp=ac.createBiquadFilter(),cg=ac.createGain();   // the sharp crack
    hp.type='highpass';hp.frequency.value=900;
    cg.gain.setValueAtTime(1.1*v,t);cg.gain.exponentialRampToValueAtTime(.001,t+.16);
    crack.connect(hp);hp.connect(cg);cg.connect(dest);crack.start(t);crack.stop(t+.2);
    const th=ac.createOscillator(),tg=ac.createGain();                     // the low thump
    th.type='sine';th.frequency.setValueAtTime(170,t);th.frequency.exponentialRampToValueAtTime(42,t+.18);
    tg.gain.setValueAtTime(1.0*v,t);tg.gain.exponentialRampToValueAtTime(.001,t+.22);
    th.connect(tg);tg.connect(dest);th.start(t);th.stop(t+.25);
    const tail=noise(.7),lp=ac.createBiquadFilter(),lg=ac.createGain();    // the room answering back
    lp.type='lowpass';lp.frequency.setValueAtTime(1800,t);lp.frequency.exponentialRampToValueAtTime(300,t+.6);
    lg.gain.setValueAtTime(.38*v,t+.01);lg.gain.exponentialRampToValueAtTime(.001,t+.65);
    tail.connect(lp);lp.connect(lg);lg.connect(dest);tail.start(t);tail.stop(t+.7);
  }
  const throwSnd=(x,z)=>x==null?playOne('throw',.9):playPlaced('throw',x,z,.9,40,0);                 // the smoke bomb leaving your hand
  const thud=(v,x,z)=>x==null?playOne('thud',v):playPlaced('thud',x,z,v,50,0);                        // the smoke bomb hitting the ground (v = how hard, 0..1)
  function hiss(hx,hz){ // smoke bomb going off at (hx,hz): the explosion sound plus a short burst of filtered noise that fades out
    if(!ac||ac.state!=='running')return;
    if(hx==null){hx=P.x;hz=P.z;}
    const hc=calc(hx,hz,70,.2),hd=route(hc);   // placed in the map like every other item sound
    playBufTo('boom',.9*hc.f,hd);
    const t=ac.currentTime,len=1.6,n=Math.floor(ac.sampleRate*len),b=ac.createBuffer(1,n,ac.sampleRate),d=b.getChannelData(0);
    for(let i=0;i<n;i++)d[i]=Math.random()*2-1;
    const src=ac.createBufferSource();src.buffer=b;
    const f=ac.createBiquadFilter();f.type='bandpass';f.frequency.setValueAtTime(3200,t);f.frequency.exponentialRampToValueAtTime(1400,t+len);f.Q.value=.7;
    const g=ac.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.45*hc.f,t+.04);g.gain.exponentialRampToValueAtTime(.001,t+len);
    src.connect(f);f.connect(g);g.connect(hd);src.start(t);src.stop(t+len);
  }
  function monsterVoice(k){ // one of the creature's voice lines: louder when close, panned toward it, muffled through walls; a new line cuts off the old one
    if(!ac||ac.state!=='running'||!buf[k])return;
    if(voice){fade(voice,.03);voice=null;}
    const dx=K.x-P.x,dz=K.z-P.z,d=Math.hypot(dx,dz),t=ac.currentTime;
    const src=ac.createBufferSource();src.buffer=buf[k];
    const lp=ac.createBiquadFilter();lp.type='lowpass';lp.frequency.value=(d<24&&los(K.x,K.z,P.x,P.z))?18000:700;
    const g=ac.createGain();g.gain.value=1.1*(.45+.55*Math.max(0,1-d/45));
    src.connect(lp);
    if(ac.createStereoPanner){
      const pn=ac.createStereoPanner(),rx=Math.cos(P.yaw),rz=-Math.sin(P.yaw);
      pn.pan.value=d>.01?Math.max(-1,Math.min(1,(dx*rx+dz*rz)/d))*.85:0;
      lp.connect(pn);pn.connect(g);
    }else lp.connect(g);
    g.connect(master);src.start(t);
    src.onended=()=>{if(voice&&voice.src===src)voice=null;};
    voice={src,g};
  }
  function stop(stingTc){
    if(steps){fade(steps,.12);steps=null;}
    if(sting){fade(sting,stingTc);sting=null;}
    pend=false;
  }
  return{
    ping,click,powerOn,fuseDoor,clang,splash,scrap,hiss,throwSnd,thud,flashBoom,gunshot,guncock,gunshotAt,dcStep,remoteStep,remoteBuzz,
    kit(){return ac?{ac,master,calc}:null;},   // for the voice chat: the audio context, the output, and the same placing rule footsteps use
    update(dt){
      if(!ac)return;
      ownBuzz();
      if((buf.pfoot||buf.vfoot)&&ac.state==='running'){ // one step per half head-bob cycle, so it follows walking and sprinting
        const n=Math.floor(P.bob/Math.PI);
        if(lastN===null)lastN=n;
        else if(n!==lastN){lastN=n;if(onGround(ME,P.cr)&&P.m>.2&&K.st!=='caught')playerStep();}
      }
      const st=K.st;
      if(st!==prev){
        if(st==='chase'){chaseT=0;pend=true;}
        else if(prev==='chase')stop(st==='caught'?.9:.6); // caught: the sting rings out; otherwise it fades
        if(st==='stare')monsterVoice(K.sl?'visee':'vhello');   // it spotted you: hello / I see you, then the scream
        else if(st==='stun')monsterVoice('vhurt');             // shot
        else if(st==='blind')monsterVoice('veyes');            // flashbanged
        prev=st;
      }
      if(st!=='chase')return;
      chaseT+=dt;
      if(ac.state!=='running')return;
      if(!steps&&buf.steps)startSteps();
      if(pend&&buf.start){if(chaseT<2)startSting();pend=false;}
      if(!steps)return;
      const dx=K.x-P.x,dz=K.z-P.z,d=Math.hypot(dx,dz),t=ac.currentTime;
      const sees=d<24&&los(K.x,K.z,P.x,P.z);
      const near=Math.max(0,1-d/30);
      steps.g.gain.setTargetAtTime(.1+.9*Math.pow(near,1.4),t,.1);
      steps.lp.frequency.setTargetAtTime(sees?18000:650,t,.15);
      if(steps.pan){
        const rx=Math.cos(P.yaw),rz=-Math.sin(P.yaw);
        steps.pan.pan.setTargetAtTime(d>.01?Math.max(-1,Math.min(1,(dx*rx+dz*rz)/d))*.85:0,t,.08);
      }
    }
  };
})();

// ---------- voice chat: everyone else hears your voice rebuilt by the formant synth (VCORE, above, has the synth and the mic analysis) ----------
// Your real voice never leaves your computer. The mic analyser measures pitch, loudness, the three vowel resonances and the hiss of s / f / sh; VCORE.encode() applies your voice
// settings and the few numbers go out about 20 times a second while you talk (/voice/<your id> in the lobby). Every other screen turns them back into sound with the formant synth and
// places it in the map the way footsteps are placed: louder when close, panned toward where they are, dull behind walls, with an echo that grows with distance and rings in the vents.
// Players who are dead or have escaped are not heard any more, and once you are out yourself nothing is sent. M mutes your mic.
const VOICE=(function(){
  const RANGE=45,GONE_MS=900,PLACE_S=.05;                    // metres until a voice is silent, how long a silent line means "stopped talking", how often voices are re-placed (s)
  const ECHO_T=.07,ECHO_FB=.12,ECHO_NEAR=.03,ECHO_FAR=.16,ECHO_VENT=.08;   // echo: delay (s), repeats, wet level up close / at the far end of the range, extra wet level in a duct
  const $=id=>document.getElementById(id);
  let kit=null,remotes=null,mine=null,vref=null,names={},ids=[],bus=null,broken=false,isOut=()=>false,meId='',S=null,snd=null;
  const voices={},pos={};
  let st='off',muted=false,badMsg='',stream=null,timer=0,acc=0,lastWho='',lastLv=-1,meOut=false,sendDead=false,an=null,detach=null,cur=null;

  // ---- sending ----
  const sendNow=s=>{if(sendDead||!mine)return;mine.set(s).catch(onSendErr);};
  function onSendErr(e){
    if(sendDead)return;sendDead=true;console.error('voice chat send:',e);
    badMsg='voice blocked by the database rules';st='bad';paint();
  }
  function pump(){   // every 20 ms: listen to the mic; snd sends what the synth needs every 50 ms
    if(fx&&!broken&&kit){try{fx.tick(muted||isOut(meId));const lv0=muted?0:Math.round(Math.min(1,fx.level*10)*5)*20;if(lv0!==lastLv){lastLv=lv0;const l0=$('vlev');if(l0)l0.style.setProperty('--lv',lv0+'%');}}catch(e){fail(e);}return;}
    if(broken||muted||!an||!kit||kit.ac.state!=='running')return;
    try{
      cur=an.analyse();
      const lv=cur.a?Math.round(cur.lv*5)*20:0;if(lv!==lastLv){lastLv=lv;const l=$('vlev');if(l)l.style.setProperty('--lv',lv+'%');}
      snd.step(cur,isOut(meId));   // caught or escaped: nothing is sent
    }catch(e){fail(e);}
  }


  // ---- REAL VOICE over WebRTC: the effects chain's output goes straight to each teammate; the database only carries the short "hello" messages that set the link up ----
  const ICE=[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'},{urls:'stun:stun.cloudflare.com:3478'}];
  // if some players cannot hear each other, add a TURN server here: {urls:'turn:...',username:'...',credential:'...'}. STUN alone cannot get through every router.
  let fx=null,useReal=false,rtcOn=false,rtcNote='',localTrack=null,lanVoice=false;
  const peers={};
  const sigRef=(a,b)=>vref.child(a).child('rtc').child(b);
  function sigSend(id,o){
    if(!vref)return;
    try{sigRef(meId,id).set(JSON.stringify(o)).catch(()=>{rtcNote='voice link blocked by the database rules';paint();});}
    catch(e){console.error('voice link:',e);}
  }
  function gathered(pc,ms){   // wait until the connection has found its addresses (or give up waiting after ms)
    return new Promise(res=>{
      if(pc.iceGatheringState==='complete')return res();
      const to=setTimeout(done,ms);
      function chk(){if(pc.iceGatheringState==='complete')done();}
      function done(){clearTimeout(to);pc.removeEventListener('icegatheringstatechange',chk);res();}
      pc.addEventListener('icegatheringstatechange',chk);
    });
  }
  function linkTail(){
    if(!useReal)return '';
    let n=0;for(const id of ids){const P=peers[id];if(P&&P.pc&&P.pc.connectionState==='connected')n++;}
    return ' - '+n+'/'+ids.length+' linked'+(rtcNote?' ('+rtcNote+')':'');
  }
  function mkPc(id,n,answering){
    const P=peers[id]||(peers[id]={});
    if(P.pc){try{P.pc.close();}catch(_){}}
    const pc=new RTCPeerConnection({iceServers:lanVoice?[]:ICE});
    P.pc=pc;P.n=n;P.t0=Date.now();P.everUp=false;P.answered=false;P.tr=null;
    if(!answering){
      P.tr=pc.addTransceiver('audio',{direction:'sendrecv'});
      if(localTrack)P.tr.sender.replaceTrack(localTrack).catch(()=>{});
    }
    pc.ontrack=ev=>attach(id,ev.streams&&ev.streams[0]?ev.streams[0]:new MediaStream([ev.track]));
    pc.onconnectionstatechange=()=>{if(pc.connectionState==='connected')P.everUp=true;paint();};
    return pc;
  }
  async function offer(id){   // the player with the lower id makes the offer
    try{
      const P=peers[id]||(peers[id]={});P.tries=(P.tries||0)+1;
      const n=Date.now(),pc=mkPc(id,n,false);
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc,2500);
      sigSend(id,{k:'offer',n,sdp:pc.localDescription.sdp});
    }catch(e){console.error('voice offer:',e);}
  }
  async function onSignal(id,v){
    if(!useReal||!v||typeof v!=='string')return;
    let m;try{m=JSON.parse(v);}catch(_){return;}
    const P=peers[id]||(peers[id]={});
    if(m.k==='offer'&&meId>id){   // I answer
      if(P.pc&&P.n>=m.n)return;
      const pc=mkPc(id,m.n,true);
      await pc.setRemoteDescription({type:'offer',sdp:m.sdp});
      const tr=pc.getTransceivers()[0];
      if(tr){tr.direction='sendrecv';P.tr=tr;if(localTrack)tr.sender.replaceTrack(localTrack).catch(()=>{});}
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc,2500);
      sigSend(id,{k:'answer',n:m.n,sdp:pc.localDescription.sdp});
    }else if(m.k==='answer'&&meId<id){
      if(P.pc&&P.n===m.n&&!P.answered&&P.pc.signalingState==='have-local-offer'){P.answered=true;await P.pc.setRemoteDescription({type:'answer',sdp:m.sdp});}
    }
  }
  function startRtc(){
    if(rtcOn||!useReal)return;rtcOn=true;
    for(const id of ids){
      if(!(meId<id))continue;
      offer(id);
      const P=peers[id]||(peers[id]={});
      P.timer=setInterval(()=>{   // never came up (or failed): try again, a few times
        const q=peers[id];if(!q||!q.pc||q.pc.connectionState==='connected')return;
        const bad=q.pc.connectionState==='failed'||(!q.everUp&&Date.now()-q.t0>8000);
        if(!bad)return;
        if(q.tries>=5){clearInterval(q.timer);rtcNote='could not link everyone';paint();return;}
        offer(id);
      },3000);
    }
  }
  function setLocal(){for(const id of ids){const P=peers[id];if(P&&P.tr&&localTrack)P.tr.sender.replaceTrack(localTrack).catch(()=>{});}}
  function attach(id,ms){   // a teammate's voice arrives: it goes through the same placing as footsteps (distance, pan, walls, echo)
    const vo=voices[id]||(voices[id]=makeVoice()),ac=kit.ac;
    try{if(vo.rsrc)vo.rsrc.disconnect();}catch(_){}
    const el=new Audio();el.muted=true;el.srcObject=ms;const pl=el.play();if(pl&&pl.catch)pl.catch(()=>{});   // (chrome only feeds web audio from a remote stream once it is also attached to a media element)
    vo.rel=el;
    const src=ac.createMediaStreamSource(ms),g=ac.createGain(),an2=ac.createAnalyser();
    g.gain.value=1;an2.fftSize=512;src.connect(g);g.connect(vo.lp);src.connect(an2);
    vo.rsrc=src;vo.rms=an2;vo.rbuf=new Float32Array(512);vo.rtalk=false;
  }

  // ---- receiving: one formant synth per other player, placed in the map ----
  function makeVoice(){
    const ac=kit.ac,vo=VCORE.synth(ac);
    const lp=ac.createBiquadFilter();lp.type='lowpass';lp.frequency.value=18000;vo.out.connect(lp);   // where it is: muffle (low-pass), echo, pan, distance
    const dry=ac.createGain();lp.connect(dry);
    const dl=ac.createDelay(1);dl.delayTime.value=ECHO_T;                                         // echo: each repeat is a little quieter and duller than the last
    const ed=ac.createBiquadFilter();ed.type='lowpass';ed.frequency.value=2200;
    const fb=ac.createGain();fb.gain.value=ECHO_FB;
    const wet=ac.createGain();wet.gain.value=0;
    lp.connect(dl);dl.connect(ed);ed.connect(fb);fb.connect(dl);ed.connect(wet);
    const pan=ac.createStereoPanner?ac.createStereoPanner():null;
    const vol=ac.createGain();vol.gain.value=0;                                                   // silent until it has been placed
    if(pan){dry.connect(pan);wet.connect(pan);pan.connect(vol);}else{dry.connect(vol);wet.connect(vol);}
    vol.connect(bus);
    return Object.assign(vo,{lp,wet,pan,vol});
  }
  function onFrame(id,v){
    if(broken||!kit||kit.ac.state!=='running')return;
    try{
      let vo=voices[id];
      if(isOut(id)){if(vo&&vo.talk)VCORE.stop(vo,kit.ac);return;}   // dead or escaped: you cannot hear them any more
      if(!(typeof v==='string'&&v.split(',').length>=8)){if(vo)VCORE.stop(vo,kit.ac);return;}   // "0" (or nothing): they stopped talking
      if(!vo)vo=voices[id]=makeVoice();
      VCORE.drive(vo,kit.ac,v);
    }catch(e){fail(e);}
  }
  function paintWho(w){
    const t=w.join(', ');if(t===lastWho)return;lastWho=t;
    const el=$('vwho');if(el){el.textContent=t?t+' talking':'';el.style.display=t?'':'none';}
  }
  function tick(dt){   // every frame (called by the multiplayer update): keep each voice placed relative to where you are standing
    if(broken||!kit||!ids.length)return;
    try{
      const now=performance.now(),out=isOut(meId);
      if(out!==meOut){meOut=out;paint();}
      for(const id of ids){
        const r=remotes[id];if(r&&r.seen)pos[id]={x:r.x,z:r.z};   // when someone leaves, their voice stays where they were (but they are out, so it is silent)
        const vo=voices[id];if(vo&&vo.talk&&(now-vo.last>GONE_MS||isOut(id)))VCORE.stop(vo,kit.ac);   // a line that went quiet without a "stopped", or a player who just died / escaped
      }
      acc+=dt;if(acc<PLACE_S)return;acc=0;
      if(kit.ac.state!=='running')return;
      const t=kit.ac.currentTime,who=[];
      for(const id of ids){
        const vo=voices[id],p=pos[id];if(!vo||!p)continue;
        if(isOut(id)){vo.vol.gain.setTargetAtTime(0,t,.04);continue;}
        const c=kit.calc(p.x,p.z,RANGE,0);                                                         // the same placing rule footsteps use
        vo.vol.gain.setTargetAtTime(c.f,t,.06);
        if(vo.pan)vo.pan.pan.setTargetAtTime(c.pan,t,.06);
        vo.lp.frequency.setTargetAtTime(c.open?18000:2000,t,.08);                                   // dull behind walls
        const far=Math.min(1,Math.hypot(p.x-P.x,p.z-P.z)/RANGE);
        let w=ECHO_NEAR+(ECHO_FAR-ECHO_NEAR)*far;                                                  // more echo the further away they are...
        if(inVent(p.x,p.z)||inVent(P.x,P.z))w+=ECHO_VENT;                                          // ...and ducts make everything ring
        vo.wet.gain.setTargetAtTime(w,t,.1);
        if(vo.rms){vo.rms.getFloatTimeDomainData(vo.rbuf);let e2=0;for(let q=0;q<vo.rbuf.length;q++)e2+=vo.rbuf[q]*vo.rbuf[q];e2=Math.sqrt(e2/vo.rbuf.length);vo.rtalk=e2>(vo.rtalk?.006:.012);}
        if((vo.talk||vo.rtalk)&&c.f>.03)who.push(names[id]||'player');
      }
      paintWho(who);
    }catch(e){fail(e);}
  }

  // ---- microphone, mute, and the little status box ----
  function paint(){
    const el=$('vchat'),tx=$('vtxt');if(!el||!tx)return;
    let cls='',msg='';
    if(st==='bad'){cls='on bad';msg=badMsg;}
    else if(st==='asking'){cls='on';msg='allow your mic to talk';}
    else if(st==='ready'&&meOut){cls='on mute';msg='you are out - nobody hears you';}
    else if(st==='ready'){cls=muted?'on mute':'on';msg=(muted?'mic muted - m to unmute':'mic on - m to mute')+linkTail();}
    el.className=cls;tx.textContent=msg;
  }
  async function startMic(){
    if(stream||st==='asking'||!kit)return;
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){badMsg='no mic here (needs https)';st='bad';paint();return;}
    st='asking';paint();
    let s;
    try{s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!!(S&&S.aec),noiseSuppression:useReal,autoGainControl:useReal,channelCount:1}});}
    catch(e){badMsg='mic blocked - allow it, then press m';st='bad';paint();startRtc();return;}
    try{
      stream=s;
      s.getAudioTracks().forEach(t=>{t.enabled=!muted;});
      if(useReal){
        fx=await VCORE.fx(kit.ac,s,()=>S,true);
        localTrack=fx.stream.getAudioTracks()[0]||null;setLocal();startRtc();
        timer=setInterval(pump,20);
      }else{
        an=VCORE.analyser(kit.ac);detach=an.attach(s);cur=null;
        timer=setInterval(pump,20);
      }
      st='ready';paint();
    }catch(e){fail(e);}
  }
  function setMuted(m){
    muted=m;
    if(stream)stream.getAudioTracks().forEach(t=>{t.enabled=!m;});
    if(m){if(snd)snd.stop();lastLv=-1;const l=$('vlev');if(l)l.style.setProperty('--lv','0%');}
    if(an)an.reset();cur=null;                                                                     // (the room's noise level it learned earlier is kept, so unmuting mid-sentence works)
    paint();
  }
  function onKey(e){
    if(e.code!=='KeyM'||e.repeat||e.ctrlKey||e.metaKey||e.altKey)return;
    if(st==='off'||st==='asking'||sendDead)return;
    if(st==='bad'){startMic();return;}                                                             // blocked earlier? M asks again
    setMuted(!muted);
  }
  function fail(e){if(broken)return;broken=true;console.error('voice chat:',e);badMsg='voice chat stopped';st='bad';paint();}

  return{
    init(o){
      try{
        kit=SFX.kit();if(!kit)return;
        remotes=o.remotes;names=o.names||{};ids=Object.keys(remotes);
        if(!ids.length)return;                                                                     // playing alone: nobody to talk to
        meId=o.me;if(o.gone)isOut=o.gone;S=VCORE.load();snd=VCORE.sender(()=>S,sendNow);useReal=!!(S.real&&window.RTCPeerConnection&&window.MediaStream);           // your voice settings come from the menu
        lanVoice=!!o.db.isLan;
        vref=o.db.ref(o.base+'/voice');mine=vref.child(o.me);mine.onDisconnect().remove();
        bus=kit.ac.createGain();bus.gain.value=1;
        const comp=kit.ac.createDynamicsCompressor();comp.threshold.value=-20;comp.ratio.value=4;   // keeps three people talking at once from clipping
        bus.connect(comp);comp.connect(kit.master);
        ids.forEach(id=>vref.child(id).on('value',s=>onFrame(id,s.val()),e=>console.error('voice chat listen:',e)));
        if(useReal)ids.forEach(id=>sigRef(id,meId).on('value',s=>{onSignal(id,s.val()).catch(e=>console.error('voice link:',e));},e=>{rtcNote='voice link blocked by the database rules';paint();}));
        window.addEventListener('keydown',onKey);
        startMic();
      }catch(e){fail(e);}
    },
    tick
  };
})();

// ---------- the player: the cat and the fly are 3D models (CAT3D, FLY3D); any other character would be a pixel-art sprite (idle / walk / run), flat and always facing the way you look ----------
// front side has the eyes, back side is the same animation without them. 8 frames per row: idle, walk, run, crouch idle, crouch walk.
// ground height under a character's view or body: a flyer stays level over the flooded room, and only comes down to the water's surface to crouch
function onGround(ch,cr){return !ch.flies||cr>FLY_LANDED;}   // is this character touching the floor (or the water)? a flyer only is once it has landed to crouch
function baseY(ch,fy,cr){return ch.flies?Math.max(fy,WL)*Math.max(0,Math.min(1,cr)):fy;}
function makeCat(LAY,id){   // builds any playable character (the cat unless another id is given)
  const CH=charById(id),LIFT=.5;
  if(CH.id==='cat'){try{return CAT3D.make(LAY,scene);}catch(e){console.error('3D cat failed, using the sprite instead:',e);}}   // the cat is a 3D model now (CAT3D, above); other characters are still flat sprites   // LIFT = metres a flyer floats above the ground while standing (it lands to crouch)
  if(CH.id==='fly'){try{   // the fly is a 3D model too (FLY3D, above): it floats LIFT above the ground, bobbing a little, and comes down to the floor (or the water's surface) as it crouches, exactly as the sprite did
    const f=FLY3D.make(LAY,scene),S2={x:0,z:0,yaw:0,fy:0,m:0,spr:0,cr:0};let ft=0;
    return{grp:f.grp,update(dt,S){
      const air=1-Math.max(0,Math.min(1,S.cr||0));ft+=dt;
      S2.x=S.x;S2.z=S.z;S2.yaw=S.yaw;S2.m=S.m;S2.spr=S.spr;S2.cr=S.cr;
      S2.fy=Math.max(S.fy||0,WL)*(1-air)+(LIFT+Math.sin(ft*3)*.05)*air;
      f.update(dt,S2,FLY_LANDED);   // it keeps its airborne animation all the way down, and only sits or crawls once it has touched the floor
    }};
  }catch(e){console.error('3D fly failed, using the sprite instead:',e);}}
  const K=.022,SZ=128*K,YC=(118-64)*K,GAP=.065;            // metres per pixel, plane size, height of its centre (feet on the floor)
  const mkTex=src=>{const t=new THREE.TextureLoader().load(src);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;t.repeat.set(1/8,1/5);return t;};
  const tf=mkTex(CH.art),tb=mkTex(CH.back);
  const mat=(t,side,face)=>new THREE.MeshBasicMaterial({map:t,alphaTest:.5,color:0xb0b0b0,side,polygonOffset:!!face,polygonOffsetFactor:face?-1:0,polygonOffsetUnits:face?-8:0}); // face planes get a depth bias so the white edge layers (0.01m behind) can't z-fight through them at range (the mirror's depth buffer is only 16-bit)
  const grp=new THREE.Group();scene.add(grp);
  const plane=(m,z,ry)=>{const o=new THREE.Mesh(new THREE.PlaneGeometry(SZ,SZ),m);o.position.set(0,YC,z);o.rotation.y=ry;o.layers.set(LAY);grp.add(o);};
  // local +z is behind you. front: faces forward (eyes). back: faces behind you (no eyes). a stack of white silhouette layers between them forms its sides.
  plane(mat(tf,THREE.FrontSide,true),-GAP,Math.PI);
  plane(mat(tb,THREE.FrontSide,true),GAP,0);
  // the edge of the cat: a stack of thin solid-white copies of the silhouette between the two faces, so seen from the side it reads as a white slab
  const solid=t=>{const m=mat(t,THREE.DoubleSide);m.onBeforeCompile=s=>{s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\ndiffuseColor.rgb=diffuse;');};return m;};
  const sf=solid(tf),sb=solid(tb),N=13;
  for(let i=0;i<N;i++)plane(i<N/2?sf:sb,-(GAP-.01)+i*(2*(GAP-.01)/(N-1)),i<N/2?Math.PI:0); // front-sheet layers face forward (rot PI) like the front plane, so every layer's silhouette matches the face on its side (an unrotated front layer was mirrored, leaving stray white paws)
  const FRAME_MS=CH.frameMs;                                // idle, walk, run, crouch idle, crouch walk
  let a=0,t=0,ft=0;
  return{
    grp,
    update(dt,S){
      const down=S.cr>(CH.flies?FLY_LANDED:.5);   // a flyer keeps its airborne animation all the way down, and only sits or crawls once it has touched the floor
      const next=down?(S.m>.2?4:3):(S.spr>.5?2:(S.m>.2?1:0));
      if(next!==a){a=next;t=0;}
      t+=dt*1000;
      const f=Math.floor(t/FRAME_MS[a])%8,oy=1-(a+1)/5;
      tf.offset.set(f/8,oy);tb.offset.set(f/8,oy);
      let y=S.fy||0;
      if(CH.flies){
        const air=1-Math.max(0,Math.min(1,S.cr));ft+=dt;
        y=Math.max(y,WL)*(1-air)+(LIFT+Math.sin(ft*3)*.05)*air;
      }
      grp.position.set(S.x,y,S.z);grp.rotation.y=S.yaw;
    }
  };
}
const charOf=pid=>charById((NET.chars||{})[pid]);   // which character each player picked in their inventory before joining the lobby
const ME=charOf(NET.id);
P.st=ME.stam;   // you start with your character's full stamina bar
const AVATAR=makeCat(1,ME.id);

// ---------- objective: six fuse boxes (NFUSE) hidden around the map; flip them all to unlock the staff-only exit door ----------
const OBJ=(function(){
  const m=bfs(START.r,START.c);
  let E=[START.r,START.c];
  for(let r=0;r<R;r++)for(let c=0;c<C;c++)if(MAP[r][c]==='E')E=[r,c];
  const cand=[];
  for(let r=1;r<R-1;r++)for(let c=1;c<C-1;c++){
    if(MAP[r][c]!=='.'||m.d[r*C+c]<8||VFLOOR.has(r*C+c))continue;
    for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]])if(at(r+dr,c+dc)==='#'){cand.push([r,c,dr,dc]);break;}
  }
  const far=(a,b,d)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])>=d;
  const picks=[];
  for(let t=0;t<900&&picks.length<NFUSE&&cand.length;t++){
    const q=cand[Math.floor(srand()*cand.length)],d=t<300?18:t<600?10:5;   // spread them out first, relax if the map is too tight
    if(picks.every(p=>far(p,q,d))&&far(E,q,5))picks.push(q);
  }
  while(picks.length<NFUSE)picks.push(cand[Math.floor(srand()*cand.length)]||[START.r,START.c,-1,0]);
  // small canvas textures in the same grainy grey look (redrawn once the pixel font has loaded)
  const labelTex=(w,h,fn)=>{
    const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
    const t=new THREE.CanvasTexture(c);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;
    const d=()=>{fn(g,w,h);t.needsUpdate=true;};d();
    if(document.fonts&&document.fonts.load)document.fonts.load('16px Pixel').then(d);
    return t;
  };
  const grain=(g,w,h,a)=>{for(let i=0;i<w*h/5;i++){g.fillStyle=Math.random()<.5?'rgba(0,0,0,'+a+')':'rgba(255,255,255,'+a*.6+')';g.fillRect(Math.random()*w|0,Math.random()*h|0,1,1);}};
  // ---- helpers ----
  const bx=(w,h,d,m,x,y,z,p)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.position.set(x,y,z);(p||scene).add(o);return o;};
  const cy=(r,l,m,x,y,z,p,ax,n)=>{const o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,l,n||8),m);o.position.set(x,y,z);if(ax==='z')o.rotation.x=Math.PI/2;else if(ax==='x')o.rotation.z=Math.PI/2;(p||scene).add(o);return o;};
  const pl=(w,h,m,x,y,z,p,ry)=>{const o=new THREE.Mesh(new THREE.PlaneGeometry(w,h),m);o.position.set(x,y,z);if(ry)o.rotation.y=ry;(p||scene).add(o);return o;};
  const stripes=(g,x,y,w,h,s,c1,c2)=>{g.save();g.beginPath();g.rect(x,y,w,h);g.clip();g.fillStyle=c1;g.fillRect(x,y,w,h);g.fillStyle=c2;for(let i=-h;i<w+h;i+=s*2){g.beginPath();g.moveTo(x+i,y+h);g.lineTo(x+i+s,y+h);g.lineTo(x+i+s+h,y);g.lineTo(x+i+h,y);g.closePath();g.fill();}g.restore();};
  const txt=(g,s,x,y,c)=>{g.fillStyle=c||'#e0e0e0';g.font='16px Pixel,monospace';g.textAlign='center';g.textBaseline='middle';g.fillText(s,x,y);};
  // ---- textures (same grainy grey look as the rest of the map) ----
  const shellTex=labelTex(32,32,(g,w,h)=>{
    g.fillStyle='#5c5c5c';g.fillRect(0,0,w,h);grain(g,w,h,.45);
    g.fillStyle='rgba(20,20,20,.35)';for(let i=0;i<5;i++)g.fillRect(Math.random()*w|0,0,1,6+Math.random()*(h-6)|0); // rust runs
  });
  const panelTex=labelTex(32,32,(g,w,h)=>{
    g.fillStyle='#2a2a2a';g.fillRect(0,0,w,h);grain(g,w,h,.5);
    g.fillStyle='#707070';[[3,3],[w-5,3],[3,h-5],[w-5,h-5]].forEach(p=>g.fillRect(p[0],p[1],2,2));
  });
  const lblTex=labelTex(64,16,(g,w,h)=>{
    g.fillStyle='#cfcfcf';g.fillRect(0,0,w,h);grain(g,w,h,.2);
    g.strokeStyle='#222';g.lineWidth=2;g.strokeRect(1,1,w-2,h-2);txt(g,'FUSE',w/2,h/2+1,'#1a1a1a');
  });
  const leafTex=labelTex(48,128,(g,w,h)=>{
    g.fillStyle='#5e5e5e';g.fillRect(0,0,w,h);grain(g,w,h,.3);
    g.fillStyle='rgba(15,15,15,.3)';for(let i=0;i<6;i++)g.fillRect(3+Math.random()*(w-6)|0,0,1,20+Math.random()*60|0); // rust runs
    g.fillStyle='rgba(225,225,225,.14)';for(let i=0;i<10;i++)g.fillRect(Math.random()*w|0,Math.random()*h|0,1+Math.random()*8|0,1); // scratches
    g.strokeStyle='#262626';g.lineWidth=2;g.strokeRect(1,1,w-2,h-2);
    g.fillStyle='#bdbdbd';[[4,4],[w-6,4],[4,h-6],[w-6,h-6]].forEach(p=>g.fillRect(p[0],p[1],2,2)); // rivets
    stripes(g,2,h-22,w-4,16,5,'#2a2a2a','#c8c8c8'); // kick-plate hazard stripe
  });
  const signTex=labelTex(160,22,(g,w,h)=>{
    g.fillStyle='#3a3a3a';g.fillRect(0,0,w,h);grain(g,w,h,.3);
    stripes(g,0,0,26,h,5,'#2a2a2a','#d0d0d0');stripes(g,w-26,0,26,h,5,'#2a2a2a','#d0d0d0');
    txt(g,'STAFF ONLY',w/2,h/2+1,'#e6e6e6');
  });
  const exitTex=labelTex(64,20,(g,w,h)=>{
    g.fillStyle='#101010';g.fillRect(0,0,w,h);
    g.strokeStyle='#fff';g.lineWidth=2;g.strokeRect(1,1,w-2,h-2);txt(g,'EXIT',w/2,h/2+1,'#fff');
  });
  const readTex=labelTex(24,32,(g,w,h)=>{
    g.fillStyle='#1e1e1e';g.fillRect(0,0,w,h);grain(g,w,h,.3);
    g.fillStyle='#555';g.fillRect(3,3,w-6,7);
    g.fillStyle='#9a9a9a';for(let r=0;r<4;r++)for(let c=0;c<3;c++)g.fillRect(4+c*6,14+r*4,4,2);
  });
  // ---- materials ----
  const metal=new THREE.MeshStandardMaterial({color:0x555555,roughness:.7,metalness:.3});
  const dark=new THREE.MeshStandardMaterial({color:0x262626,roughness:.8,metalness:.3});
  const bright=new THREE.MeshStandardMaterial({color:0xa8a8a8,roughness:.4,metalness:.7});
  const rubber=new THREE.MeshStandardMaterial({color:0x171717,roughness:.95,metalness:0});
  const shell=new THREE.MeshStandardMaterial({map:shellTex,roughness:.75,metalness:.35});
  const mount=new THREE.MeshStandardMaterial({map:panelTex,roughness:.9});
  const leafMat=new THREE.MeshStandardMaterial({map:leafTex,roughness:.7,metalness:.4});
  const black=new THREE.MeshBasicMaterial({color:0x000000});
  const OFF_ROT=.35,ON_ROT=Math.PI-.06;
  // ---- fuse boxes: open steel cabinet, cartridge fuses, knife switch, snapped cables, ceiling conduit, hinged door that only opens while the panel is in use ----
  const fuses=picks.map(([r,c,dr,dc])=>{
    const g=new THREE.Group();
    g.position.set(c*CELL+dc*(CELL/2-.14),1.45,r*CELL+dr*(CELL/2-.14));
    g.rotation.y=Math.atan2(-dc,-dr);
    const W=.8,HT=1.1,D=.28,T=.04;
    // cabinet shell (open front) + front lip
    bx(W,HT,T,shell,0,0,-D/2+T/2,g);
    bx(W,T,D,shell,0,HT/2-T/2,0,g);bx(W,T,D,shell,0,-HT/2+T/2,0,g);
    bx(T,HT-2*T,D,shell,-W/2+T/2,0,0,g);bx(T,HT-2*T,D,shell,W/2-T/2,0,0,g);
    bx(W+.05,.05,.03,metal,0,HT/2,D/2-.01,g);bx(W+.05,.05,.03,metal,0,-HT/2,D/2-.01,g);
    bx(.05,HT,.03,metal,-W/2,0,D/2-.01,g);bx(.05,HT,.03,metal,W/2,0,D/2-.01,g);
    bx(W-2*T-.02,HT-2*T-.02,.02,mount,0,0,-D/2+T+.01,g); // mounting panel
    pl(.34,.08,new THREE.MeshStandardMaterial({map:lblTex,roughness:.7}),-.15,.4,-.077,g); // FUSE label strip
    // three cartridge fuses (glass lights up once the box is flipped)
    const glass=new THREE.MeshBasicMaterial({color:0x3a3a3a});
    [-.27,-.145,-.02].forEach(x=>{
      bx(.1,.3,.06,rubber,x,.12,-.05,g);
      cy(.03,.2,glass,x,.12,0,g,'',6);
      cy(.037,.035,bright,x,.225,0,g,'',6);cy(.037,.035,bright,x,.015,0,g,'',6);
      bx(.006,.16,.006,dark,x,.12,.031,g); // filament
      bx(.1,.025,.02,bright,x,.27,-.015,g);
      cy(.01,.17,rubber,x,-.115,-.03,g,'',5); // lead down to the terminal block
    });
    // terminal block + screws
    bx(.48,.1,.07,rubber,-.12,-.25,-.045,g);
    for(let i=0;i<6;i++)cy(.02,.02,bright,-.32+i*.08,-.25,-.006,g,'z',6);
    // cables out of the bottom; two of them snapped and hanging loose
    [-.28,-.12,.04].forEach((x,i)=>{
      cy(.014,.3,rubber,x,-.4,-.03,g,'',5);
      if(i!==1){const s=i?-1:1;cy(.014,.32,rubber,x+.02*s,-.7,-.03,g,'',5).rotation.z=.12*s;cy(.01,.04,bright,x+.04*s,-.87,-.03,g,'',5).rotation.z=.12*s;}
      else cy(.014,.45,rubber,x,-.775,-.03,g,'',5);
    });
    // knife switch: slotted plate, contacts, pivot, insulated lever
    bx(.16,.84,.03,metal,.24,0,-.065,g);bx(.035,.64,.012,dark,.24,0,-.047,g);
    bx(.12,.06,.05,bright,.24,.38,-.04,g);bx(.12,.06,.05,bright,.24,-.38,-.04,g);
    cy(.04,.05,bright,.24,0,-.03,g,'z',8);
    const lp=new THREE.Group();lp.position.set(.24,0,-.035);lp.rotation.x=OFF_ROT;
    bx(.028,.36,.028,bright,0,.18,0,lp);bx(.055,.14,.055,rubber,0,.29,0,lp);cy(.03,.025,bright,0,.37,0,lp,'',6);
    g.add(lp);
    // indicator lamp with a little dome
    const lampMat=new THREE.MeshBasicMaterial({color:0x2a2a2a});
    cy(.05,.04,rubber,.04,.4,-.06,g,'z',8);
    const lens=new THREE.Mesh(new THREE.SphereGeometry(.036,8,4,0,Math.PI*2,0,Math.PI/2),lampMat);lens.rotation.x=Math.PI/2;lens.position.set(.04,.4,-.04);g.add(lens);
    // conduit up into the ceiling, with clamps
    cy(.045,2.2,metal,.2,1.65,-.095,g,'',8);
    [1.0,1.7,2.4].forEach(y=>cy(.06,.035,bright,.2,y,-.095,g,'',8));
    // hinged steel door over the front: shut until someone works on the box, swings out on the left-hand hinge
    const cov=new THREE.Group();cov.position.set(-W/2-.025,0,D/2+.03);g.add(cov);
    const DW=W+.05,DH=HT+.05,cx=DW/2;
    bx(DW,DH,.03,shell,cx,0,0,cov);
    bx(DW-.14,DH-.14,.012,metal,cx,0,.02,cov);                                                       // raised panel
    pl(.3,.07,new THREE.MeshStandardMaterial({map:lblTex,roughness:.7}),cx-.05,.36,.0165,cov);       // FUSE label on the door
    bx(.035,.2,.04,bright,DW-.1,-.1,.045,cov);                                                       // pull handle
    [.38,-.38].forEach(y=>cy(.02,.12,bright,0,y,.0,cov,'',6));                                      // hinges
    const outMat=new THREE.MeshBasicMaterial({color:0x2a2a2a});                                      // status lamp on the outside, lights when the fuse is fixed
    cy(.05,.04,rubber,DW-.1,.38,.02,cov,'z',8);
    const outLens=new THREE.Mesh(new THREE.SphereGeometry(.036,8,4,0,Math.PI*2,0,Math.PI/2),outMat);outLens.rotation.x=Math.PI/2;outLens.position.set(DW-.1,.38,.04);cov.add(outLens);
    scene.add(g);
    // interact prompt: same black block + white pixel text as the name tags and HUD, floats in front of the box while you can use it
    const pc=document.createElement('canvas');pc.width=224;pc.height=28;
    const pg=pc.getContext('2d'),ptex=new THREE.CanvasTexture(pc);
    ptex.magFilter=ptex.minFilter=THREE.NearestFilter;ptex.generateMipmaps=false;
    const pdraw=()=>{
      pg.clearRect(0,0,224,28);pg.font='16px Pixel,monospace';pg.textBaseline='middle';pg.textAlign='center';
      const t='press e to fix the fuse',w=Math.min(224,Math.ceil(pg.measureText(t).width)+16);
      pg.fillStyle='#000';pg.fillRect((224-w)/2,0,w,28);
      pg.fillStyle='#fff';pg.fillText(t,112,15);ptex.needsUpdate=true;
    };
    pdraw();if(document.fonts&&document.fonts.load)document.fonts.load('16px Pixel').then(pdraw);
    const ps=new THREE.Sprite(new THREE.SpriteMaterial({map:ptex,transparent:true,alphaTest:.5,fog:false}));
    const ang=g.rotation.y;
    ps.scale.set(224*.012,28*.012,1);ps.position.set(g.position.x+Math.sin(ang)*.5,g.position.y+.95,g.position.z+Math.cos(ang)*.5);ps.visible=false;scene.add(ps);
    return{x:g.position.x,z:g.position.z,on:false,lp,lampMat,glass,ps,rot:OFF_ROT,cov,covRot:0,outMat};
  });
  // ---- exit door: steel frame, double leaves with raised panels, windows, push bars, mag-lock, card reader, EXIT sign ----
  const dg=new THREE.Group();
  dg.position.set(E[1]*CELL,0,E[0]*CELL-CELL/2);
  bx(.22,2.5,.22,shell,-1.01,1.25,.11,dg);bx(.22,2.5,.22,shell,1.01,1.25,.11,dg);
  bx(2.24,.3,.22,shell,0,2.65,.11,dg);
  bx(1.8,.03,.22,dark,0,.015,.11,dg);                       // threshold
  pl(2.0,.24,new THREE.MeshStandardMaterial({map:signTex,roughness:.7}),0,2.65,.224,dg); // STAFF ONLY plate on the header
  [-1,1].forEach(s=>{
    const lf=new THREE.Group();lf.position.set(s*.45,1.265,.07);dg.add(lf);
    bx(.89,2.47,.07,leafMat,0,0,0,lf);
    bx(.62,.82,.02,metal,0,.5,.045,lf);bx(.62,.5,.02,metal,0,-.75,.045,lf);   // raised panels
    bx(.38,.54,.03,bright,0,.55,.06,lf);bx(.3,.46,.01,black,0,.55,.077,lf);   // window
    cy(.027,.64,bright,0,-.215,.11,lf,'x',8);                               // push bar
    bx(.06,.09,.07,dark,-.3,-.215,.07,lf);bx(.06,.09,.07,dark,.3,-.215,.07,lf);
    [.4,1.25,2.1].forEach(y=>cy(.03,.16,bright,s*.9,y,.07,dg,'',6));        // hinges
  });
  bx(1.5,.1,.08,dark,0,2.44,.145,dg);                       // mag-lock
  const dLamp=new THREE.MeshBasicMaterial({color:0x2a2a2a});
  bx(.16,.04,.02,dLamp,0,2.44,.195,dg);
  // card reader on the wall, with its own conduit to the ceiling
  bx(.26,.42,.05,dark,1.42,1.25,.025,dg);
  pl(.2,.34,new THREE.MeshStandardMaterial({map:readTex,roughness:.8}),1.42,1.25,.0515,dg);
  bx(.12,.035,.02,dLamp,1.42,1.42,.062,dg);
  cy(.025,2.74,metal,1.42,2.83,.025,dg,'',6);
  // EXIT sign on stems above the frame (dim until the door is unlocked)
  const exitMat=new THREE.MeshBasicMaterial({map:exitTex,color:0x444444});
  bx(.9,.32,.12,dark,0,3.12,.06,dg);pl(.82,.24,exitMat,0,3.12,.121,dg);
  bx(.05,.16,.05,metal,-.3,2.88,.04,dg);bx(.05,.16,.05,metal,.3,2.88,.04,dg);
  // once unlocked: a glowing copy of the door that is drawn through walls
  const hlMat=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.35,depthTest:false,depthWrite:false,fog:false});
  const hl=new THREE.Mesh(new THREE.BoxGeometry(2.4,3.3,.5),hlMat);hl.position.set(0,1.55,.2);hl.renderOrder=999;hl.visible=false;dg.add(hl);
  const ed=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2.4,3.3,.5)),new THREE.LineBasicMaterial({color:0xffffff,depthTest:false,fog:false}));
  ed.position.copy(hl.position);ed.renderOrder=1000;ed.visible=false;dg.add(ed);
  scene.add(dg);
  const door={x:E[1]*CELL,z:E[0]*CELL-CELL/2,unlocked:false};
  return{
    fuses,door,
    count(){return fuses.filter(f=>f.on).length;},
    prompt(i,on){const f=fuses[i];if(f)f.ps.visible=!!on&&!f.on;},
    flip(i){const f=fuses[i];if(!f||f.on)return false;f.on=true;f.ps.visible=false;f.rot=ON_ROT;f.lampMat.color.set(0xffffff);f.glass.color.set(0xffffff);f.outMat.color.set(0xffffff);return true;},
    cover(i,open){const f=fuses[i];if(f)f.covRot=open?-1.95:0;},
    unlock(){if(door.unlocked)return;door.unlocked=true;dLamp.color.set(0xffffff);exitMat.color.set(0xffffff);hl.visible=true;ed.visible=true;},
    tick(ms){fuses.forEach(f=>{f.lp.rotation.x+=(f.rot-f.lp.rotation.x)*.2;f.cov.rotation.y+=(f.covRot-f.cov.rotation.y)*.15;});if(door.unlocked)hlMat.opacity=.28+.18*Math.sin(ms/220);}
  };
})();
// ---------- lockers: dented metal lockers set against the walls. Press E at one to open it and see what is inside; press E again to take the item, but only if your hands are free ----------
// Their contents come from the lobby seed (an own random stream, so the map and the fuse boxes are untouched), so every player finds the same thing in the same locker.
// Taking something is yours alone: it empties the locker on YOUR screen only. Using your item (V) frees your hands for the next one.
const LOCKERS=(function(){
  const SPOTS=10,PER_SPOT=2,W=.8,D=.26,HT=2.4;   // banks of lockers on the map, lockers in each bank, one locker's width / depth / height (m); 2.4 tall, the arched ceiling is still 2.7m up at the wall
  const LOOT=[[null,.34],['smoke',.36],['flashbang',.26],['gun',.04]];   // what a locker holds: empty, smoke bomb, flashbang, and (very rarely) a gun. Odds add up to 1.
  let s=((NET.seed|0)^0x2c1b3a7)>>>0;
  const rng=()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
  const pickLoot=()=>{let u=rng();for(const[k,p]of LOOT){if(u<p)return k;u-=p;}return null;};
  const hx=[0x2e3735,0x343b30,0x2a323a,0x3a3834];   // dark, worn paint: grey-green, olive, steel blue, dirty grey
  const gBox=(w,h,d)=>new THREE.BoxGeometry(w,h,d);
  const mat=(c,r,m,e)=>new THREE.MeshStandardMaterial({color:c,roughness:r==null?.7:r,metalness:m==null?.25:m,emissive:e||0x000000});
  const darkM=mat(0x16191a,.9,.1),rustM=mat(0x7a4a2a,.8,.2);
  const inM=mat(0x15191a,.9,.1),latchM=mat(0x1b1e1f,.5,.6),barM=mat(0x70757a,.35,.8);
  // visual-only random stream (kept apart from the lobby-seed one so what the lockers hold never changes)
  let vs=0x7f4a7c15;
  const vr=()=>{vs=(vs+0x6D2B79F5)>>>0;let t=vs;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
  // three grimy door textures (pressed panel, streaks, dents, scratches, rust at the bottom), shared by every locker and tinted by its paint
  const doorTexs=[0,1,2].map(n=>{
    let q=(0x51ed27+n*0x9e3779)>>>0;
    const r=()=>{q=(q+0x6D2B79F5)>>>0;let t=q;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
    const w=64,h=184,c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
    g.fillStyle='#dcdcdc';g.fillRect(0,0,w,h);
    for(let i=0;i<w*h/6;i++){g.fillStyle=r()<.5?'rgba(0,0,0,.07)':'rgba(255,255,255,.05)';g.fillRect(r()*w|0,r()*h|0,1,1);}
    for(let i=0;i<12;i++){g.fillStyle='rgba(0,0,0,'+(.1+r()*.16)+')';g.fillRect(r()*w|0,r()*30|0,1+(r()*2|0),20+(r()*90|0));}   // grime running down
    const inset=(x,y,ww,hh)=>{g.lineWidth=1;g.strokeStyle='rgba(0,0,0,.4)';g.strokeRect(x+.5,y+.5,ww,hh);g.strokeStyle='rgba(255,255,255,.2)';g.strokeRect(x+1.5,y+1.5,ww,hh);};
    inset(5,58,w-12,h-78);                                                                   // pressed lower panel
    g.strokeStyle='rgba(0,0,0,.4)';g.strokeRect(1.5,1.5,w-3,h-3);                            // door rim
    for(let i=0;i<3;i++){                                                                    // dents: dark core with a light crescent
      const x=8+r()*(w-16),y=62+r()*(h-96),rad=5+r()*7;
      let gr=g.createRadialGradient(x,y,0,x,y,rad);gr.addColorStop(0,'rgba(0,0,0,.38)');gr.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gr;g.fillRect(x-rad,y-rad,rad*2,rad*2);
      const hx2=x-rad*.5,hy2=y-rad*.5,rr=rad*.8;gr=g.createRadialGradient(hx2,hy2,0,hx2,hy2,rr);gr.addColorStop(0,'rgba(255,255,255,.22)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(hx2-rr,hy2-rr,rr*2,rr*2);
    }
    g.strokeStyle='rgba(255,255,255,.22)';
    for(let i=0;i<9;i++){const x=r()*w,y=r()*h;g.beginPath();g.moveTo(x,y);g.lineTo(x+(r()-.3)*12,y+(r()-.5)*14);g.stroke();}   // scratches
    const gr2=g.createLinearGradient(0,h*.55,0,h);gr2.addColorStop(0,'rgba(0,0,0,0)');gr2.addColorStop(1,'rgba(0,0,0,.45)');g.fillStyle=gr2;g.fillRect(0,h*.55,w,h*.45);   // darker towards the floor
    for(let i=0;i<45;i++){g.fillStyle='rgba(130,70,30,'+(.35+r()*.35)+')';g.fillRect(r()*w|0,h-3-(r()*r()*34|0),1+(r()*2|0),1);}   // rust specks at the bottom
    g.fillStyle='rgba(255,255,255,.3)';[[4,4],[w-6,4],[4,h-6],[w-6,h-6]].forEach(([x,y])=>g.fillRect(x,y,2,2));   // rivets
    const t=new THREE.CanvasTexture(c);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;return t;
  });
  const rustTexs=[0,1,2].map(n=>{
    let q=(0x2d5a11+n*0x7a3b1)>>>0;
    const r=()=>{q=(q+0x6D2B79F5)>>>0;let t=q;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};
    const w=32,h=32,c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
    for(let i=0;i<150;i++){                                         // blotches, thickest in the middle and thinning out towards the edges
      const a=r()*6.283,d=Math.pow(r(),.7)*.5,x=w/2+Math.cos(a)*d*w*.9,y=h/2+Math.sin(a)*d*h*.9;
      const k=1-d*1.4;g.fillStyle='rgba('+(95+r()*60|0)+','+(45+r()*30|0)+','+(18+r()*14|0)+','+Math.max(.1,k*(.35+r()*.4))+')';
      const sz=1+(r()*3|0);g.fillRect(x|0,y|0,sz,sz);
    }
    for(let i=0;i<4;i++){const x=8+(r()*16|0),y=14+(r()*6|0),l=3+(r()*10|0);g.fillStyle='rgba(110,55,22,'+(.25+r()*.25)+')';g.fillRect(x,y,1,l);}   // drips running down
    const t=new THREE.CanvasTexture(c);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;return t;
  });
  const plateTex=num=>{
    const c=document.createElement('canvas');c.width=32;c.height=16;const g=c.getContext('2d');
    g.fillStyle='#cfc9a6';g.fillRect(0,0,32,16);g.strokeStyle='rgba(0,0,0,.45)';g.strokeRect(.5,.5,31,15);
    g.fillStyle='#2a2a24';g.font='bold 11px monospace';g.textAlign='center';g.textBaseline='middle';g.fillText(String(num),16,9);
    const t=new THREE.CanvasTexture(c);t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;return t;
  };
  // ---- where they go: floor cells beside a wall, away from fuse boxes, the exit, the spawn, vent covers and the flooded room ----
  const cand=[];
  for(let r=1;r<R-1;r++)for(let c=1;c<C-1;c++){
    if(MAP[r][c]!=='.'||VFLOOR.has(r*C+c)||inFlood(c*CELL,r*CELL))continue;
    if(Math.hypot(c*CELL-P.x,r*CELL-P.z)<8||Math.hypot(c*CELL-OBJ.door.x,r*CELL-OBJ.door.z)<6)continue;
    if(OBJ.fuses.some(f=>Math.hypot(f.x-c*CELL,f.z-r*CELL)<4))continue;
    const w=[[-1,0],[1,0],[0,-1],[0,1]].filter(([dr,dc])=>at(r+dr,c+dc)==='#'&&VENTRY[(r+dr)*C+(c+dc)]<0);
    if(w.length)cand.push([r,c,w]);
  }
  for(let i=cand.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[cand[i],cand[j]]=[cand[j],cand[i]];}
  const spots=[];
  for(const q of cand){if(spots.length>=SPOTS)break;if(spots.every(o=>Math.abs(o[0]-q[0])+Math.abs(o[1]-q[1])>=3))spots.push(q);}
  // extra lockers on the platforms at the ends of the hidden area's catwalks (added last, so every other locker keeps its place and its loot)
  if(AREA)AREA.layout.forEach((row,i)=>[...row].forEach((ch,j)=>{
    if(ch!=='P'||(VENTS.gate&&VENTS.gate.ir===i&&VENTS.gate.ic===j))return;   // not on the platform where the duct comes out
    const w=[[-1,0],[0,1],[1,0],[0,-1]].filter(([di,dj])=>aType(i+di,j+dj)==='#');
    if(w.length)spots.push([AREA.ir0+i,AREA.ic0+j,w]);
  }));
  // ---- the little items you can see lying on the shelf ----
  function itemModel(k){
    const g=new THREE.Group();
    const add=(geo,m,x,y,z,rz)=>{const o=new THREE.Mesh(geo,m);o.position.set(x,y,z);if(rz)o.rotation.z=rz;g.add(o);return o;};
    if(k==='smoke'){add(new THREE.CylinderGeometry(.055,.055,.2,12),mat(0x5b6b3a,.6,.3,0x1a2010),0,.055,0,Math.PI/2);add(new THREE.CylinderGeometry(.058,.058,.03,12),mat(0xc9b24a,.5,.3,0x2a2410),0,.055,0,Math.PI/2);}
    else if(k==='flashbang'){add(new THREE.CylinderGeometry(.045,.045,.17,12),mat(0xc9ced1,.35,.7,0x202224),0,.045,0,Math.PI/2);add(new THREE.CylinderGeometry(.047,.047,.03,12),darkM,.07,.045,0,Math.PI/2);add(new THREE.CylinderGeometry(.047,.047,.03,12),darkM,-.07,.045,0,Math.PI/2);}
    else{add(gBox(.2,.04,.035),mat(0x2a2c2e,.4,.6,0x0c0c0c),0,.06,0);add(gBox(.12,.045,.04),mat(0x3a3c3e,.4,.6,0x0c0c0c),-.03,.095,0);add(gBox(.04,.1,.04),mat(0x2a2c2e,.4,.6,0x0c0c0c),-.07,.02,0).rotation.z=.2;}
    return g;
  }
  const L=[];
  const bodyGeo={back:gBox(W,HT,.02),side:gBox(.03,HT,D),cap:gBox(W,.03,D),lip:gBox(W+.03,.045,D+.015),shelf:gBox(W-.06,.02,D-.03),kick:gBox(W-.02,.09,D-.05),
    door:gBox(W-.012,HT-.12,.025),recessT:gBox(W*.62,.3,.006),recessB:gBox(W*.62,.13,.006),slatT:gBox(W*.62-.02,.04,.008),slatB:gBox(W*.62-.02,.032,.008),
    hinge:new THREE.CylinderGeometry(.013,.013,.11,8),plate:gBox(.07,.27,.012),bar:gBox(.022,.16,.026),keyh:gBox(.01,.024,.004),npl:gBox(.13,.065,.006)};
  const DY0=.09,DH=HT-.12;   // the door runs from just above the kick plate to just under the top lip
  spots.forEach(([r,c,w])=>{
    const[dr,dc]=w[Math.floor(rng()*w.length)];
    const fx=-dc,fz=-dr,tang=dr!==0?[1,0]:[0,1],base=rng()*.7-.35,sz=CELL/2-D/2;
    for(let k=0;k<PER_SPOT;k++){
      const off=base+(k-(PER_SPOT-1)/2)*(W+.02);
      const px=c*CELL+dc*sz+tang[0]*off,pz=r*CELL+dr*sz+tang[1]*off;
      const body=new THREE.Group();body.position.set(px,0,pz);body.rotation.y=Math.atan2(fx,fz);
      const hc=hx[Math.floor(rng()*hx.length)];
      const m=mat(hc,.75,.3);
      const doorM=new THREE.MeshStandardMaterial({color:hc,map:doorTexs[L.length%3],roughness:.72,metalness:.25});
      const part=(geo,x,y,z,mm)=>{const o=new THREE.Mesh(geo,mm||m);o.position.set(x,y,z);body.add(o);return o;};
      // carcass: dark inside, painted outside
      part(bodyGeo.back,0,HT/2,-D/2+.01,inM);
      part(bodyGeo.side,-W/2+.015,HT/2,0);part(bodyGeo.side,W/2-.015,HT/2,0);
      part(bodyGeo.cap,0,.015,0,inM);
      part(bodyGeo.lip,0,HT-.0225,.004);                       // top lip that overhangs a little
      part(bodyGeo.kick,0,.045,-.01,darkM);                    // recessed dark kick plate at the bottom
      part(bodyGeo.shelf,0,1.3,0,inM);part(bodyGeo.shelf,0,1.95,0,inM);   // item shelf and a hat shelf
      // door
      const pivot=new THREE.Group();pivot.position.set(-W/2+.006,0,D/2);body.add(pivot);
      const dcx=(W-.012)/2;
      const pp=(geo,x,y,z,mm)=>{const o=new THREE.Mesh(geo,mm||m);o.position.set(x,y,z);pivot.add(o);return o;};
      pp(bodyGeo.door,dcx,DY0+DH/2,.0125,doorM);
      // louvered vents, high and low: a dark opening with slanted slats over it
      const vyT=HT-.3,vyB=.3;
      pp(bodyGeo.recessT,dcx,vyT,.0255,darkM);
      for(let i=0;i<5;i++){const sl=pp(bodyGeo.slatT,dcx,vyT+(i-2)*.055,.034);sl.rotation.x=-.65;}
      pp(bodyGeo.recessB,dcx,vyB,.0255,darkM);
      for(let i=0;i<3;i++){const sl=pp(bodyGeo.slatB,dcx,vyB+(i-1)*.04,.034);sl.rotation.x=-.65;}
      // hinges, latch plate with a handle bar and keyhole, number plate
      [.35,1.25,2.05].forEach(y=>pp(bodyGeo.hinge,-.004,y,.016,latchM));
      pp(bodyGeo.plate,W-.1,1.1,.031,latchM);
      pp(bodyGeo.bar,W-.1,1.12,.045,barM);
      pp(bodyGeo.keyh,W-.1,.97,.0375,inM);
      const np=pp(bodyGeo.npl,dcx,1.72,.028,new THREE.MeshStandardMaterial({map:plateTex(100+((vr()*90)|0)+L.length),color:0xa8a8a0,roughness:.6,metalness:.4}));
      if(rng()<.4){   // a rust patch: soft, blotchy, sits flush on the door (behind the vents and the latch, so it never covers them)
        const rw=.18+rng()*.2,rh=.05+rng()*.1,rx=.15+rng()*.4,ry=.3+rng()*1.2;   // same random calls as before, so nothing else shifts
        const rs=new THREE.Mesh(new THREE.PlaneGeometry(rw*1.9,rh*3.2+.12),new THREE.MeshStandardMaterial({map:rustTexs[L.length%3],transparent:true,roughness:.95,metalness:.05,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
        rs.position.set(rx,Math.max(.62,Math.min(1.55,ry)),.0262);pivot.add(rs);
      }
      const item=pickLoot();let model=null;
      if(item){model=itemModel(item);model.position.set((rng()-.5)*.25,1.31,0);model.rotation.y=(rng()-.5)*.8;body.add(model);}
      scene.add(body);
      L.push({x:px,z:pz,fx,fz,pivot,model,item,open:false,ang:0});
    }
  });
  const NAMES={smoke:'smoke bomb',flashbang:'flashbang',gun:'gun'};
  return{
    count:L.length,
    // the locker you are looking at (within reach), or -1
    near(x,z,yaw){
      const lx=-Math.sin(yaw),lz=-Math.cos(yaw);let bi=-1,bd=2.4;
      L.forEach((o,i)=>{const dx=o.x+o.fx*.3-x,dz=o.z+o.fz*.3-z,d=Math.hypot(dx,dz);if(d<bd&&(dx*lx+dz*lz)/d>.75&&dx*o.fx+dz*o.fz<0){bd=d;bi=i;}});
      return bi;
    },
    prompt(i){
      const o=L[i];if(!o)return '';
      if(!o.open)return 'press e to open the locker';
      if(!o.item)return 'empty';
      return EQ_ITEM?'hands full - press v to use your item first':'press e to take the '+NAMES[o.item];
    },
    use(i){
      const o=L[i];if(!o)return;
      if(!o.open){o.open=true;SFX.fuseDoor(true);return;}
      if(!o.item||EQ_ITEM)return;   // nothing in it, or you are already holding something
      EQ_ITEM=ITEMS[o.item];itemUsed=false;if(o.item==='gun')GUN.warm();
      body_remove(o);SFX.scrap();
    },
    tick(dt){L.forEach(o=>{const t=o.open?-1.9:0;if(Math.abs(t-o.ang)>.002){o.ang+=(t-o.ang)*Math.min(1,dt*9);o.pivot.rotation.y=o.ang;}});}
  };
  function body_remove(o){if(o.model&&o.model.parent)o.model.parent.remove(o.model);o.model=null;o.item=null;}
})();
const GAME=(function(){
  const tmEl=document.getElementById('tm');
  return{
    start(){tmEl.classList.add('show');},
    hud(n,total,open){tmEl.classList.toggle('alert',open);tmEl.innerHTML='FUSES '+n+'/'+total+'<small>'+(open?'THE EXIT IS OPEN':'fix them all to unlock the exit')+'</small>';},
    update(){}
  };
})();

// ---------- scraps: your currency (kept in localStorage, shown in the menu). You earn them by fixing fuse boxes: the faster, the more ----------
const SCRAP=(function(){
  const KEY='pt_scraps';
  let total=0;try{total=parseInt(localStorage.getItem(KEY),10)||0;}catch(_){}
  return{
    get total(){return total;},
    reward(sec){return sec<5?10:sec<10?5:2;},   // under 5s = 10, 5s up to 10s = 5, anything slower = 2
    add(n){
      total+=n;
      try{localStorage.setItem(KEY,String(total));}catch(_){}
      const w=document.getElementById('mwallet');if(w&&w.lastChild)w.lastChild.textContent=total;   // keep the menu wallet in sync
      return n;
    }
  };
})();

// ---------- team results: every player keeps their own numbers (fuses fixed, how fast, times chased, scraps, when they were out) in lobbies/<code>/stats/<id>.
// When the round is over everybody adds the whole team up, scores it and gets a rank from F to S. Tune the numbers in the first few lines. ----------
const RUN=(function(){
  const me=NET.id,N=Math.max(1,NET.order.length),sr=NET.db.ref('lobbies/'+NET.lobby+'/stats');
  const T_PAR=480,T_MAX=1500;                 // team time in seconds: full speed points at or under T_PAR, none at T_MAX
  const FIX_FAST=6,FIX_SLOW=20;               // average seconds per fuse box: full points at or under FIX_FAST, none at FIX_SLOW
  const CHASE_BAD=3*N;                        // this many chases (whole team) wipes out the stealth points
  const W_SURV=60,W_SPEED=15,W_STEALTH=15,W_FUSE=10;   // points: players who got out, team time, not being chased, fast fuse boxes (100 in total)
  const MIN=[0,25,45,60,75,90],LET=['F','D','C','B','A','S'];   // score needed for F, D, C, B, A, S
  const CAP=[5,4,2,1];                        // best rank possible when 0 / 1 / 2 / 3+ players did not make it out (so an S needs everyone out)
  const t0=performance.now(),mine={f:0,ft:0,ch:0,sc:0,t:0,r:''},all={},$=i=>document.getElementById(i);
  let fin=false,chasing=false,shown=false;
  const push=()=>{try{sr.child(me).set(mine).catch(()=>{});}catch(_){}};
  sr.on('value',s=>{const v=s.val()||{};for(const k in v)all[k]=v[k];if(mapOn&&mapReveal===Infinity)drawMap(Infinity);});
  const finish=r=>{if(fin)return;fin=true;mine.r=r;mine.t=+((performance.now()-t0)/1000).toFixed(1);addPt();mine.p=hexPath();push();};
  const cl=x=>Math.max(0,Math.min(1,x));
  const mmss=t=>{t=Math.round(t);return Math.floor(t/60)+':'+String(t%60).padStart(2,'0');};
  function calc(){
    const rows=NET.order.map(id=>{const v=id===me?mine:(all[id]||{});return{id,name:(NET.names||{})[id]||'player',f:v.f||0,ft:v.ft||0,ch:v.ch||0,sc:v.sc||0,t:v.t||0,out:v.r==='out'};});
    const sum=k=>rows.reduce((a,r)=>a+r[k],0);
    const out=rows.filter(r=>r.out).length,lost=N-out;
    let time=rows.reduce((m,r)=>Math.max(m,r.t),0);if(!time)time=(performance.now()-t0)/1000;
    const fixed=sum('f'),chases=sum('ch'),scraps=sum('sc'),avg=fixed?sum('ft')/fixed:FIX_SLOW;
    const base=W_SURV*out/N+W_SPEED*cl((T_MAX-time)/(T_MAX-T_PAR))+W_STEALTH*cl(1-chases/CHASE_BAD)+W_FUSE*cl((FIX_SLOW-avg)/(FIX_SLOW-FIX_FAST));
    const bonus=(out>0&&!NET.freeRoam)?DIFF.bonus:0;   // hard mode: beat it (someone gets out) for extra points; the rank cap below still applies
    const score=Math.min(100,base+bonus);
    let rank=0;for(let i=1;i<MIN.length;i++)if(score>=MIN[i])rank=i;
    const cap=CAP[Math.min(lost,CAP.length-1)],capped=out>0&&rank>cap;
    rank=Math.min(rank,cap);
    if(!out)rank=0;                           // everyone died: always an F
    return{rows,out,lost,time,chases,scraps,score,rank,capped,cap,bonus};
  }
  // ---- the rank letter: a hand-pixelled, slanted sticker (double outline, drop shadow, bevel) that slams onto a dithered sunburst. It is drawn on a tiny
  // canvas that CSS scales up with hard edges, like the rest of the game. Better ranks spin the burst faster, add shockwaves and sparkles; F is still, red, cracked and dusty. ----------
  const GLY={   // 8 x 12 cells, strokes two cells thick, counters three cells tall so the double outline never clogs them
    S:[".######.","########","##....##","##......","##......",".######.","..######","......##","......##","##....##","########",".######."],
    A:["..####..",".######.","##....##","##....##","##....##","########","########","##....##","##....##","##....##","##....##","##....##"],
    B:["#######.","########","##....##","##....##","##....##","#######.","#######.","##....##","##....##","##....##","########","#######."],
    C:[".######.","########","##....##","##......","##......","##......","##......","##......","##......","##....##","########",".######."],
    D:["#######.","########","##....##","##....##","##....##","##....##","##....##","##....##","##....##","##....##","########","#######."],
    F:["########","########","##......","##......","##......","######..","######..","##......","##......","##......","##......","##......"],
    '-':["........","........","........","........","........","########","########","........","........","........","........","........"]
  };
  const PAL=[   // F D C B A S (then a neutral grey for free roam): letter fill, shaded lower part, top/left bevel, outer outline, drop shadow, sunburst ray, glow (shockwaves + sparkles), shine sweep
    {fill:'#e03030',shade:'#9a1414',hi:'#ff8a8a',out:'#ffffff',shadow:'#4a0a0a',ray:'#4a0c0c',glow:'#ff7070'},
    {fill:'#ff8a1e',shade:'#c24e00',hi:'#ffc27a',out:'#ffffff',shadow:'#4a2406',ray:'#8a4a10',glow:'#ffb066'},
    {fill:'#9be32a',shade:'#4f9a10',hi:'#d8ff8a',out:'#ffffff',shadow:'#26420a',ray:'#5e9418',glow:'#c6f56a'},
    {fill:'#3d8bff',shade:'#1c4fc2',hi:'#9cc8ff',out:'#ffffff',shadow:'#0c2058',ray:'#3a78e0',glow:'#8fc0ff'},
    {fill:'#a45cff',shade:'#6a24c4',hi:'#d3adff',out:'#ffffff',shadow:'#2c1058',ray:'#9150e0',glow:'#c9a0ff',shine:'#f2e4ff'},
    {fill:'#ffd23a',shade:'#e0961a',hi:'#fff0a0',out:'#ffffff',shadow:'#5a3a06',ray:'#f0b81e',glow:'#ffe27a',shine:'#fffbe0'},
    {fill:'#cfcfcf',shade:'#8e8e8e',hi:'#f0f0f0',out:'#c0c0c0',shadow:'#333333',ray:'#383838',glow:'#ffffff'}
  ];
  const BAYER=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5],hx=c=>[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16)];
  function makeSprite(ch,pal,ri){
    const k=4,gw=8,gh=12,M=5,SL=.12,W=gw*k+M*2+7,Hh=gh*k+M*2+3,m=new Uint8Array(W*Hh),g=GLY[ch];
    for(let gy=0;gy<gh;gy++)for(let gx=0;gx<gw;gx++)if(g[gy][gx]==='#')for(let y=0;y<k;y++){   // each cell is k x k pixels; the rows lean right a little (italic)
      const py=M+gy*k+y,sh=Math.round((gh*k+M-py)*SL);
      for(let x=0;x<k;x++)m[py*W+M+gx*k+x+sh]=1;
    }
    const dil=(src,r)=>{const o=new Uint8Array(W*Hh);for(let y=0;y<Hh;y++)for(let x=0;x<W;x++){if(!src[y*W+x])continue;for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){if(Math.abs(dx)+Math.abs(dy)>r+1)continue;const yy=y+dy,xx=x+dx;if(yy>=0&&yy<Hh&&xx>=0&&xx<W)o[yy*W+xx]=1;}}return o;};
    const c=document.createElement('canvas');c.width=W;c.height=Hh;const cx=c.getContext('2d'),im=cx.createImageData(W,Hh),D=im.data;
    const put=(i,col)=>{D[i*4]=col[0];D[i*4+1]=col[1];D[i*4+2]=col[2];D[i*4+3]=255;};
    const d1=dil(m,1),d3=dil(m,2),sh=hx(pal.shadow),ou=hx(pal.out),fi=hx(pal.fill),sd=hx(pal.shade),hi=hx(pal.hi);
    for(let y=0;y<Hh;y++)for(let x=0;x<W;x++)if(d3[y*W+x]&&y+2<Hh&&x+2<W)put((y+2)*W+x+2,sh);   // drop shadow
    for(let i=0;i<W*Hh;i++)if(d3[i])put(i,ou);                                                    // outer outline
    for(let i=0;i<W*Hh;i++)if(d1[i])put(i,[0,0,0]);                                               // black border
    const cut=M+gh*k*.62;
    for(let y=0;y<Hh;y++)for(let x=0;x<W;x++){
      const i=y*W+x;if(!m[i])continue;
      let col=y>=cut?sd:fi;
      if(!(y>0&&m[i-W])||!(x>0&&m[i-1]))col=hi;else if(!(y<Hh-1&&m[i+W])||!(x<W-1&&m[i+1]))col=sd;   // lit top/left edges, shaded bottom/right edges
      put(i,col);
    }
    if(ri===0&&ch==='F')for(let y=M+3;y<Hh-M;y++){const xk=Math.round(W*.5+Math.sin(y*.55)*3+(y-Hh/2)*.25);for(let dx=0;dx<2;dx++){const i=y*W+xk+dx;if(m[i])put(i,[0,0,0]);}}   // F is cracked
    const mc=document.createElement('canvas');mc.width=W;mc.height=Hh;const mx=mc.getContext('2d'),mi=mx.createImageData(W,Hh);   // the letter's face as a mask, for the shine sweep
    for(let i=0;i<W*Hh;i++)if(m[i]){mi.data[i*4]=mi.data[i*4+1]=mi.data[i*4+2]=255;mi.data[i*4+3]=255;}
    mx.putImageData(mi,0,0);c.mask=mc;
    cx.putImageData(im,0,0);return c;
  }
  function drawRank(cv,ch,ri,still){
    const ctx=cv.getContext('2d'),W=cv.width,H=cv.height,pal=PAL[ri],spr=makeSprite(ch,pal,ri);
    const tc=document.createElement('canvas');tc.width=spr.width;tc.height=spr.height;const tx=tc.getContext('2d'),img=ctx.createImageData(W,H),D=img.data,cx=W/2,cy=H/2,R=Math.hypot(cx,cy)+4,ray=hx(pal.ray),WH=[255,255,255];
    const GL=hx(pal.glow),T0=performance.now(),N=ri===0?10:12,sparks=ri===5?7:ri===4?3:0,SP=[[-31,-20],[30,-23],[-35,5],[35,9],[-17,26],[21,24],[2,-31]];
    const loop=()=>{
      if(!cv.isConnected)return;
      const t=(performance.now()-T0)/1000;
      D.fill(0);
      if(!still){
        const grow=Math.min(1,t*3.2),rot=ri===0?.04:t*(.05+.012*ri);
        const r1=t<.6?t*150:-1,f1=1-t/.6,ra=(t-.9)%1.8,r2=(ri===5&&t>.9)?ra*75:-1,f2=1-ra/.9;   // shockwave when the letter lands; S keeps sending more
        for(let y=0;y<H;y++)for(let x=0;x<W;x++){
          const dx=x+.5-cx,dy=y+.5-cy,d=Math.sqrt(dx*dx+dy*dy),th=(BAYER[(y&3)*4+(x&3)]+.5)/16;
          let on=false,col=ray;
          if((1-d/R)*grow>th*.85&&d>26+th*12&&(Math.floor((Math.atan2(dy,dx)/6.2832+1+rot)*N)&1))on=true;   // alternate wedges, fading out with a dither; none right behind the letter so it stays readable
          if(r1>=0&&Math.abs(d-r1)<2&&f1>th){on=true;col=GL;}
          if(r2>=0&&Math.abs(d-r2)<2&&f2>th){on=true;col=GL;}
          if(on){const i=(y*W+x)*4;D[i]=col[0];D[i+1]=col[1];D[i+2]=col[2];D[i+3]=255;}
        }
      }
      ctx.globalAlpha=1;ctx.putImageData(img,0,0);
      if(t<.12){ctx.fillStyle='rgba(255,255,255,'+(.85*(1-t/.12))+')';ctx.fillRect(0,0,W,H);}   // white flash on impact
      if(ri===0&&!still)for(let s=0;s<14;s++){ctx.fillStyle=s&1?'#7a1414':'#3a0808';ctx.fillRect((s*37+11)%W,Math.floor((t*(10+s%4*4)+s*19)%H),1,2);}   // F: dust falling
      const u=Math.min(1,t/.36),e=1-Math.pow(1-u,3);
      let sc=1+(1-e)*3.4;if(t>.36){const q=t-.36;sc=1+.14*Math.exp(-q*7)*Math.sin(q*26);}   // slams down from big, then wobbles
      let rot=(ri===1?-.2:ri===0?-.12:-.09)-(1-e)*.55,ox=0,oy=0;
      if(t>.7){if(ri>=4)oy=Math.round(Math.sin(t*3.2)*1.5);else if(ri===1)oy=2;else if(ri===0){const j=Math.floor(t*9);ox=((j*7)%3)-1;oy=((j*5)%3)-1;}}   // S/A float, D sags, F twitches
      ctx.save();ctx.imageSmoothingEnabled=false;ctx.globalAlpha=Math.min(1,t/.08);ctx.translate(cx+ox,cy+oy);ctx.rotate(rot);ctx.scale(sc,sc);ctx.drawImage(spr,-spr.width/2,-spr.height/2);
      const cyc=(t-.8)%2.2;
      if(pal.shine&&t>.8&&cyc<.6){   // a slanted shine slides across the face of A and S every couple of seconds
        const sp=-14+cyc/.6*(spr.width+28);
        tx.globalCompositeOperation='source-over';tx.clearRect(0,0,tc.width,tc.height);tx.drawImage(spr.mask,0,0);
        tx.globalCompositeOperation='source-in';tx.fillStyle=pal.shine;tx.beginPath();tx.moveTo(sp,0);tx.lineTo(sp+8,0);tx.lineTo(sp-4,tc.height);tx.lineTo(sp-12,tc.height);tx.closePath();tx.fill();
        ctx.drawImage(tc,-spr.width/2,-spr.height/2);
      }
      ctx.restore();
      ctx.fillStyle=pal.glow;
      for(let s=0;s<sparks;s++){   // twinkling four-point stars
        if(t<.5+s*.07)continue;
        const L=Math.round(Math.max(0,Math.sin(t*4.2+s*1.7))*3.4);if(L<1)continue;
        const px=Math.round(cx+SP[s][0]),py=Math.round(cy+SP[s][1]);
        ctx.fillRect(px,py,1,1);for(let q=1;q<=L;q++){ctx.fillRect(px+q,py,1,1);ctx.fillRect(px-q,py,1,1);ctx.fillRect(px,py+q,1,1);ctx.fillRect(px,py-q,1,1);}
        if(L>=3){ctx.fillRect(px+1,py+1,1,1);ctx.fillRect(px-1,py+1,1,1);ctx.fillRect(px+1,py-1,1,1);ctx.fillRect(px-1,py-1,1,1);}
      }
      requestAnimationFrame(loop);
    };
    loop();
  }
  // ---- the route map (left of the results): the whole map as thin white wall lines, and every player's path drawn over it ----
  // Each player samples their own position about once a second (the sample rate halves if a run goes very long) and sends the whole path in one go when
  // they are out of the round: 4 hex digits per point (x and z in metres, plus 2). Everybody reads everybody's path from the same stats record as the numbers.
  const COL=['#ff5a5a','#5ab4ff','#ffd35a','#7dff7a','#d38bff','#ff9a3c','#5affd8','#ff7ad1'];   // one colour per player, in lobby order
  let pts=[],stepMs=1000,lastS=-1e9,mapOn=false,mapReveal=0;
  const q8=v=>Math.max(0,Math.min(255,Math.round(v)+2));
  const addPt=()=>{
    pts.push(q8(P.x),q8(P.z));
    if(pts.length>3600){const k=[];for(let i=0;i<pts.length;i+=4)k.push(pts[i],pts[i+1]);pts=k;stepMs*=2;}   // keep every other point from now on
  };
  const hexPath=()=>{let s='';for(const v of pts)s+=(v<16?'0':'')+v.toString(16);return s;};
  const routes=()=>NET.order.map((id,k)=>{
    const v=id===me?mine:(all[id]||{}),s=typeof v.p==='string'?v.p:'',a=[];
    for(let j=0;j+3<s.length;j+=4){const x=parseInt(s.substr(j,2),16)-2,z=parseInt(s.substr(j+2,2),16)-2;if(x===x&&z===z)a.push([x,z]);}
    return{a,out:v.r==='out',done:!!v.r,col:COL[k%COL.length]};
  });
  function drawMap(reveal){   // reveal = how many samples of each path are shown so far (Infinity = all of them)
    const cv=$('rmap'),css=cv&&cv.clientWidth;if(!css)return;
    const dpr=window.devicePixelRatio||1,px=Math.round(css*dpr);
    if(cv.width!==px){cv.width=px;cv.height=px;}
    const g=cv.getContext('2d'),m=Math.round(4*dpr),S=(px-2*m)/C,oy=(px-R*S)/2;   // the map fills the width of the square and is centred up and down
    const lw=Math.max(1,Math.round(dpr)),sn=v=>Math.round(v)+(lw%2?.5:0);
    const X=u=>m+(u+.5)*S,Z=u=>oy+(u+.5)*S;   // map cell units (a cell spans c-.5 .. c+.5) to pixels
    g.clearRect(0,0,px,px);
    g.strokeStyle='#fff';g.lineWidth=lw;g.lineCap='butt';g.beginPath();   // walls: an edge wherever an open cell meets a wall (or the edge of the map)
    for(let r=0;r<R;r++)for(let c=0;c<C;c++){
      if(MAP[r][c]==='#')continue;
      for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){
        const nr=r+dr,nc=c+dc;
        if(nr>=0&&nc>=0&&nr<R&&nc<C&&MAP[nr][nc]!=='#')continue;
        if(dr){const y=sn(Z(r+dr*.5));g.moveTo(sn(X(c-.5)),y);g.lineTo(sn(X(c+.5)),y);}
        else{const x=sn(X(c+dc*.5));g.moveTo(x,sn(Z(r-.5)));g.lineTo(x,sn(Z(r+.5)));}
      }
    }
    g.stroke();
    const rs=routes();
    g.lineJoin='round';g.lineCap='round';
    for(const q of rs){
      const n=Math.min(q.a.length,Math.floor(reveal)+1);if(n<1)continue;
      g.strokeStyle=g.fillStyle=q.col;g.lineWidth=lw+1;g.beginPath();
      for(let j=0;j<n;j++){const x=X(q.a[j][0]/CELL),y=Z(q.a[j][1]/CELL);j?g.lineTo(x,y):g.moveTo(x,y);}
      g.stroke();
      const e=q.a[n-1],ex=X(e[0]/CELL),ey=Z(e[1]/CELL);
      g.lineWidth=lw;
      if(n<q.a.length||!q.done){g.beginPath();g.arc(ex,ey,1.5*dpr+1,0,Math.PI*2);g.fill();}   // still travelling (or no word on how they ended): a dot at the head
      else if(q.out){g.beginPath();g.arc(ex,ey,4*dpr,0,Math.PI*2);g.stroke();}              // made it out: a ring
      else{const k=3.5*dpr;g.beginPath();g.moveTo(ex-k,ey-k);g.lineTo(ex+k,ey+k);g.moveTo(ex+k,ey-k);g.lineTo(ex-k,ey+k);g.stroke();}   // caught: a cross
    }
    const st=rs.find(q=>q.a.length);   // where everybody started
    if(st){g.fillStyle='#fff';const k=2*dpr;g.fillRect(sn(X(st.a[0][0]/CELL))-k,sn(Z(st.a[0][1]/CELL))-k,2*k,2*k);}
  }
  function playMap(){   // fades the panel in and draws every route growing at once, as if the run were replayed in about three seconds
    const box=$('rmapbox');if(!box)return;
    box.classList.add('on');mapOn=true;
    const t0=performance.now(),DUR=3200;
    const loop=()=>{
      const p=Math.min(1,(performance.now()-t0)/DUR),mx=Math.max(1,...routes().map(q=>q.a.length-1));
      mapReveal=p<1?p*mx:Infinity;drawMap(mapReveal);
      if(p<1)requestAnimationFrame(loop);
    };
    loop();
  }
  window.addEventListener('resize',()=>{if(mapOn&&mapReveal===Infinity)drawMap(Infinity);});
  function build(){
    const rowsEl=$('rrows'),plEl=$('rplayers'),panel=$('rpanel'),letEl=$('rletter'),noteEl=$('rnote');
    rowsEl.innerHTML='';plEl.innerHTML='';plEl.classList.remove('on');letEl.className='';noteEl.textContent='';
    const vs=[],els=(NET.freeRoam?[]:['difficulty']).concat(['time','escaped','fuses fixed','times chased','scraps earned'],DIFF.bonus?['hard mode bonus']:[],['team score']).map(a=>{const r=document.createElement('div');r.className='rrow';const l=document.createElement('span');l.textContent=a;const v=document.createElement('b');r.appendChild(l);r.appendChild(v);rowsEl.appendChild(r);vs.push(v);return r;});
    const paint=()=>{   // the results appear the instant the round ends, so a teammate's last numbers may still be on their way: read everything again at every step
      const d=calc();
      (NET.freeRoam?[]:[DIFF_KEY]).concat([mmss(d.time),d.out+' / '+N,OBJ.count()+' / '+NFUSE,String(d.chases),String(d.scraps)],DIFF.bonus?[d.bonus?'+'+d.bonus:'none']:[],[Math.round(d.score)+' / 100']).forEach((t,i)=>{vs[i].textContent=t;});
      plEl.innerHTML='';
      d.rows.forEach((r,k)=>{const e=document.createElement('div');e.className='rpl'+(r.out?'':' dead');const n=document.createElement('span');n.textContent=r.name;const sw=document.createElement('i');sw.style.cssText='display:inline-block;width:10px;height:10px;margin-right:8px;background:'+COL[k%COL.length];n.insertBefore(sw,n.firstChild);const v=document.createElement('b');v.textContent=(r.out?'escaped':'caught')+' - '+r.f+(r.f===1?' fuse':' fuses');e.appendChild(n);e.appendChild(v);plEl.appendChild(e);});
      return d;
    };
    let d=paint();
    $('results').classList.add('on');
    let i=0;const step=()=>{
      d=paint();
      if(i<els.length){els[i++].classList.add('on');SFX.click();setTimeout(step,420);return;}
      if(i===els.length){i++;plEl.classList.add('on');SFX.click();setTimeout(step,900);return;}
      const free=!!NET.freeRoam;
      drawRank(letEl,free?'-':LET[d.rank],free?6:d.rank,free);
      letEl.classList.add('on');$('rback').classList.add('on');panel.classList.add('shake');setTimeout(()=>panel.classList.remove('shake'),450);
      SFX.thud(1);playMap();
      if(!free&&d.rank>=4)setTimeout(()=>SFX.powerOn(),250);else if(!free&&d.rank===0)setTimeout(()=>SFX.ping(),250);
      noteEl.textContent=free?'free roam - no rank':!d.out?'nobody made it out - automatic f':d.capped?'someone did not make it - best possible rank is '+LET[d.cap]:'';
    };
    setTimeout(step,500);
  }
  const rb=$('rback');rb.onclick=()=>location.reload();rb.addEventListener('mousedown',e=>e.stopPropagation());
  return{
    fuse(sec,got){mine.f++;mine.ft=+(mine.ft+sec).toFixed(1);mine.sc+=got;push();},   // I just fixed a fuse box in <sec> seconds and earned <got> scraps
    finish,
    tick(){   // every frame: sample my position for the route map, count the times the creature starts chasing ME, and note when I am out of the round
      if(!fin){const now=performance.now();if(now-lastS>=stepMs){lastS=now;addPt();}}
      const c=!CAUGHT&&!WON&&MP.hunted()===1;
      if(c&&!chasing){mine.ch++;push();}
      chasing=c;
      if(CAUGHT&&!fin)finish('dead');   // escaping calls finish('out') itself, before this can run
    },
    show(){if(shown)return;shown=true;if(!fin){addPt();mine.p=hexPath();push();}build();}   // the round ended without me finishing (a teammate got out): send the path so far   // the results panel is up the very moment the round ends
  };
})();

// ---------- netcode tuning ----------
const NET_HZ=30;          // sends per second: my own pose, and (host only) the creature. Was ~15 for players and 20 for the creature.
const NET_DT=1/NET_HZ;
const NET_HOLD=1;         // seconds: an unchanged pose is only re-sent this often, so standing still costs almost nothing
const INTERP_MS=65;       // other players and the creature are drawn this far in the past, so two snapshots are always there to blend between
const EXTRAP_MS=80;       // if a packet is late, a player who was moving keeps going on their last velocity for at most this long
// Snapshot buffer: every packet carries the sender's clock; the receiver estimates the clock offset (the lowest lag it has seen),
// then shows the state at "now - INTERP_MS" by blending the two snapshots around that moment. It stays smooth at any send rate,
// shrugs off network jitter, and never overshoots (the old version chased the newest packet with a slow exponential smoothing).
function SnapBuf(num,ang,tpDist,extrap){
  const q=[],cur={};let off=null;
  this.push=function(v,tMs){
    const d=performance.now()-tMs;
    off=off===null?d:Math.min(d,off+.5);              // follows the fastest packets, creeps up slowly if the route gets slower
    const p=q[q.length-1];
    if(p&&tMs<=p.t)return;                            // duplicate / out of order
    const s={t:tMs,tp:false};
    for(const k of num)s[k]=+v[k]||0;
    for(const k of ang)s[k]=+v[k]||0;
    if(p&&Math.hypot(s.x-p.x,s.z-p.z)>tpDist)s.tp=true; // a teleport: snap there instead of sliding across the map
    if(p&&tMs-p.t>NET_DT*2500){                       // the sender was quiet (unchanged poses are not resent): it stood still for the gap, so hold the old pose until just before this packet instead of sliding across the whole gap
      const h=Object.assign({},p);h.t=tMs-NET_DT*1000;h.tp=false;if(h.t>p.t)q.push(h);
    }
    q.push(s);if(q.length>20)q.shift();
  };
  this.latest=()=>q[q.length-1];
  this.sample=function(){
    const n=q.length;if(!n)return null;
    const rt=performance.now()-off-INTERP_MS,a=q[n-1];
    if(n===1){Object.assign(cur,a);return cur;}       // only one snapshot so far: nothing to blend with (used to throw and kill the whole frame loop)
    if(rt>=a.t){                                      // newest packet is older than the view time: hold, or coast a moving player briefly
      Object.assign(cur,a);
      if(extrap&&n>1&&a.m>.1&&!a.tp){const b=q[n-2],span=a.t-b.t;if(span>0&&span<250){const e=Math.min(rt-a.t,EXTRAP_MS)/span;cur.x=a.x+(a.x-b.x)*e;cur.z=a.z+(a.z-b.z)*e;}}
      return cur;
    }
    let i=n-2;while(i>0&&q[i].t>rt)i--;
    const s0=q[i],s1=q[i+1];
    let f=s1.tp?0:(rt-s0.t)/(s1.t-s0.t);f=f<0?0:f>1?1:f;
    for(const k of num)cur[k]=s0[k]+(s1[k]-s0[k])*f;
    for(const k of ang)cur[k]=s0[k]+wrapA(s1[k]-s0[k])*f;
    return cur;
  };
}

// ---------- multiplayer (firebase realtime db): everyone sends their own pose; the host runs the creature and broadcasts it ----------
const MP=(function(){
  const db=NET.db,me=NET.id,isHost=NET.isHost,base='lobbies/'+NET.lobby;
  const pr=db.ref(base+'/pos'),mr=db.ref(base+'/mon');
  const remotes={};const dead={};let deadIds=[];const exitedSet={};let exitedIds=[],nearFuse=-1,nearVent=-1,nearLocker=-1;let pingT=20,lastSt='patrol',sendT=0,monT=0,target=me,lastMode='idle',mon=null,tOff=0,lastPose='',lastPoseAt=0,lastMon='',lastMonAt=0;
  const netErr=e=>{if(netErr.s)return;netErr.s=1;console.error(e);alert('multiplayer connection problem: '+(e&&e.message||e));};
  // every "is this item event fresh?" check below uses the DATABASE's clock, not each computer's own: two PCs are easily 10+ s apart, which made every item event of the other player look old and get thrown away
  let srvOff=0;db.ref('.info/serverTimeOffset').on('value',s=>{srvOff=+s.val()||0;},()=>{});
  const srvNow=()=>Date.now()+srvOff;
  // a problem with item syncing (for example the database rules blocking the item paths) gets its own on-screen message, so it can no longer be swallowed by the single netErr alert
  const itemErr=(what,e)=>{console.error('item sync ('+what+'):',e);if(itemErr.s)return;itemErr.s=1;const d=document.createElement('div');d.style.cssText='position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:99;max-width:min(90vw,520px);padding:8px 12px;background:#000;color:#fff;font:14px Pixel,monospace;text-align:center;border:2px solid #c33;pointer-events:none';d.textContent='item sync problem ('+what+'): '+((e&&e.message)||e)+' - other players will not see your items';document.body.appendChild(d);setTimeout(()=>d.remove(),15000);};
  const myPos=pr.child(me),monBuf=new SnapBuf(['x','z'],['h'],5,false),dBuf=new SnapBuf(['x','z'],['h'],5,false);
  P.x+=(Math.max(0,NET.order.indexOf(me))-1)*1.3;
  // nametag: same look as the HUD (pixel font, white on a black box); drawn once onto a small canvas sprite
  const makeTag=name=>{
    const c=document.createElement('canvas');c.width=192;c.height=28;
    const g=c.getContext('2d'),tex=new THREE.CanvasTexture(c);
    tex.magFilter=tex.minFilter=THREE.NearestFilter;tex.generateMipmaps=false;
    const draw=()=>{
      g.clearRect(0,0,192,28);g.font='16px Pixel,monospace';g.textBaseline='middle';g.textAlign='center';
      const t=String(name).toLowerCase(),w=Math.min(192,Math.ceil(g.measureText(t).width)+16);
      g.fillStyle='#000';g.fillRect((192-w)/2,0,w,28);
      g.fillStyle='#fff';g.fillText(t,96,15);tex.needsUpdate=true;
    };
    draw();if(document.fonts&&document.fonts.load)document.fonts.load('16px Pixel').then(draw);
    const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,alphaTest:.5,fog:false}));
    sp.scale.set(192*.012,28*.012,1);sp.visible=false;scene.add(sp);return sp;
  };
  NET.order.forEach(id=>{if(id===me)return;const ch=charOf(id),cat=makeCat(0,ch.id);cat.grp.visible=false;remotes[id]={char:ch,cat,tag:makeTag((NET.names||{})[id]||'player'),seen:false,buf:new SnapBuf(['x','z','spr','m','cr','pt'],['yaw'],6,true),x:0,z:0,yaw:0,spr:0,m:0,pitch:0,cr:0};});
  const onPos=id=>s=>{
    const r=remotes[id],v=s.val();if(!r)return;
    if(!v){if(r.seen){SFX.remoteBuzz(r,false,true);scene.remove(r.cat.grp);scene.remove(r.tag);delete remotes[id];}return;}   // their pose node was removed: they left / escaped
    r.buf.push(v,v.t!=null?v.t:performance.now());
    if(!r.seen){r.seen=true;r.cat.grp.visible=true;r.tag.visible=true;}
  };
  for(const id in remotes)pr.child(id).on('value',onPos(id));   // listen to each other player only, not the whole lobby (own pose no longer echoes back)
  pr.child(me).onDisconnect().remove();
  VOICE.init({db,base,me,remotes,names:NET.names||{},gone:id=>id===me?(CAUGHT||!!exitedSet[me]||deadIds.includes(me)):(deadIds.includes(id)||!!exitedSet[id]||!remotes[id])});   // gone: caught, escaped or left = not heard (and once you are out yourself, nothing is sent)   // voice chat: needs the other players to exist
  if(!isHost&&!NET.freeRoam)mr.on('value',s=>{const v=s.val();if(!v)return;mon=v;tOff=v.t-performance.now()/1000;monBuf.push(v,v.t*1000);if(v.dx!=null){DCR.gst=v.ds||'prowl';DCR.gtid=v.dt||'';dBuf.push({x:v.dx,z:v.dz,h:v.dh},v.t*1000);}});
  // the creature AI only knows one player (P): the host runs it with P temporarily swapped to whoever it is hunting
  const asPlayer=(tg,fn)=>{
    if(tg.id===me)return fn();
    const sv={x:P.x,z:P.z,yaw:P.yaw,pitch:P.pitch};
    P.x=tg.x;P.z=tg.z;P.yaw=tg.yaw;
    try{return fn();}finally{P.x=sv.x;P.z=sv.z;P.yaw=sv.yaw;P.pitch=sv.pitch;}
  };
  const runT={};   // seconds each player has been sprinting without a real break
  const cands=()=>{const a=(dead[me]||exitedSet[me])?[]:[{id:me,x:P.x,z:P.z,yaw:P.yaw}];for(const id in remotes){const r=remotes[id],l=r.buf.latest();if(r.seen&&l&&!dead[id]&&!exitedSet[id])a.push({id,x:l.x,z:l.z,yaw:l.yaw});}return a;};
  const caughtViewAt=(dt,tx,tz)=>{
    for(const k in keys)keys[k]=false;P.vx=P.vz=0;
    P.yaw+=wrapA(Math.atan2(-(tx-P.x),-(tz-P.z))-P.yaw)*Math.min(1,dt*8);
    P.pitch+=(.15-P.pitch)*Math.min(1,dt*6);
  };
  const caughtView=dt=>caughtViewAt(dt,K.x,K.z);
  const specEl=document.getElementById('spec'),stamHud=document.getElementById('stam');
  let specId=null;
  const aliveRemotes=()=>Object.keys(remotes).filter(id=>remotes[id].seen&&!deadIds.includes(id)&&!exitedSet[id]);
  const cycle=d=>{const a=aliveRemotes();if(!a.length)return;const i=a.indexOf(specId);specId=a[(i+d+a.length)%a.length];};
  window.addEventListener('keydown',e=>{if(!CAUGHT)return;if(e.code==='Space'||e.code==='KeyE')cycle(1);else if(e.code==='KeyQ')cycle(-1);});
  window.addEventListener('mousedown',()=>{if(CAUGHT)cycle(1);});
  const wonEl=document.getElementById('won'),tmEl=document.getElementById('tm'),actEl=document.getElementById('act');
  const sbackEl=document.getElementById('sback');
  ['cback','wback','sback'].forEach(id=>{const b=document.getElementById(id);b.onclick=()=>location.reload();b.addEventListener('mousedown',e=>e.stopPropagation());});   // back to the name screen (not a spectator switch click)
  const fr=db.ref(base+'/fuses'),er=db.ref(base+'/exited');
  const onFuse=()=>{
    GAME.hud(OBJ.count(),NFUSE,OBJ.door.unlocked);
    if(OBJ.count()>=NFUSE&&!OBJ.door.unlocked){OBJ.unlock();GAME.hud(NFUSE,NFUSE,true);SFX.ping();}
    flickerLamps();
  };
  const fuseHeard={};let fFirst=true;   // fuses already fixed when the host first looks are not news
  fr.on('value',s=>{const v=s.val()||{};let ch=false;for(let i=0;i<NFUSE;i++)if(v['f'+i]){if(OBJ.flip(i))ch=true;if(!fuseHeard[i]){fuseHeard[i]=1;if(!fFirst&&isHost&&!NET.freeRoam){const f=OBJ.fuses[i];hearNoise(f.x,f.z);}}}   // fixing a fuse is loud: the creature heads for that area
    fFirst=false;if(ch)onFuse();});
  // fuse box doors are shared: each player working on a box writes fdoor/f<i>/<their id>; a door is open while anyone is on that box
  const dr=db.ref(base+'/fdoor');
  const doorWas={};let dFirst=true;   // doors already open when you joined make no sound
  dr.on('value',s=>{const v=s.val()||{};for(let i=0;i<NFUSE;i++){
    const ks=Object.keys(v['f'+i]||{}),was=doorWas[i]||[];doorWas[i]=ks;
    OBJ.cover(i,ks.length>0);
    if(dFirst||(ks.length>0)===(was.length>0))continue;   // a sound only when the door goes from shut to open or from open to shut
    const opening=ks.length>0,mine=(opening?ks:was).every(k=>k===me),f=OBJ.fuses[i];
    if(mine)SFX.fuseDoor(opening);else SFX.fuseDoor(opening,f.x,f.z);   // yours: flat. someone else's: placed at their fuse box
  }dFirst=false;});
  const vr=db.ref(base+'/vents');let vFirst=true;   // ripped vent covers are shared; covers that were already off when you joined are just gone
  const ventHeard={};
  vr.on('value',s=>{const v=s.val()||{};VENTS.entries.forEach((e,i)=>{if(v['v'+i]){if(VENT.rip(i,vFirst)&&!vFirst){const vq=cpos(e.fr,e.fc);SFX.clang(vq.x,vq.z);}if(!ventHeard[i]){ventHeard[i]=1;if(!vFirst&&isHost&&!NET.freeRoam){const q=cpos(e.fr,e.fc);hearNoise(q.x,q.z);}}}});vFirst=false;});   // ripping a vent cover off is loud
  er.on('child_added',s=>{exitedSet[s.key]=true;exitedIds=Object.keys(exitedSet);});
  const smr=db.ref(base+'/smoke');   // a smoke bomb going off: everyone grows the same cloud, and the host's creature is blinded by it too
  const onSm=s=>{if(s.key===me)return;const v=s.val();if(v&&isFinite(v.x)&&isFinite(v.z)&&Math.abs(srvNow()-(v.ts||srvNow()))<20000){SMOKE.dropRemote(s.key);SMOKE.spawn(v.x,v.z);}};   // (their bomb in flight on this screen goes off here); old leftovers (over 20 s) are ignored
  smr.on('child_added',onSm,e=>itemErr('smoke',e));smr.on('child_changed',onSm,e=>itemErr('smoke',e));
  SMOKE.send=(x,z)=>{smr.child(me).set({x:+x.toFixed(2),z:+z.toFixed(2),ts:srvNow()}).catch(e=>itemErr('smoke',e));};
  const flr=db.ref(base+'/flash');   // a flashbang going off: everyone looking at it is dazzled, and the host's creature is blinded if it is close
  const onFl=s=>{if(s.key===me)return;const v=s.val();if(v&&isFinite(v.x)&&isFinite(v.z)&&Math.abs(srvNow()-(v.ts||srvNow()))<20000){SMOKE.dropRemote(s.key);SMOKE.flashRemote(v.x,v.z);}};   // old leftovers (over 20 s) are ignored
  flr.on('child_added',onFl,e=>itemErr('flashbang',e));flr.on('child_changed',onFl,e=>itemErr('flashbang',e));
  SMOKE.sendFlash=(x,z)=>{flr.child(me).set({x:+x.toFixed(2),z:+z.toFixed(2),ts:srvNow()}).catch(e=>itemErr('flashbang',e));};
  const sxr=db.ref(base+'/itemsfx');   // a bomb being thrown: its start and heading go to everyone, and every screen flies it with the same physics (the bang itself still comes from /smoke and /flash)
  const onSx=s=>{if(s.key===me)return;const v=s.val();if(v&&['x','y','z','vx','vy','vz','ang','spin'].every(k=>typeof v[k]==='number'&&isFinite(v[k]))&&Math.abs(srvNow()-(v.ts||srvNow()))<8000)SMOKE.throwRemote(s.key,v);};   // old leftovers (over 8 s) are ignored
  sxr.on('child_added',onSx,e=>itemErr('thrown items',e));sxr.on('child_changed',onSx,e=>itemErr('thrown items',e));
  SMOKE.sendThrow=(kind,st)=>{sxr.child(me).set(Object.assign({k:kind,ts:srvNow()},st)).catch(e=>itemErr('thrown items',e));};
  const shr=db.ref(base+'/shots');   // a gun being fired: every other screen shows the gun appear in front of the shooter, and the host's creature reacts to it
  const onShot=s=>{
    if(s.key===me)return;const v=s.val();
    if(!v||!isFinite(v.x)||!isFinite(v.y)||!isFinite(v.z)||!isFinite(v.yaw)||!isFinite(v.pitch)||Math.abs(srvNow()-(v.ts||srvNow()))>20000)return;   // old leftovers (over 20 s) are ignored
    GUN.remoteShot(v,()=>{const r=remotes[s.key];return r&&r.seen?r:null;});
    if(isHost&&!NET.freeRoam)gunShot(v);
  };
  shr.on('child_added',onShot,e=>itemErr('gun',e));shr.on('child_changed',onShot,e=>itemErr('gun',e));
  GUN.send=sh=>{shr.child(me).set({x:sh.x,y:sh.y,z:sh.z,yaw:sh.yaw,pitch:sh.pitch,ts:srvNow()}).catch(e=>itemErr('gun',e));};
  const nzr=db.ref(base+'/itemnoise');   // using an item is loud: guests report it here and the host's creature hears it (unless it is already close)
  if(isHost&&!NET.freeRoam){
    const onNz=s=>{if(s.key===me)return;const v=s.val();if(v&&isFinite(v.x)&&isFinite(v.z)&&Math.abs(srvNow()-(v.ts||srvNow()))<20000)itemNoise(v.x,v.z);};   // old leftovers (over 20 s) are ignored
    nzr.on('child_added',onNz,e=>itemErr('item noise',e));nzr.on('child_changed',onNz,e=>itemErr('item noise',e));
  }
  ITEM_NOISE.send=(x,z)=>{nzr.child(me).set({x:+x.toFixed(2),z:+z.toFixed(2),ts:srvNow()}).catch(e=>itemErr('item noise',e));};
  // ---- fuse mini game: a panel of 20 switches, each with a little light. Every fuse box gets its own random 5 number code
  // (shown on the strip above the switches); the box is fixed once exactly those 5 switches are on and no other switch is.
  // Wrong switches can be flipped back off. The world keeps running while it is open (creature, ping, movement, everything);
  // leave with E / Q or just walk away, and your progress on that box is kept. Solving it flips the fuse exactly like the old E press did.
  const fpEl=document.getElementById('fpanel'),fgEl=document.getElementById('fgrid'),fcodeEl=document.getElementById('fcode'),fnEl=document.getElementById('fnote'),fcells=[],ccells=[],fstate={};
  const FSW=20,FCODE=5,FNOTE='flip the code switches on';
  let panel=-1,fpDone=0,fpRelock=false,fpT0=0;   // fpT0 = when the panel was last opened; each box also keeps the time it has been open so far (s.t)
  const fpState=i=>{ // a fresh random code (5 different numbers out of 1-20, in random order) the first time a box is opened
    if(fstate[i])return fstate[i];
    const pool=Array.from({length:FSW},(_,k)=>k+1);
    for(let k=FSW-1;k>0;k--){const j=Math.floor(Math.random()*(k+1));[pool[k],pool[j]]=[pool[j],pool[k]];}
    return fstate[i]={code:pool.slice(0,FCODE),on:Array(FSW).fill(false),t:0};
  };
  const fpWrong=s=>s.on.some((v,k)=>v&&!s.code.includes(k+1));        // a switch is on that is not part of the code
  const fpSolved=s=>s.code.every(n=>s.on[n-1])&&!fpWrong(s);
  const fpDraw=animK=>{
    const s=fstate[panel];if(!s)return;
    s.on.forEach((v,k)=>{fcells[k].classList.toggle('on',v);fzSet(k,v,k===animK);});   // only the switch just pressed animates; the rest snap
    s.code.forEach((n,j)=>{ccells[j].textContent=n;ccells[j].classList.toggle('got',s.on[n-1]);});
    if(!fpDone){const bad=fpWrong(s);fnEl.classList.toggle('bad',bad);fnEl.textContent=bad?'wrong switch on - flip it off':FNOTE;}
  };
  const fpFit=()=>{ // shrink the panel on small screens so it always fits
    if(panel<0)return;
    const w=fpEl.offsetWidth,h=fpEl.offsetHeight;
    fpEl.style.setProperty('--fps',Math.min(1,(window.innerWidth-16)/w,(window.innerHeight-16)/h).toFixed(3));
  };
  window.addEventListener('resize',fpFit);
  const fpClose=()=>{
    if(panel<0)return;
    if(!fpDone&&fstate[panel])fstate[panel].t+=performance.now()-fpT0;   // leaving and coming back does not reset the clock
    OBJ.cover(panel,false);dr.child('f'+panel+'/'+me).remove();
    panel=-1;fpEl.classList.remove('on');
    if(fpRelock&&!CAUGHT&&!WON){try{const r=canvas.requestPointerLock();if(r&&r.catch)r.catch(()=>{});}catch(_){}}   // hand mouse-look back
    fpRelock=false;
  };
  const fpOpen=i=>{
    panel=i;fpDone=0;fpState(i);fpT0=performance.now();OBJ.cover(i,true);
    {const dm=dr.child('f'+i+'/'+me);dm.set(true);dm.onDisconnect().remove();}   // tell everyone this door is open
    fpEl.classList.remove('done');fnEl.classList.remove('bad');fnEl.textContent=FNOTE;
    // the mouse has to be free to click the switches, so release the pointer lock while the panel is open
    fpRelock=document.pointerLockElement===canvas;
    if(fpRelock){try{document.exitPointerLock();}catch(_){}}
    fpDraw();fpEl.classList.add('on');fpFit();
  };
  const fpPress=k=>{
    if(panel<0||fpDone||k<0||k>=FSW)return;
    const i=panel,s=fstate[i];s.on[k]=!s.on[k];fpDraw(k);SFX.click();
    if(fpSolved(s)){
      fpDone=1;SFX.powerOn();fpEl.classList.add('done');fnEl.classList.remove('bad');
      const fsec=(s.t+performance.now()-fpT0)/1000,got=SCRAP.add(SCRAP.reward(fsec));RUN.fuse(fsec,got);   // scraps depend on how long this box took
      fnEl.textContent='fuse restored +'+got+' scraps';
      if(OBJ.flip(i))onFuse();fr.child('f'+i).set(true);
      setTimeout(()=>{if(panel===i)fpClose();},1100);
    }
  };
  const FZ=[];   // the 20 switches (their art and animation are SWITCH, above bootGame)
  const fzSet=(k,on,anim)=>SWITCH.set(FZ[k],on,anim);
  for(let k=0;k<FSW;k++){
    const z=document.createElement('div');z.className='fz';
    const b=document.createElement('button');b.type='button';b.innerHTML='<b>'+(k+1)+'</b>';
    b.addEventListener('pointerdown',e=>{e.preventDefault();fpPress(k);});
    const lt=document.createElement('i');
    z.appendChild(b);z.appendChild(lt);
    fgEl.appendChild(z);fcells.push(z);                                // grid fills column by column: 1-10 on the left, 11-20 on the right
    FZ.push(SWITCH.make(b,lt));
  }
  for(let j=0;j<FCODE;j++){const c=document.createElement('b');fcodeEl.appendChild(c);ccells.push(c);}
  window.addEventListener('keydown',e=>{
    if(CAUGHT)return;
    if(e.code==='KeyE'&&!e.repeat){
      if(panel>=0)fpClose();
      else if(nearFuse>=0){const i=nearFuse;nearFuse=-1;fpOpen(i);}
      else if(nearVent>=0){const i=nearVent;nearVent=-1;if(VENT.rip(i,false)){SFX.clang();vr.child('v'+i).set(true);}}
      else if(nearLocker>=0)LOCKERS.use(nearLocker);
      return;
    }
    if(panel<0||e.repeat)return;
    if(e.code==='KeyQ'){fpClose();return;}
  });
  const exitNow=()=>{ // you made it out: you now spectate whoever is still inside
    RUN.finish('out');exitedSet[me]=true;exitedIds=Object.keys(exitedSet);
    er.child(me).set(true);pr.child(me).remove();CAUGHT=true;actEl.classList.remove('on');
  };
  GAME.start();GAME.hud(0,NFUSE,false);
  return{
    interact(){
      if(panel>=0){const pf=OBJ.fuses[panel];if(CAUGHT||WON||OVER||Math.hypot(pf.x-P.x,pf.z-P.z)>4.5||(pf.on&&!fpDone))fpClose();}
      if(CAUGHT||WON||OVER){actEl.classList.remove('on');OBJ.fuses.forEach((f,i)=>OBJ.prompt(i,false));return;}
      const fx=-Math.sin(P.yaw),fz=-Math.cos(P.yaw);
      let msg='';nearFuse=-1;
      OBJ.fuses.forEach((f,i)=>{
        if(f.on)return;
        const dx=f.x-P.x,dz=f.z-P.z,d=Math.hypot(dx,dz);
        if(d<3&&(dx*fx+dz*fz)/d>.25)nearFuse=i;
      });
      OBJ.fuses.forEach((f,i)=>OBJ.prompt(i,i===nearFuse&&panel<0));
      nearVent=(nearFuse<0&&panel<0)?VENT.near(P.x,P.z,P.yaw):-1;
      nearLocker=(nearFuse<0&&nearVent<0&&panel<0&&!inVent(P.x,P.z))?LOCKERS.near(P.x,P.z,P.yaw):-1;
      const D=OBJ.door,dx=D.x-P.x,dz=D.z-P.z,dd=Math.hypot(dx,dz);
      if(D.unlocked){if(dd<1.6){exitNow();return;}}
      else if(dd<3.2&&(dx*fx+dz*fz)/dd>.3)msg='staff only - locked ('+OBJ.count()+'/'+NFUSE+' fuses)';
      if(!msg&&nearVent>=0)msg=VENT.inside?'press e to kick the vent cover off':'press e to rip off the vent cover';
      if(!msg&&nearLocker>=0)msg=LOCKERS.prompt(nearLocker);
      actEl.textContent=msg;actEl.classList.toggle('on',!!msg);
    },
    spectate(dt){
      stamHud.classList.remove('show');AVATAR.grp.visible=false;
      if(document.pointerLockElement){try{document.exitPointerLock();}catch(_){}}   // free the mouse for the menu button
      const a=aliveRemotes();
      if(!a.length){ // everyone is out: someone escaped = win, nobody escaped = game over
        if(!OVER&&!WON){
          specEl.classList.remove('on');sbackEl.classList.remove('on');tmEl.classList.remove('show');
          if(exitedIds.length){WON=true;document.getElementById('wontxt').textContent=exitedSet[me]?'YOU ESCAPED':'THEY ESCAPED';wonEl.classList.add('on');RUN.show();}
          else{OVER=true;caughtEl.classList.add('on');RUN.show();try{document.exitPointerLock();}catch(_){}}   // free the mouse so the menu button can be clicked
        }
        return;
      }
      if(!a.includes(specId))specId=a[0];
      const r=remotes[specId];
      P.x=r.x;P.z=r.z;P.yaw=r.yaw;
      camera.position.set(r.x,1.7+baseY(r.char,floorY(r.x,r.z),r.cr)-.75*r.cr,r.z);camera.rotation.set(r.pitch,r.yaw,0);
      if(WON){specEl.classList.remove('on');sbackEl.classList.remove('on');}
      else{sbackEl.classList.add('on');specEl.textContent='spectating '+((NET.names||{})[specId]||'player')+(a.length>1?' - click to switch':'');specEl.classList.add('on');}
    },
    hunted(){ // 0 = not chased, 1 = the creature is chasing ME, 2 = it has caught me (only the targeted player counts)
      if(NET.freeRoam)return 0;
      const st=isHost?K.st:(mon&&mon.st),tid=isHost?target:(mon&&mon.tid);
      if(tid!==me)return 0;
      return st==='caught'?2:st==='chase'?1:0;
    },
    ping(){
      if(!isHost||NET.freeRoam)return;
      const c=cands();if(!c.length)return;const tg=c[Math.floor(Math.random()*c.length)];
      target=tg.id;asPlayer(tg,pingCreature);
    },
    creature(dt,ms){
      if(NET.freeRoam){CREATURE.root.visible=false;return;} // free roam: the monster is never spawned, simulated or shown
      const t=ms/1000;
      if(isHost){
        const c=cands();
        if(!c.length)return;
        K.viewers=c;
        for(const o of c){   // sprinting for a long stretch is loud: every few seconds of it, the area you are in gets heard
          const l=o.id===me?null:remotes[o.id]&&remotes[o.id].buf.latest(),run=!charOf(o.id).flies&&(o.id===me?(P.spr>.5&&P.m>.2):!!(l&&l.spr>.5&&l.m>.2));
          if(run){runT[o.id]=(runT[o.id]||0)+dt;if(runT[o.id]>=RUN_NOISE_AFTER){runT[o.id]=0;hearNoise(o.x,o.z);}}
          else runT[o.id]=Math.max(0,(runT[o.id]||0)-dt*2);
        }
        pingT-=dt;
        if(pingT<=0){
          pingT=rw(PING_EVERY);
          if(!['chase','caught','hunt','stare'].includes(K.st)){const pg=c[Math.floor(Math.random()*c.length)];target=pg.id;asPlayer(pg,pingCreature);SFX.ping();}
        }
        let tg=['chase','caught','hunt','stare'].includes(K.st)&&c.find(o=>o.id===target);
        if(!tg){let bd=1e9;for(const o of c){const d=Math.hypot(o.x-K.x,o.z-K.z);if(d<bd){bd=d;tg=o;}}}
        target=tg.id;
        lastMode=asPlayer(tg,()=>updateCreature(dt,t))||lastMode;
        if(K.st==='caught'){
          if(tg.id===me)caughtView(dt);
          if(K.ct>1.3){            // the victim is out; everyone else keeps playing
            dead[tg.id]=true;deadIds=Object.keys(dead);
            if(tg.id===me)CAUGHT=true;
            const rest=cands();
            if(rest.length)asPlayer(rest[0],vanish);else K.st='patrol';
          }
        }
        return;
      }
      if(!mon){CREATURE.root.visible=false;return;}
      const c=monBuf.sample();if(c){K.x=c.x;K.z=c.z;K.h=c.h;}
      if(mon.st==='hunt'&&lastSt!=='hunt')SFX.ping();lastSt=mon.st;   // the host's ping: everyone hears it
      K.st=mon.st==='stare2'?'stare':mon.st;K.sl=mon.st==='stare2'?1:0;
      deadIds=mon.dead?mon.dead.split(','):[];
      if(K.st==='caught'&&mon.tid===me)caughtView(dt);
      if(deadIds.includes(me))CAUGHT=true;
      CREATURE.root.visible=!WON;
      CREATURE.root.position.set(K.x,floorY(K.x,K.z),K.z);CREATURE.root.rotation.y=K.h;
      CREATURE.setMode(mon.mode);CREATURE.setYaw(wrapA(Math.atan2(P.x-K.x,P.z-K.z)-K.h));CREATURE.anim(dt,t+tOff);
    },
    duct(dt,ms){   // the duct crawler: the host simulates it and sends it along with the creature; everyone shows it
      if(NET.freeRoam||!DUCT_OK)return;
      if(isHost){
        if(!DCR.on)return;
        const L=cands().map(o=>{const r=o.id===me?P:remotes[o.id];return{id:o.id,x:o.x,z:o.z,r:ductLoud(o.x,o.z,+r.m||0,+r.spr||0,+r.cr||0,charOf(o.id))};});
        const out=ductAI(dt,L);
        if(out){dead[out]=true;deadIds=Object.keys(dead);if(out===me)CAUGHT=true;}   // the victim is out; everyone else keeps playing
      }else{
        const s=dBuf.sample();if(!s){if(DCM)DCM.show(false);return;}
        DCR.x=s.x;DCR.z=s.z;DCR.h=s.h;DCR.st=DCR.gst;DCR.tid=DCR.gtid;
      }
      if(DCR.st==='caught'&&DCR.tid===me&&!CAUGHT)caughtViewAt(dt,DCR.x,DCR.z);
      ductShow(dt,DCR.x,DCR.z,DCR.h,DCR.st);
    },
    update(dt){
      sendT-=dt;
      if(sendT<=0&&!CAUGHT){
        sendT=Math.max(0,sendT+NET_DT);                                  // carry the remainder so the average rate stays at NET_HZ
        const o={x:+P.x.toFixed(2),z:+P.z.toFixed(2),yaw:+P.yaw.toFixed(3),spr:+P.spr.toFixed(2),m:+P.m.toFixed(2),cr:+P.cr.toFixed(2),pt:+P.pitch.toFixed(2)};
        const key=o.x+','+o.z+','+o.yaw+','+o.spr+','+o.m+','+o.cr+','+o.pt,now=performance.now();
        if(key!==lastPose||now-lastPoseAt>NET_HOLD*1000){lastPose=key;lastPoseAt=now;o.t=Math.round(now);myPos.set(o).catch(netErr);}   // nothing changed = nothing sent
      }
      if(isHost&&!NET.freeRoam){
        monT-=dt;
        if(monT<=0){
          monT=Math.max(0,monT+NET_DT);
          const o={x:+K.x.toFixed(2),z:+K.z.toFixed(2),h:+K.h.toFixed(3),st:(K.st==='stare'&&K.sl?'stare2':K.st),mode:lastMode,dead:deadIds.join(','),tid:target};
          if(DCR.on){o.dx=+DCR.x.toFixed(2);o.dz=+DCR.z.toFixed(2);o.dh=+DCR.h.toFixed(3);o.ds=DCR.st;o.dt=DCR.tid||'';}   // the duct crawler rides along with the creature's data
          const key=o.x+','+o.z+','+o.h+','+o.st+','+o.mode+','+o.dead+','+o.tid+','+o.dx+','+o.dz+','+o.dh+','+o.ds+','+o.dt,now=performance.now();
          if(key!==lastMon||now-lastMonAt>NET_HOLD*1000){lastMon=key;lastMonAt=now;o.t=now/1000;mr.set(o).catch(netErr);}
        }
      }
      for(const id in remotes){
        const r=remotes[id];if(!r.seen)continue;
        const alive=!deadIds.includes(id)&&!exitedSet[id]&&!(CAUGHT&&id===specId);r.cat.grp.visible=alive;r.tag.visible=alive;
        const c=r.buf.sample();if(c){r.x=c.x;r.z=c.z;r.yaw=c.yaw;r.pitch=c.pt;r.spr=c.spr;r.m=c.m;r.cr=c.cr;}
        r.fy=floorY(r.x,r.z);r.cat.update(dt,r);r.tag.position.set(r.x,(r.char.flies?2.9-.8*r.cr:2.7-.6*r.cr)+baseY(r.char,r.fy,r.cr),r.z);WATER.remote(r);if(alive)SFX.remoteStep(r);SFX.remoteBuzz(r,alive);
      }
      VOICE.tick(dt);
    }
  };
})();

// ---------- pause menu (esc): an overlay with one 'back to menu' button. The game is live and online, so it keeps running underneath ----------
const pauseEl=document.getElementById('pause');
let PAUSED=false,pausedAt=0,wasLocked=false;
const pauseBlocked=()=>WON||document.getElementById('results').classList.contains('on');   // those screens already have their own back button
const setPause=on=>{
  if(on===PAUSED||(on&&pauseBlocked()))return;
  PAUSED=on;pausedAt=performance.now();pauseEl.classList.toggle('on',on);
  if(on){
    for(const k in keys)keys[k]=false;drag=false;   // let go of every held key so you do not keep walking
    if(document.pointerLockElement){try{document.exitPointerLock();}catch(_){}}
  }else if(!CAUGHT&&!WON&&!OVER&&!document.getElementById('fpanel').classList.contains('on')){
    try{const r=canvas.requestPointerLock();if(r&&r.catch)r.catch(()=>{});}catch(_){}   // hand mouse-look back (if the browser refuses, a click does it)
  }
};
// capture phase, so while paused the game never sees a key press; only esc gets through, to resume
window.addEventListener('keydown',e=>{
  if(!PAUSED){if(e.code==='Escape'&&!e.repeat)setPause(true);return;}
  e.stopImmediatePropagation();e.preventDefault();
  if(e.code==='Escape'&&!e.repeat&&performance.now()-pausedAt>250)setPause(false);
},true);
// esc while the mouse is captured only releases the mouse (no key event), so a lost pointer lock opens the menu too, unless the game released it itself
document.addEventListener('pointerlockchange',()=>{
  const locked=document.pointerLockElement===canvas;
  if(wasLocked&&!locked&&!PAUSED&&!CAUGHT&&!WON&&!OVER&&!document.getElementById('fpanel').classList.contains('on'))setPause(true);
  wasLocked=locked;
});
{const pb=document.getElementById('pauseBack');pb.onclick=()=>location.reload();pb.addEventListener('mousedown',e=>e.stopPropagation());}   // back to the name/lobby screen, like the other back buttons

// ---------- loop ----------
function resize(){
  const w=window.innerWidth,h=window.innerHeight,pr=Math.min(window.devicePixelRatio||1,2);
  const sc=Math.max(2,Math.round(h/pixRows())),lw=Math.ceil(w/sc),lh=Math.ceil(h/sc); // ~180 rows of chunky pixels by default (see the pixelation setting), each an exact block
  renderer.setPixelRatio(pr);renderer.setSize(w,h,false);
  POST.setSize(lw,lh,sc*pr);
  CREATURE.U.res.value.set(lw,lh);                    // the creature's vertex snapping lands on the same pixel grid
  camera.aspect=w/h;camera.updateProjectionMatrix();
  MIRROR.resize(lw*2,lh*2);
}
window.addEventListener('resize',resize);resize();

// ---------- sight vignette: fades in whenever the creature is on screen with a clear line to it, chasing or not ----------
const SEE_RANGE=30,seeEl=document.getElementById('seefx'),seeV=new THREE.Vector3();let seeA=0;
function updateSightFx(dt){
  let tgt=0;
  if(!NET.freeRoam&&!WON&&!CAUGHT&&CREATURE.root.visible){
    const cx=CREATURE.root.position.x,cz=CREATURE.root.position.z,d=Math.hypot(cx-P.x,cz-P.z);
    if(d<SEE_RANGE){
      camera.updateMatrixWorld();
      seeV.set(cx,1.4,cz).project(camera);                       // chest height, in screen space
      if(seeV.z<1&&Math.abs(seeV.x)<1.1&&Math.abs(seeV.y)<1.2&&los(P.x,P.z,cx,cz)&&!SMOKE.blocks(P.x,P.z,cx,cz))
        tgt=.65+.35*(1-d/SEE_RANGE);                             // stronger the closer it is
    }
  }
  seeA+=(tgt-seeA)*Math.min(1,dt*(tgt>seeA?5:1.5));              // quick fade in, slower fade out
  seeEl.style.opacity=seeA<.005?'0':seeA.toFixed(3);
}

// ---------- heart rate HUD: a hospital-style ECG trace plus the bpm. Steady at rest, up a little when sprinting, very high while the creature is chasing you ----------
const HR_REST=72,heartEl=document.getElementById('heart'),hrNum=document.getElementById('hrn');
let hr=HR_REST,hrEx=0,hrShown=-1,hrHigh=false,hrHidden=false;   // hrEx = built-up exertion 0..1: fills while sprinting, drains slowly
// the trace: a write cursor sweeps left to right, overwriting the oldest columns and leaving a short gap ahead of it, like a real monitor
const ECG_W=88,ECG_H=22,ECG_BASE=15,ECG_SPEED=44,ECG_GAP=7,ecgC=document.getElementById('ecg'),ecgCtx=ecgC.getContext('2d');
const ecgLo=new Uint8Array(ECG_W).fill(ECG_BASE),ecgHi=new Uint8Array(ECG_W).fill(ECG_BASE);
let ecgX=0,ecgAcc=0,ecgPh=0;
const ecgBump=(f,c,w,a)=>a*Math.exp(-(((f-c)/w)**2));
const ecgWave=f=>ecgBump(f,.12,.03,2)+ecgBump(f,.205,.008,-2.5)+ecgBump(f,.235,.012,12)+ecgBump(f,.27,.011,-4)+ecgBump(f,.45,.05,4);   // P, Q, R, S, T (pixels above the baseline, f = 0..1 through one beat)
function ecgStep(){ // write one column; the faster the heart, the more of a beat one column covers
  const span=hr/60/ECG_SPEED;let lo=ECG_H-1,hi=0;
  for(let k=0;k<6;k++){ // sample across the column so a narrow spike is never skipped at high rates
    const y=Math.max(0,Math.min(ECG_H-1,Math.round(ECG_BASE-ecgWave((ecgPh+span*k/5)%1))));
    if(y<lo)lo=y;if(y>hi)hi=y;
  }
  ecgPh=(ecgPh+span)%1;ecgLo[ecgX]=lo;ecgHi[ecgX]=hi;ecgX=(ecgX+1)%ECG_W;
}
function ecgDraw(red){
  ecgCtx.clearRect(0,0,ECG_W,ECG_H);
  const head=(ecgX-1+ECG_W)%ECG_W;
  for(let x=0;x<ECG_W;x++){
    if((x-ecgX+ECG_W)%ECG_W<ECG_GAP)continue;                       // the gap just ahead of the cursor
    ecgCtx.globalAlpha=1-.6*((head-x+ECG_W)%ECG_W)/ECG_W;           // older parts of the trace fade
    ecgCtx.fillStyle=x===head?'#fff':(red?'#e03030':'#d6d6d6');
    ecgCtx.fillRect(x,ecgLo[x],1,ecgHi[x]-ecgLo[x]+1);
  }
  ecgCtx.globalAlpha=1;
}
function updateHeart(dt,ms){
  const hide=CAUGHT||WON;                                           // spectating / escaped: no heart rate
  if(hide!==hrHidden){hrHidden=hide;heartEl.classList.toggle('off',hide);}
  if(hide)return;
  const lvl=MP.hunted();
  hrEx=Math.max(0,Math.min(1,hrEx+dt*P.spr/4-dt*(1-P.spr)/20));    // exertion builds over ~4s of sprinting and drains over ~20s
  let tgt=HR_REST+Math.sin(ms/2300)*1.2+6*P.m+40*hrEx+45*seeA;      // rest ~72, walking ~78, a full sprint builds towards ~112, and seeing the creature (seeA, same value as the vignette) adds up to ~45
  if(lvl===1)tgt=172+P.spr*12+(P.tired?10:0);                       // being chased: 170-185
  else if(lvl===2)tgt=196;                                          // caught
  hr+=(tgt-hr)*Math.min(1,dt*(tgt>hr?(lvl?2.2:.7+.9*Math.min(1,seeA/.65)):.15));   // chase spikes fast, sighting is quick, exercise climbs slowly; recovery is slow
  ecgAcc+=dt*ECG_SPEED;while(ecgAcc>=1){ecgAcc-=1;ecgStep();}
  const n=Math.round(hr);
  if(n!==hrShown){hrShown=n;hrNum.textContent=n;}
  const hi=hr>=130;
  if(hi!==hrHigh){hrHigh=hi;heartEl.classList.toggle('high',hi);}
  ecgDraw(hi);
}

let last=0;
function frameInner(ms){
  const raw=(ms-last)/1000,dt=Math.min(.05,raw);last=ms;
  GAME.update(raw<1?raw:0); // real time, but a hidden tab does not count
  if(WON||CAUGHT)for(const k in keys)keys[k]=false;
  MP.creature(dt,ms);MP.duct(dt,ms);
  chaseFx(dt);
  if(CAUGHT)MP.spectate(dt);else updatePlayer(dt);
  updateSightFx(dt);
  SMOKE.update(dt);GUN.update(dt);
  updateHeart(dt,ms);
  AVATAR.update(dt,P);
  MP.interact();OBJ.tick(ms);VENT.tick(dt);LOCKERS.tick(dt);
  MP.update(dt);RUN.tick();
  WATER.tick(dt);WATER.walk();
  SFX.update(dt);
  for(const l of lights){
    if(l.flick&&ms>l.next){
      l.val=Math.random()<.45?.1+Math.random()*.4:1;
      l.next=ms+(l.val<1?40+Math.random()*120:700+Math.random()*3500);
    }
    l.L.intensity=l.base*l.val;
    l.fm.color.setRGB(l.val,FIXG*l.val,FIXB*l.val);l.sp.material.opacity=.5*l.val;
  }
  MIRROR.render();
  POST.render();
}
function frame(ms){requestAnimationFrame(frame);try{frameInner(ms);}catch(e){if(!frame.err){frame.err=1;console.error('frame error',e);}}}   // schedule first, so one exception can never freeze the game for good
requestAnimationFrame(frame);
}
