// ---------- the fly as a 3D model (from fly_model.html): the same low-poly, flat-shaded, white-outlined fly as the sprite, with a pose for each row of the old sprite sheet ----------
// hover (idle), fly (walk), zoom (sprint), sit (crouch idle) and crawl (crouch walk), blended smoothly. It is built at the sprite's own scale (K), so it is exactly as big as the sprite was. Defined up here, before any makeCat() call can happen.
export const FLY3D=(function(){
// ================= THE MODEL =================
// Measured in sprite pixels from the first hover frame of the fly sheet. K turns them into game metres.
// Faces -z like the sprite in game. FLOOR is the frame row of the feet when the fly has landed (sit / crawl rows),
// so the hover pose sits a few pixels above y = 0, just like in the sprite sheet.
const K=.022, FLOOR=117.5, EDGE=1.8;
const WHITE=176/255;

// left eye, copied pixel for pixel from the sprite (x 42..63, y 49..71). The right eye is its mirror.
const EYE=[".........######.......", ".......##########.....", "......#####..#####....", ".....####......####...", "....####........###...", "..#####..........###..", "..####............##..", ".#.##.............###.", ".####.............###.", ".####..............##.", ".###...............##.", ".###...............##.", ".###..............###.", ".####.............###.", ".####.............##..", "..###............###..", "..####..........####..", "...####........####...", "...#####......####....", "....######..#####.....", ".....###########......", "........######........"];
// the blink frame of the sheet swaps the rings for two flat bars
const BAR=['##############','##############'];

const pt=(dx,py,z)=>[-dx*K,(FLOOR-py)*K,z*K];
const sub=(a,b)=>a.map((x,i)=>x-b[i]), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const nrm=v=>{const l=Math.hypot(...v)||1;return v.map(x=>x/l);};
const normal=(a,b,c)=>nrm(cross(sub(b,a),sub(c,a)));
// make every triangle face away from the part's middle (all the parts are convex)
const orient=(T,c)=>T.map(t=>{const n=normal(...t),m=[0,1,2].map(i=>(t[0][i]+t[1][i]+t[2][i])/3-c[i]);return n[0]*m[0]+n[1]*m[1]+n[2]*m[2]<0?[t[0],t[2],t[1]]:t;});

// a rounded, squarish ball with few sides (E=1 makes a plain ellipsoid)
function ball(dx,py,z,rx,ry,rz,E=.8){
  const SEG=10, ST=6, c=pt(dx,py,z), T=[];
  const sq=v=>Math.sign(v)*Math.pow(Math.abs(v)<1e-9?0:Math.abs(v),E);
  const v=(i,j)=>{const a=j/ST*Math.PI-Math.PI/2, b=i/SEG*Math.PI*2;
    return[c[0]+sq(Math.cos(a)*Math.sin(b))*rx*K, c[1]+sq(Math.sin(a))*ry*K, c[2]+sq(Math.cos(a)*Math.cos(b))*rz*K];};
  for(let j=0;j<ST;j++)for(let i=0;i<SEG;i++){
    if(j>0)T.push([v(i,j),v(i+1,j),v(i+1,j+1)]);
    if(j<ST-1)T.push([v(i,j),v(i+1,j+1),v(i,j+1)]);
    else T.push([v(i,j),v(i+1,j),v(i,j+1)]);
    if(j===0)T.push([v(i,0),v(i+1,1),v(i,1)]);
  }
  return orient(T,c);
}

// the head: a wide oval with a perfectly flat front (so the pixel eyes sit on it cleanly) and a rounded back
function slab(cy,rx,ry,F){
  const N=20, R=[[1,-F],[1,-F*.2],[.96,F*.35],[.8,F*.75],[.5,F]], T=[];
  const L=R.map(([f,z])=>Array.from({length:N},(_,i)=>{const t=i/N*Math.PI*2;return pt(Math.sin(t)*rx*f,cy+Math.cos(t)*ry*f,z);}));
  const cf=pt(0,cy,-F), cb=pt(0,cy,F*1.1);
  for(let i=0;i<N;i++){const j=(i+1)%N;
    T.push([cf,L[0][i],L[0][j]],[cb,L[4][i],L[4][j]]);
    for(let k=0;k<4;k++)T.push([L[k][i],L[k][j],L[k+1][j]],[L[k][i],L[k+1][j],L[k+1][i]]);}
  return orient(T,pt(0,cy,0));
}

// a leg: a box with its edges and corners cut off, like the little octagon blobs in the sprite
function paw(dx,py,z,H,cut){
  const h=[H,H,H], c=pt(dx,py,z), T=[];
  const v=(s,axis)=>[0,1,2].map(i=>c[i]+s[i]*(h[i]-(i===axis?0:cut))*K);
  const add=(a,b,d)=>{const n=normal(a,b,d), m=[0,1,2].map(i=>(a[i]+b[i]+d[i])/3-c[i]);
    T.push(n[0]*m[0]+n[1]*m[1]+n[2]*m[2]>0?[a,b,d]:[a,d,b]);};
  const quad=(a,b,d,e)=>{add(a,b,d);add(a,d,e);};
  const S=[-1,1];
  for(let a=0;a<3;a++){
    const u=(a+1)%3, w=(a+2)%3, sg=(x,y,z2)=>{const s=[0,0,0];s[a]=x;s[u]=y;s[w]=z2;return s;};
    for(const s of S)quad(v(sg(s,-1,-1),a),v(sg(s,1,-1),a),v(sg(s,1,1),a),v(sg(s,-1,1),a));
    for(const s of S)for(const t of S)quad(v(sg(-1,s,t),u),v(sg(1,s,t),u),v(sg(1,s,t),w),v(sg(-1,s,t),w));
  }
  for(const x of S)for(const y of S)for(const z2 of S)add(v([x,y,z2],0),v([x,y,z2],1),v([x,y,z2],2));
  return T;
}

// a thin square rod, used for the white antenna stalks and wing veins (drawn white, no outline of its own)
function rod(a,b,r){
  const d=nrm(sub(b,a)), u=nrm(cross(d,Math.abs(d[2])>.9?[1,0,0]:[0,0,1])), v=cross(d,u), q=[[1,1],[-1,1],[-1,-1],[1,-1]], T=[];
  const E=p=>q.map(([s,t])=>[0,1,2].map(i=>p[i]+(u[i]*s+v[i]*t)*r)), A=E(a), B=E(b);
  for(let i=0;i<4;i++){const j=(i+1)%4;T.push([A[i],A[j],B[j]],[A[i],B[j],B[i]]);}
  T.push([A[0],A[1],A[2]],[A[0],A[2],A[3]],[B[0],B[1],B[2]],[B[0],B[2],B[3]]);
  return orient(T,a.map((x,i)=>(x+b[i])/2));
}

// each part is its own piece; k says how the animation moves it. s = +1 on the screen-right side from the front.
const PARTS=[];
const add=(id,T,o)=>PARTS.push(Object.assign({id,T},o));
add('head',slab(59.8,20.4,14.8,13),{k:'head'});
add('body',ball(0,88,0,10,9.2,9.5),{k:'body'});
[[0,18,85.5,-4],[1,17.5,96.5,1],[2,6,104,6]].forEach(([row,x,y,z])=>[-1,1].forEach(s=>
  add('leg'+row+s,paw(s*x,y,z,3.3,1.5),{k:'leg',row,s,pv:pt(s*8,88,0)})));
for(const s of[-1,1]){
  // wings: one pair of flat leaves in the same plane as in the sprite, hinged at the thorax
  for(const[u,sx,py,z,L,W]of[[1,9,80,3,32,13]]){
    const vein=[-1.55,1.55].flatMap(dz=>rod(pt(s*(sx+3),py,z+dz),pt(s*(sx+L-5),py,z+dz),.4*K));
    add('wing'+s,ball(s*(sx+L/2),py,z,L/2,W/2,1.6,1),{k:'wing',u,s,pv:pt(s*sx,py,z),white:vein});
  }
  // antennae: a white stalk and a little ringed ball on the end
  add('ant'+s,ball(s*14.5,33.5,0,1.7,1.7,1.7,1),{k:'ant',s,pv:pt(s*10,46,0),white:rod(pt(s*10,46,0),pt(s*13.8,35.5,0),.8*K)});
}

// the white outline: a slightly bigger copy of each part, drawn inside out
function outline(T){
  const key=p=>p.map(x=>x.toFixed(4)).join(), N={};
  const F=T.map(t=>normal(...t));
  T.forEach((t,f)=>t.forEach((p,i)=>{
    const a=t[(i+1)%3], b=t[(i+2)%3];
    const u=a.map((x,k)=>x-p[k]), v=b.map((x,k)=>x-p[k]);
    const ang=Math.acos(Math.max(-1,Math.min(1,(u[0]*v[0]+u[1]*v[1]+u[2]*v[2])/(Math.hypot(...u)*Math.hypot(...v)||1))));
    const e=N[key(p)]||(N[key(p)]={n:[0,0,0],faces:[]});
    F[f].forEach((x,k)=>e.n[k]+=x*ang); e.faces.push(F[f]);
  }));
  for(const k in N){
    const e=N[k], l=Math.hypot(...e.n)||1; e.n=e.n.map(x=>x/l);
    let d=0; for(const f of e.faces)d+=f[0]*e.n[0]+f[1]*e.n[1]+f[2]*e.n[2];
    e.s=EDGE*K/Math.max(.45,d/e.faces.length);
  }
  return T.map(t=>t.map(p=>{const e=N[key(p)];return p.map((x,k)=>x+e.n[k]*e.s);}));
}

// eye pixels, laid flat just in front of the face (they move with the head)
const rev=r=>r.map(s=>[...s].reverse().join(''));
function decal(list){
  const T=[], Z=-13.3;
  for(const[rows,x0,y0]of list)rows.forEach((row,j)=>{
    for(const m of row.matchAll(/#+/g)){
      const a=x0+m.index, b=a+m[0].length, y=y0+j;
      const p=pt(a,y,Z), q=pt(b,y,Z), r=pt(b,y+1,Z), s=pt(a,y+1,Z);
      T.push([p,q,r],[p,r,s]);
    }
  });
  return T;
}
const EYES_OPEN=decal([[EYE,-22,49],[rev(EYE),0,49]]), EYES_SHUT=decal([[BAR,-18,59],[BAR,4,59]]);

const KEYS=['lift','lean','wu','su','amp','freq','leg','gait','ant','hd','bob','land'];
const POSES=[
 [0,   .02, 50, 0,  14, 4.5, .1, 0, .1,  0,   1.2, 0],   // hover: wings raised and flapping
 [0,   .30, 42, .1, 18, 6,   .55,0, .4,  0,   1,   0],   // fly: leaning into it, legs trailing
 [0,   .55, 15, .3, 30, 8.5, 1,  0, .8,  0,   .5,  0],   // zoom: a big, fast flap that sweeps from up to flat, swept back
 [-9.5,0,   -5, 0,  3,  1.4, 0,  0, 0,   2,   .5,  1],   // sit: landed, wings resting out to the sides
 [-9.5,.05, -8, 0,  4,  2,   0,  1, .15, 1.5, 0,   1]    // crawl: landed, stepping tripod-style
].map(a=>Object.fromEntries(KEYS.map((k,i)=>[k,a[i]])));

const mul=(a,b)=>{const r=[];for(let c=0;c<4;c++)for(let i=0;i<4;i++)r[c*4+i]=a[i]*b[c*4]+a[4+i]*b[c*4+1]+a[8+i]*b[c*4+2]+a[12+i]*b[c*4+3];return r;};
const tr=(x,y,z)=>[1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1];
const rx=a=>{const c=Math.cos(a),s=Math.sin(a);return[1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1];};
const ry=a=>{const c=Math.cos(a),s=Math.sin(a);return[c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1];};
const rz=a=>{const c=Math.cos(a),s=Math.sin(a);return[c,s,0,0,-s,c,0,0,0,0,1,0,0,0,0,1];};
const pv=(p,R)=>mul(tr(...p),mul(R,tr(-p[0],-p[1],-p[2])));   // rotate around a point
const D2R=Math.PI/180;
const REST=[[18,85.5,-4],[17.5,96.5,1],[6,104,6]];   // each leg pair while flying: x, y, z
const LAND=[[9,-6],[20,-4],[14,8]], LY=112.4;       // and where its foot stands once landed: x, z (LY = leg height with the sole on the floor)

// ---- the game side: shared meshes built once, then one animated rig per fly ----
const TAU=Math.PI*2,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
let G=null;
function build(){
  if(G)return G;
  // the white outline is a bigger copy of each part drawn inside out; 0xb0b0b0 is the same tint the sprite had (and the cat's outline)
  const mEdge=new THREE.MeshBasicMaterial({color:0xb0b0b0,side:THREE.BackSide});
  const mWhite=new THREE.MeshBasicMaterial({color:0xb0b0b0,side:THREE.DoubleSide});                      // wing veins and antenna stalks: plain white, no outline of their own
  const mEye=new THREE.MeshBasicMaterial({color:0xb0b0b0,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-8});   // depth bias so the eyes never z-fight the face
  const geo=T=>{   // triangles -> geometry (flat normals, so the facet shading can follow the parts as they move)
    const pos=new Float32Array(T.length*9),nor=new Float32Array(T.length*9);
    T.forEach((t,i)=>{const n=normal(...t);t.forEach((p,j)=>{const k=i*9+j*3;pos[k]=p[0];pos[k+1]=p[1];pos[k+2]=p[2];nor[k]=n[0];nor[k+1]=n[1];nor[k+2]=n[2];});});
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));
    return g;
  };
  G={mEdge,mWhite,mEye,parts:PARTS.map(p=>({id:p.id,k:p.k,lit:geo(p.T),edge:geo(outline(p.T)),white:p.white?geo(p.white):null})),eyeOpen:geo(EYES_OPEN),eyeShut:geo(EYES_SHUT)};
  return G;
}
// facet shading, the same as the viewer: each triangle is lit by two fixed lights (a main one from the front and a weaker one from behind) in the fly's own space,
// so a wing that flaps or a head that turns keeps its light as it moves. It needs one material per part, because each part has its own pose (uPose, the rotation of its matrix).
// 'color_fragment' is where vertex colours would be multiplied in, so the result is exactly what baked vertex colours would give (as on the cat), fog included.
function litMaterial(){
  const U={uPose:{value:new THREE.Matrix3()}};
  const m=new THREE.MeshBasicMaterial({color:0xffffff});
  m.onBeforeCompile=s=>{
    s.uniforms.uPose=U.uPose;
    s.vertexShader='uniform mat3 uPose;\nvarying float vFacet;\n'+s.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvec3 fw=uPose*normal;float fd=max(0.,max(dot(fw,vec3(.42,.8,-.43)),dot(fw,vec3(-.5,.6,.62))*.9));vFacet=pow(fd,1.6)*.31;');
    s.fragmentShader='varying float vFacet;\n'+s.fragmentShader.replace('#include <color_fragment>','diffuseColor.rgb*=vFacet;');
  };
  m.customProgramCacheKey=()=>'fly3dfacet';
  m.userData.pose=U.uPose.value;
  return m;
}

// the pose of every part for this moment: the same maths as the viewer's pose(), but for one fly (I) instead of globals. I.state is the sheet row to blend towards.
function solve(I,dt){
  I.t+=dt;const t=I.t,tg=POSES[I.state],k=1-Math.exp(-dt*7),c=I.cur;
  for(const n of KEYS)c[n]+=(tg[n]-c[n])*k;
  I.flap+=dt*c.freq*TAU;I.gait+=dt*c.gait*TAU*2.2;
  const flap=I.flap,gait=I.gait,bob=c.bob*Math.sin(t*6.9);
  const roll=c.gait>.01?.03*c.gait*Math.sin(gait):.03*Math.sin(t*1.3);
  const R=mul(tr(0,(c.lift+bob)*K,0),pv(pt(0,88,0),mul(ry(.04*Math.sin(t*.9)),mul(rx(-c.lean),rz(roll)))));
  const H=mul(R,mul(tr(0,-c.hd*K,0),pv(pt(0,76,0),mul(rx(.4*c.lean-c.hd*.04),rz(.04*Math.sin(t*1.7))))));
  for(const p of PARTS){
    let m=R;
    if(p.k==='head')m=H;
    else if(p.k==='wing'){
      const th=(c.wu+c.amp*Math.sin(flap))*D2R;
      m=mul(R,pv(p.pv,mul(ry(c.su*p.s),rz(-p.s*th))));
    }else if(p.k==='leg'){
      // landed, every foot goes to its own spot on the floor around the body; a flyer's legs just hang
      const [lx,lz]=LAND[p.row],[x0,y0,z0]=REST[p.row],l=c.land;
      const ph=gait+((p.row+(p.s>0?1:0))%2)*Math.PI;           // two groups of three legs take turns
      const dz=-5*c.gait*Math.cos(ph),dy=3.5*c.gait*Math.max(0,-Math.sin(ph));
      const fl=.12*Math.sin(t*9+p.row*1.9+p.s)*(1-c.gait)*(1-l);
      const place=tr(-p.s*(lx-x0)*l*K,-(LY+c.lift-y0)*l*K+dy*K,((lz-z0)*l+dz)*K);
      m=mul(R,mul(place,pv(p.pv,rx(-(c.leg+fl)))));
    }else if(p.k==='ant')m=mul(H,pv(p.pv,mul(rx(c.ant+.06*Math.sin(t*2.1+p.s)),rz(.12*Math.sin(t*2.7+p.s*2)))));
    I.m[p.id]=m;
  }
  I.shut=(t%3.7)<.13||(t%7.3)>7.15;                             // blinks: the rings swap for two flat bars
}

// builds one fly. Same interface as the sprite version: { grp, update(dt,S) } where S = {x,z,yaw,fy (height of its feet's floor),m (moving 0..1),spr (sprinting 0..1),cr (landed 0..1)}
// The model faces -z (like the sprite did) and is built at the sprite's own scale, so it is exactly as big as the sprite was.
function make(LAY,scene){
  const g=build(),grp=new THREE.Group(),node=[];
  const I={t:Math.random()*20,state:0,cur:Object.assign({},POSES[0]),flap:Math.random()*TAU,gait:0,shut:false,m:{}};
  let eyeO=null,eyeS=null;
  for(const p of g.parts){
    const h=new THREE.Group(),lm=litMaterial();h.matrixAutoUpdate=false;
    h.add(new THREE.Mesh(p.lit,lm),new THREE.Mesh(p.edge,g.mEdge));
    if(p.white)h.add(new THREE.Mesh(p.white,g.mWhite));
    if(p.id==='head'){eyeO=new THREE.Mesh(g.eyeOpen,g.mEye);eyeS=new THREE.Mesh(g.eyeShut,g.mEye);h.add(eyeO,eyeS);}   // the eyes move with the head
    grp.add(h);node.push({id:p.id,h,lm});
  }
  grp.traverse(o=>o.layers.set(LAY));
  scene.add(grp);
  const api={
    grp,
    update(dt,S,landed){
      dt=clamp(dt,0,.1);
      const cr=S.cr||0,w=S.m||0;
      // the same rule the sprite sheet followed: it keeps its airborne animation all the way down, and only sits or crawls once it has touched the floor
      I.state=cr>(landed==null?.97:landed)?(w>.2?4:3):((S.spr||0)>.5?2:(w>.2?1:0));
      solve(I,dt);
      for(const n of node){n.h.matrix.fromArray(I.m[n.id]);n.h.matrixWorldNeedsUpdate=true;n.lm.userData.pose.setFromMatrix4(n.h.matrix);}
      eyeO.visible=!I.shut;eyeS.visible=I.shut;
      grp.position.set(S.x,S.fy||0,S.z);grp.rotation.y=S.yaw;
    }
  };
  api.update(0,{x:0,z:0,yaw:0,fy:0,m:0,spr:0,cr:0});     // so it never shows for a frame in the model's unposed shape
  return api;
}
return{make};
})();
