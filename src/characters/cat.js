// ---------- the cat as a 3D model (from cat_model.html): the same low-poly, flat-shaded, white-outlined cat, animated in make() below ----------
// idle (breathing, looking around, blinking), walk, sprint (leans forward, bigger strides), crouch idle and crouch walk (sinks and squashes). Defined up here, before any makeCat() call can happen.
export const CAT3D=(function(){
// ================= THE MODEL =================
// Measurements are in sprite pixels, taken from the first idle frame. K turns them into game metres.
// The model faces -z (same as the sprite in game) and its feet stand on y = 0.
const K=.022, FLOOR=116.8, EDGE=1.8;          // EDGE = thickness of the white outline
const WHITE=176/255;                          // same 0xb0b0b0 tint the game puts on the sprite

// the eyes, copied pixel for pixel from the sprite
const EYE=[
'.......#####.......','.....#########.....','....###.....###....','...##.........##...','..##...........##..',
'.###...........###.','.##.............##.','###.............###','##...............##','##...............##',
'##...............##','##...............##','##...............##','###.............###','.##.............##.',
'.###...........###.','..##...........##..','...##.........##...','....###.....###....','.....#########.....',
'.......#####.......'];

// dx = pixels from the middle (+ is screen right from the front), py = pixels down from the top of the frame, z = depth
const pt=(dx,py,z)=>[-dx*K,(FLOOR-py)*K,z*K];

function head(){
  const F=15, M=10;
  // half outlines: valley between the ears, ear tip, then down the side to the chin
  const face=[[0,28,F],[26.8,14,2],[24.8,24,F*.65],[23.5,35,F],[22,51,F],[18.5,57,F],[9.5,62.5,F]];
  const rim =[[0,23.5,M],[28,11.5,1],[26.8,22,M*.75],[25.5,36,M],[23.8,52,M],[20,58.5,M],[10,65,M]];
  const loop=(h,s)=>h.concat(h.slice(1).reverse().map(p=>[-p[0],p[1],p[2]])).map(p=>pt(p[0],p[1],s*p[2]));
  // the back of the head is rounder than the front
  const rear=[[0,29,F],[26,15,2],[23,26,F*.7],[21,36,F],[19.5,49,F],[16,54,F*.8],[8.5,58,F*.7]];
  const rimB=[[0,23.5,M],[28,11.5,1],[26.8,22,M*.75],[25.5,36,M],[23.8,52,M*.9],[20,58.5,M*.7],[10,65,M*.55]];
  const R=[loop(face,-1),loop(rim,-1),loop(rimB,1),loop(rear,1)], n=R[0].length, T=[];
  for(let k=0;k<3;k++)for(let i=0;i<n;i++){const j=(i+1)%n;T.push([R[k][i],R[k][j],R[k+1][j]],[R[k][i],R[k+1][j],R[k+1][i]]);}
  // front and back caps. The middle of the face is perfectly flat so the pixel eyes sit on it cleanly.
  const flat=[0,3,4,5,6,7,8,9,10], ears=[[0,1,2],[0,2,3],[0,10,11],[0,11,12]];
  for(const[r,rev]of[[R[0],true],[R[3],false]]){
    const add=(a,b,c)=>T.push(rev?[a,c,b]:[a,b,c]), tri=(i,j,k)=>add(r[i],r[j],r[k]);
    if(rev)for(let i=1;i<flat.length-1;i++)tri(flat[0],flat[i],flat[i+1]);
    else{const mid=pt(0,43,F+4);flat.forEach((i,k)=>add(mid,r[i],r[flat[(k+1)%flat.length]]));}   // bulge on the back
    ears.forEach(e=>tri(...e));
  }
  return T;
}

// a rounded, squarish ball with few sides
function body(dx,py,rx,ry,rz){
  const SEG=10, ST=6, E=.8, c=pt(dx,py,0), T=[];
  const sq=v=>Math.sign(v)*Math.pow(Math.abs(v)<1e-9?0:Math.abs(v),E);
  const v=(i,j)=>{const a=j/ST*Math.PI-Math.PI/2, b=i/SEG*Math.PI*2;
    return[c[0]+sq(Math.cos(a)*Math.sin(b))*rx*K, c[1]+sq(Math.sin(a))*ry*K, c[2]+sq(Math.cos(a)*Math.cos(b))*rz*K];};
  for(let j=0;j<ST;j++)for(let i=0;i<SEG;i++){
    if(j>0)T.push([v(i,j),v(i+1,j),v(i+1,j+1)]);
    if(j<ST-1)T.push([v(i,j),v(i+1,j+1),v(i,j+1)]);
    else T.push([v(i,j),v(i+1,j),v(i,j+1)]);
    if(j===0)T.push([v(i,0),v(i+1,1),v(i,1)]);
  }
  return T;
}

// a paw: a box with its edges and corners cut off, like the octagon blobs in the sprite
function paw(dx,py,z){
  const h=[6,6.5,6.5], cut=3.3, c=pt(dx,py,z), T=[];
  const v=(s,axis)=>[0,1,2].map(i=>c[i]+s[i]*(h[i]-(i===axis?0:cut))*K);
  const add=(a,b,d)=>{const n=normal(a,b,d), m=[0,1,2].map(i=>(a[i]+b[i]+d[i])/3-c[i]);
    T.push(n[0]*m[0]+n[1]*m[1]+n[2]*m[2]>0?[a,b,d]:[a,d,b]);};
  const quad=(a,b,d,e)=>{add(a,b,d);add(a,d,e);};
  const S=[-1,1];
  for(let a=0;a<3;a++){
    const u=(a+1)%3, w=(a+2)%3, sg=(x,y,z)=>{const s=[0,0,0];s[a]=x;s[u]=y;s[w]=z;return s;};
    for(const s of S)quad(v(sg(s,-1,-1),a),v(sg(s,1,-1),a),v(sg(s,1,1),a),v(sg(s,-1,1),a));       // sides
    for(const s of S)for(const t of S)quad(v(sg(-1,s,t),u),v(sg(1,s,t),u),v(sg(1,s,t),w),v(sg(-1,s,t),w));   // edges
  }
  for(const x of S)for(const y of S)for(const z2 of S)add(v([x,y,z2],0),v([x,y,z2],1),v([x,y,z2],2));       // corners
  return T;
}

function normal(a,b,c){
  const u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]], v=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
  const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]], l=Math.hypot(...n)||1;
  return n.map(x=>x/l);
}

// each part is its own piece, ready to be moved separately when animations are added
const PARTS={
  head:head(),
  body:body(0,84.3,16,15.5,14),
  handL:paw(-26,89.5,0), handR:paw(26,89.5,0),
  footL:paw(-12,108.5,-1), footR:paw(12,108.5,-1)
};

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

// eye pixels, laid flat just in front of the face
function eyes(){
  const T=[], Z=-15.3;
  for(const[x0,y0]of[[-21,35],[3,36]])EYE.forEach((row,j)=>{
    for(const m of row.matchAll(/#+/g)){
      const a=x0+m.index, b=a+m[0].length, y=y0+j;
      const p=pt(a,y,Z), q=pt(b,y,Z), r=pt(b,y+1,Z), s=pt(a,y+1,Z);
      T.push([p,q,r],[p,r,s]);
    }
  });
  return T;
}

// ---- the game side: shared meshes and materials, built once, then one animated rig per cat ----
const TAU=Math.PI*2,clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),lerp=(a,b,t)=>a+(b-a)*t;
const BODY_TOP=99.8,BODY_RY=15.5;                // the body's bottom edge in sprite pixels, and half its height
const LIGHT=[.42,.8,-.43],RIM=[-.5,.6,.62];      // the viewer's own lights: a main one from the front and a weaker one from behind
const facet=t=>{const n=normal(...t),dot=L=>n[0]*L[0]+n[1]*L[1]+n[2]*L[2],d=Math.max(0,dot(LIGHT),dot(RIM)*.9);return Math.pow(d,1.6)*.31;};
let G=null;
function build(){
  if(G)return G;
  // flat shading is baked into vertex colours (like the viewer), so the cat needs no lights. 0xb0b0b0 is the same tint the sprite had.
  const mLit=new THREE.MeshBasicMaterial({vertexColors:true});
  const mEdge=new THREE.MeshBasicMaterial({color:0xb0b0b0,side:THREE.BackSide});                       // the white outline: a bigger copy drawn inside out
  const mEye=new THREE.MeshBasicMaterial({color:0xb0b0b0,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-8});   // depth bias so the eyes never z-fight the face
  const geo=(T,shade,o)=>{   // triangles -> geometry, moved so that o (the part's pivot) is its origin
    const pos=new Float32Array(T.length*9),col=shade?new Float32Array(T.length*9):null;
    T.forEach((t,i)=>{const c=shade?shade(t):0;t.forEach((p,j)=>{const k=i*9+j*3;pos[k]=p[0]-o[0];pos[k+1]=p[1]-o[1];pos[k+2]=p[2]-o[2];if(col)col[k]=col[k+1]=col[k+2]=c;});});
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));
    if(col)g.setAttribute('color',new THREE.BufferAttribute(col,3));
    return g;
  };
  // pivots: where each piece turns. The neck is at the bottom of the head, the rest turn about their own centres.
  const PIV={head:pt(0,64,0),body:pt(0,84.3,0),handL:pt(-26,89.5,0),handR:pt(26,89.5,0),footL:pt(-12,108.5,-1),footR:pt(12,108.5,-1)};
  const parts={};
  for(const k in PARTS)parts[k]={lit:geo(PARTS[k],facet,PIV[k]),edge:geo(outline(PARTS[k]),null,PIV[k]),at:PIV[k]};
  const EC=pt(0,46,-15.3);                       // the eyes blink about their own middle
  G={mLit,mEdge,mEye,parts,eye:geo(eyes(),null,EC),eyeAt:EC};
  return G;
}

// builds one cat. Same interface as the sprite version: { grp, update(dt,S) } where S = {x,z,yaw,fy,m (moving 0..1),spr (sprinting 0..1),cr (crouch 0..1)}
function make(LAY,scene){   // scene is passed in: it is local to bootGame(), so this top-level code cannot see it by name
  const g=build(),grp=new THREE.Group();
  const T0=(FLOOR-BODY_TOP)*K,BRY=BODY_RY*K;     // the torso turns about the bottom of the body
  const torso=new THREE.Group();torso.position.y=T0;grp.add(torso);
  const piece=(p,parent)=>{const h=new THREE.Group();h.add(new THREE.Mesh(p.lit,g.mLit),new THREE.Mesh(p.edge,g.mEdge));parent.add(h);return h;};
  const body=piece(g.parts.body,torso);
  const headG=new THREE.Group();torso.add(headG);piece(g.parts.head,headG);
  const eyeG=new THREE.Group();eyeG.position.set(g.eyeAt[0]-g.parts.head.at[0],g.eyeAt[1]-g.parts.head.at[1],g.eyeAt[2]-g.parts.head.at[2]);
  eyeG.add(new THREE.Mesh(g.eye,g.mEye));headG.add(eyeG);
  const handA=piece(g.parts.handL,torso),handB=piece(g.parts.handR,torso);    // the paws are separate pieces, not attached to the body
  const footA=piece(g.parts.footL,grp),footB=piece(g.parts.footR,grp);
  const hA=g.parts.handL.at,hB=g.parts.handR.at,fA=g.parts.footL.at,fB=g.parts.footR.at,N=g.parts.head.at;
  const neck=N[1]-T0, gap=neck-2*BRY;            // how far the neck sits above the top of the body
  grp.traverse(o=>o.layers.set(LAY));
  scene.add(grp);

  let t=Math.random()*20,phase=Math.random()*TAU,px=null,pz=0,blink=-1,nextBlink=1+Math.random()*3;
  const step=(ph,A,L)=>[-A*Math.cos(ph),L*Math.max(0,-Math.sin(ph))];     // a foot's forward/back swing and lift at this point of the cycle
  return{
    grp,
    update(dt,S){
      dt=clamp(dt,0,.1);t+=dt;
      const cr=clamp(S.cr||0,0,1),w=clamp(S.m||0,0,1),sp=clamp(S.spr||0,0,1)*w;
      // the walk cycle follows the distance actually travelled, so the paws keep pace with the ground (and stand still when you do)
      if(px===null){px=S.x;pz=S.z;}
      const d=Math.hypot(S.x-px,S.z-pz);px=S.x;pz=S.z;
      if(d<1.2)phase+=d/lerp(lerp(1.4,2.2,sp),.95,cr)*TAU;    // metres per full step cycle: longer sprinting, shorter crouched. A jump (respawn) is ignored.
      if(phase>TAU*50)phase-=TAU*50;
      const sn=Math.sin(phase),cs=Math.cos(phase),br=Math.sin(t*2.3)*(1-.5*w);   // br = breathing
      // ---- torso: bounce, sway, lean into a sprint, sink and squash when crouching ----
      const sy=(1-.42*cr)*(1+.025*br);
      const lean=.02*w+.2*sp+.1*cr, roll=(.04+.03*sp)*sn*w+.012*Math.sin(t*.9)*(1-w), twist=.07*cs*w*(1+sp);
      torso.position.y=T0-.14*cr+(.035+.05*sp-.02*cr)*sn*sn*w+.006*br;
      torso.rotation.set(-lean,twist,roll);
      body.scale.set(1+.02*br,sy,1+.02*br);body.position.y=BRY*sy;
      // ---- head: stays level against the lean, looks around when idle, nods as it walks, blinks now and then ----
      headG.position.y=2*BRY*sy+gap;
      const look=1-w;
      headG.rotation.set(lean*.85+.05*Math.sin(phase*2+.6)*w-.03*br,
        (.22*Math.sin(t*.55)+.09*Math.sin(t*1.7+1))*look-twist*.8,
        .05*Math.sin(t*.8)*look-roll*.7);
      if(blink<0){if(t>nextBlink)blink=0;}
      else{blink+=dt;const u=blink/.17;if(u>=1){blink=-1;nextBlink=t+(Math.random()<.2?.15:2+Math.random()*3.5);eyeG.scale.y=1;}else eyeG.scale.y=1-.92*Math.sin(Math.PI*u);}
      // ---- paws: feet and hands swing in opposite pairs (a trot); sprinting takes bigger, higher strides, crouching small shuffles with the paws spread and reaching forward ----
      const aF=lerp(lerp(.26,.38,sp),.12,cr)*w,lf=lerp(lerp(.10,.16,sp),.04,cr)*w,aH=aF*.55,lh=lf*.7;
      const f1=step(phase,aF,lf),f2=step(phase+Math.PI,aF,lf),h1=step(phase+Math.PI,aH,lh),h2=step(phase,aH,lh);
      footA.position.set(fA[0]+Math.sign(fA[0])*.035*cr,fA[1]+f1[1],fA[2]+f1[0]-.06*cr);
      footB.position.set(fB[0]+Math.sign(fB[0])*.035*cr,fB[1]+f2[1],fB[2]+f2[0]-.06*cr);
      const idleBob=.008*Math.sin(t*2.3+1)*(1-w);
      handA.position.set(hA[0],(hA[1]-T0)*sy+h1[1]+idleBob,hA[2]+h1[0]-.1*cr);
      handB.position.set(hB[0],(hB[1]-T0)*sy+h2[1]+idleBob,hB[2]+h2[0]-.1*cr);
      grp.position.set(S.x,S.fy||0,S.z);grp.rotation.y=S.yaw;
    }
  };
}
return{make};
})();
