// ---------- the pixel switch: used by the fuse panel and by the lobby menu's global / lan switch ----------
export const SWITCH=(function(){
  // pixel-art sprite sheets, drawn once on a tiny canvas and shown with hard edges (1 sprite pixel = 2 screen pixels, like the UI font).
  // Strictly black and white, flat shapes only: solid outlines, no dithering and no grey.
  // The switch sheet holds the lever at every x position (1..20), the light sheet has 4 frames: 0 off, 1 warming up, 2 and 3 lit (no burst).
  const FZ_N=20,FZ_MID=11,FZ_END_ON=19,FZ_END_OFF=2,FZ_SW=40,FZ_SH=16,FZ_KW=19,FZ_KH=12,FZ_LS=14,FZ_LF=4;
  {
    const mk=(w,h,draw)=>{
      const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
      g.fillStyle='#000';g.fillRect(0,0,w,h);g.fillStyle='#fff';
      draw((x,y)=>g.fillRect(x,y,1,1));
      return 'url('+c.toDataURL()+')';
    };
    // switch: a solid white frame around a black slot, with a chunky lever. Off = black lever with a white outline. On = solid white lever
    // with a black shadow line along its bottom and right edge.
    const swSheet=mk(FZ_SW*FZ_N,FZ_SH,W=>{
      for(let f=0;f<FZ_N;f++){
        const ox=f*FZ_SW,x0=f+1,lit=x0>=FZ_MID;
        for(let y=0;y<FZ_SH;y++)for(let x=0;x<FZ_SW;x++){
          if((x===0||x===FZ_SW-1)&&(y===0||y===FZ_SH-1))continue;                          // cut corners
          if(x===0||y===0||x===FZ_SW-1||y===FZ_SH-1)W(ox+x,y);                             // frame
        }
        for(let y=0;y<FZ_KH;y++)for(let x=0;x<FZ_KW;x++){
          if((x===0||x===FZ_KW-1)&&(y===0||y===FZ_KH-1))continue;
          const px=ox+x0+x,py=2+y;
          if(x===0||y===0||x===FZ_KW-1||y===FZ_KH-1)W(px,py);                               // lever outline
          else if(lit&&y<FZ_KH-2&&x<FZ_KW-2)W(px,py);                                       // lit lever: white face, black line left along the bottom-right
        }
      }
    });
    // light: an 8x8 pixel circle. Off = white ring, black glass. Warming = a small white core. Burst = full circle with spark pixels around it. Lit = solid white.
    const ltSheet=mk(FZ_LS*FZ_LF,FZ_LS,W=>{
      const c=FZ_LS/2,dist=(x,y)=>Math.hypot(x+.5-c,y+.5-c),inC=(x,y)=>dist(x,y)<=4.1;
      for(let f=0;f<FZ_LF;f++){
        const ox=f*FZ_LS;
        for(let y=0;y<FZ_LS;y++)for(let x=0;x<FZ_LS;x++){
          if(!inC(x,y))continue;
          const rim=!(inC(x-1,y)&&inC(x+1,y)&&inC(x,y-1)&&inC(x,y+1));
          let w;
          if(f===0)w=rim||(x===5&&y===5);
          else if(f===1)w=rim||dist(x,y)<=2.1;
          else w=true;
          if(w)W(ox+x,y);
        }
      }
    });
    const root=document.documentElement.style;root.setProperty('--sw-sheet',swSheet);root.setProperty('--lt-sheet',ltSheet);
  }
  // animation: a short stepped timeline of [lever x, light frame], one step every 16 ms (about one screen frame). The lever slides across,
  // overshoots by a pixel and settles; the light flickers on once the contact closes (warm, burst, flicker, steady) and dies down on the way off.
  const FZ_STEP=16;   // ms per animation step
  const FZ_TL_ON=[[7,0],[12,0],[17,1],[20,3],[19,3]];
  const FZ_TL_OFF=[[14,3],[9,1],[4,0],[1,0],[2,0]];
  const fzLever=(z,x0)=>{z.x=x0;z.sw.style.backgroundPosition=(-(x0-1)*FZ_SW*2)+'px 0';z.no.style.left=(x0*2)+'px';z.no.style.color=x0>=FZ_MID?'#000':'#fff';};
  const fzLight=(z,f)=>{z.lf=f;z.lt.style.backgroundPosition=(-f*FZ_LS*2)+'px 0';};
  const fzGo=(z,tl)=>{
    clearTimeout(z.t);
    let i=0,best=1e9;tl.forEach((p,j)=>{const d=Math.abs(p[0]-z.x);if(d<best){best=d;i=j;}});   // flipped mid-slide: carry on from where the lever is
    const step=()=>{const p=tl[i++];fzLever(z,p[0]);fzLight(z,p[1]);z.t=i<tl.length?setTimeout(step,FZ_STEP):0;};
    step();
  };
  const set=(z,on,anim)=>{
    if(!z||z.tg===on)return;
    z.tg=on;
    if(anim&&!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches))fzGo(z,on?FZ_TL_ON:FZ_TL_OFF);
    else{clearTimeout(z.t);z.t=0;fzLever(z,on?FZ_END_ON:FZ_END_OFF);fzLight(z,on?3:0);}
  };
  const make=(button,light)=>{const z={sw:button,no:button.firstChild,lt:light,x:FZ_END_OFF,lf:0,tg:false,t:0};fzLever(z,FZ_END_OFF);fzLight(z,0);return z;};
  return {make,set};
})();
