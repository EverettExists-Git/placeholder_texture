// ---------- procedural grimy brick texture (grayscale, hatched, grainy) ----------
export function makeTex(o){
  const S=512,c=document.createElement('canvas');c.width=c.height=S;
  const g=c.getContext('2d');
  g.fillStyle=o.grout||'#262626';g.fillRect(0,0,S,S);
  const bh=S/o.rows,bw=S/o.cols;
  for(let r=0;r<o.rows;r++){
    const off=(r%2)*bw/2*o.stagger;
    for(let k=-1;k<=o.cols;k++){
      const vy=o.vary===undefined?55:o.vary,v=o.base+Math.random()*vy-(o.vary===undefined?27:vy/2);
      g.fillStyle='rgb('+v+','+v+','+v+')';
      g.fillRect(k*bw+off+3,r*bh+3,bw-6,bh-6);
    }
  }
  // hatching strokes
  g.lineWidth=1;
  for(let i=0;i<(o.hatch===undefined?2200:o.hatch);i++){
    const x=Math.random()*S,y=Math.random()*S,l=4+Math.random()*16;
    g.strokeStyle=Math.random()<.7?'rgba(0,0,0,.22)':'rgba(255,255,255,.12)';
    g.beginPath();g.moveTo(x,y);g.lineTo(x+l,y+l*.8);g.stroke();
  }
  // water stains
  for(let i=0;i<o.stains;i++){
    const x=Math.random()*S,y=Math.random()*S*.5,l=60+Math.random()*220;
    const gr=g.createLinearGradient(0,y,0,y+l);
    gr.addColorStop(0,'rgba(0,0,0,0)');gr.addColorStop(1,'rgba(0,0,0,.35)');
    g.fillStyle=gr;g.fillRect(x,y,2+Math.random()*7,l);
  }
  if(o.grime){
    const gr=g.createLinearGradient(0,S*.55,0,S);
    gr.addColorStop(0,'rgba(0,0,0,0)');gr.addColorStop(1,'rgba(0,0,0,.65)');
    g.fillStyle=gr;g.fillRect(0,0,S,S);
  }
  // film grain baked in
  const d=g.getImageData(0,0,S,S),p=d.data;
  for(let i=0;i<p.length;i+=4){
    const n=(Math.random()-.5)*(o.grain===undefined?34:o.grain);
    p[i]+=n;p[i+1]+=n;p[i+2]+=n;
  }
  g.putImageData(d,0,0);
  let bump=null;
  if(o.tint){
    // bump relief comes from the grey brick drawing, so colouring does not flatten it
    const bc=document.createElement('canvas');bc.width=bc.height=S;bc.getContext('2d').drawImage(c,0,0);
    bump=new THREE.CanvasTexture(bc);bump.wrapS=bump.wrapT=THREE.RepeatWrapping;bump.anisotropy=4;
    const cd=g.getImageData(0,0,S,S),q=cd.data;
    for(let y=0;y<S;y++)for(let x=0;x<S;x++){
      const i=(y*S+x)*4,tn=o.tint(x/S,y/S);
      q[i]*=tn[0];q[i+1]*=tn[1];q[i+2]*=tn[2];
    }
    g.putImageData(cd,0,0);
    if(o.over)o.over(g,S);
    // fine grain again over the colour (same offset on every channel, so hues are kept)
    const gd=g.getImageData(0,0,S,S),w=gd.data;
    for(let i=0;i<w.length;i+=4){const n=(Math.random()-.5)*8;w[i]+=n;w[i+1]+=n;w[i+2]+=n;}
    g.putImageData(gd,0,0);
  }
  const t=new THREE.CanvasTexture(c);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.anisotropy=4;
  if(bump)t.bumpTex=bump;
  return t;
}
