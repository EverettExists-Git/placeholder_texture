// ---------- voice core: outside bootGame() so the in-game voice chat and the settings menu's preview share one synth, one set of settings and one mic analyser ----------
// Your real voice never leaves your computer. analyser() turns the mic into a few numbers (pitch, loudness, three vowel resonances, hiss), encode() applies YOUR voice settings
// (main menu > settings > voice) and writes the short line that is sent to everyone, and drive() turns such a line back into sound on a formant synth. The menu preview runs the same steps.
export const VCORE=(function(){
  const KEY='pt_voice',LEVEL=.6,VIB=.012,SEND_MS=50;
  // vocoder mode: 24 band-pass bands (edges in Hz), levels sent as 6-bit chars (A64) between DBLO..DBHI dB, 20 ms frames, 5 frames per packet, played 220 ms behind (JIT) so network jitter makes no gaps. VK = overall vocoder loudness
  const NB=16,EDG=[80,200,320,440,580,730,900,1100,1330,1600,1930,2330,2830,3450,4250,5300,6800],DBLO=-75,DBHI=-5,VK=10.8,HOP=.02,JIT=.22,A64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const DEF={pitch:0,size:0,bright:50,vib:0,breath:0,vol:100,mode:1,aec:0,real:1,robot:0,radio:0};   // mode 1 = clear vocoder, 0 = robot vocoder (flattened pitch); aec 1 = echo cancellation on (for speakers)
     // pitch in semitones, size -100 small .. 100 big, the rest in %
  const LIM={pitch:[-12,12],size:[-100,100],bright:[0,100],vib:[0,100],breath:[0,100],vol:[10,150],mode:[0,1],aec:[0,1],real:[0,1],robot:[0,100],radio:[0,100]};
  const cl=(v,lo,hi,d)=>Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d;
  const TDEF={q:60,noise:30,hiss:70},TUNE=Object.assign({},TDEF);   /* q: softness of the bands (more = wider, smoother); noise: breath mixed into voiced sound (less buzz); hiss: strength of s / f / sh */
  try{const o=JSON.parse(localStorage.getItem('pt_voice_tune')||'{}');for(const k in TDEF)if(o&&o[k]!=null)TUNE[k]=cl(+o[k],0,100,TDEF[k]);}catch(_){}
  const saveTune=()=>{try{localStorage.setItem('pt_voice_tune',JSON.stringify(TUNE));}catch(_){}},resetTune=()=>{Object.assign(TUNE,TDEF);saveTune();};
  const bandQ=()=>1.4-.9*TUNE.q/100;
  function load(){const s=Object.assign({},DEF);try{const o=JSON.parse(localStorage.getItem(KEY)||'{}');for(const k in DEF)if(o&&o[k]!=null)s[k]=cl(+o[k],LIM[k][0],LIM[k][1],DEF[k]);}catch(_){}return s;}
  function save(s){try{localStorage.setItem(KEY,JSON.stringify(s));}catch(_){}}
  const FN=1024,FW=new Float32Array(FN),FC=new Float32Array(FN/2),FS=new Float32Array(FN/2),fre=new Float32Array(FN),fim=new Float32Array(FN);let WS=0;
  for(let i=0;i<FN;i++){FW[i]=.5-.5*Math.cos(2*Math.PI*i/(FN-1));WS+=FW[i];}
  for(let i=0;i<FN/2;i++){FC[i]=Math.cos(2*Math.PI*i/FN);FS[i]=-Math.sin(2*Math.PI*i/FN);}
  function fft(){   // in-place radix-2 on fre/fim
    for(let i=1,j=0;i<FN;i++){let b=FN>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=fre[i];fre[i]=fre[j];fre[j]=t;t=fim[i];fim[i]=fim[j];fim[j]=t;}}
    for(let len=2;len<=FN;len<<=1){const h=len>>1,st=FN/len;for(let i=0;i<FN;i+=len)for(let k=0;k<h;k++){const wr=FC[k*st],wi=FS[k*st],a=i+k,b=a+h,xr=fre[b]*wr-fim[b]*wi,xi=fre[b]*wi+fim[b]*wr;fre[b]=fre[a]-xr;fim[b]=fim[a]-xi;fre[a]+=xr;fim[a]+=xi;}}
  }
  function bandPM(b,sr,sc){   // newest 1024 mic samples (x sc = scaled to the recent peak) -> mean power per bin in each of the 24 bands, and the share of energy above 3 kHz
    const o=b.length-FN;for(let i=0;i<FN;i++){fre[i]=b[o+i]*FW[i]*sc;fim[i]=0;}
    fft();
    const bh=sr/FN,out=new Float32Array(NB);let tot=0,hi=0;
    for(let k=0;k<NB;k++){const lo=Math.max(1,Math.round(EDG[k]/bh)),up=Math.min(FN/2,Math.max(lo+1,Math.round(EDG[k+1]/bh)));let e=0;for(let i=lo;i<up;i++)e+=fre[i]*fre[i]+fim[i]*fim[i];out[k]=e/(up-lo)/(WS*WS);tot+=e;if(EDG[k]>=3000)hi+=e;}
    return[out,hi/(tot||1)];
  }
  function analyser(ac){   // listens to a mic stream: analyse() -> {f:pitch (0 = unvoiced), a:talking, g:loudness 0..1, f1..f3:vowel resonances, fr/fg:hiss centre + level}
    const ma=ac.createAnalyser();ma.fftSize=4096;ma.smoothingTimeConstant=.3;
    const mbuf=new Float32Array(4096),mspec=new Float32Array(2048);
    let PH=[],pf=0,pt=0,nfl=.01,nfn=0,peak=.05,act=false,hang=0,TR=[500,1500,2500],FH=[[],[],[]],lf=0,lt=0;
  function f0(b,sr,gt){
    const L=b.length;let r=0;for(let i=L-1024;i<L;i++)r+=b[i]*b[i];r=Math.sqrt(r/1024);
    if(r<gt)return[0,r];
    const W=1024,tmin=Math.floor(sr/400),tmax=Math.floor(sr/70),o=L-W-tmax-1,d=new Float32Array(tmax+2),n=new Float32Array(tmax+2);
    for(let t=1;t<=tmax;t++){let s=0;for(let i=0;i<W;i+=2){const x=b[o+i]-b[o+i+t];s+=x*x}d[t]=s}
    let run=0;for(let t=1;t<=tmax;t++){run+=d[t];n[t]=d[t]*t/(run||1)}
    let tau=-1,mn=9,mt=-1;
    for(let t=tmin;t<tmax;t++){
      if(n[t]<mn){mn=n[t];mt=t}
      if(n[t]<.18){while(t+1<tmax&&n[t+1]<n[t])t++;tau=t;break}
    }
    if(tau<0&&mn<.32)tau=mt;
    if(tau<2||tau>=tmax)return[0,r];
    const p=n[tau-1],q=n[tau],u=n[tau+1],den=p-2*q+u,sh=den?(p-u)/(2*den):0;
    return[sr/(tau+sh),r];
  }
  function polyRoots(a){   // roots of a monic polynomial (a[0]=1), Durand-Kerner
    const n=a.length-1,zr=[],zi=[];
    for(let k=0;k<n;k++){const g=2*Math.PI*k/n+.4;zr.push(.8*Math.cos(g));zi.push(.8*Math.sin(g))}
    for(let it=0;it<80;it++){
      let md=0;
      for(let k=0;k<n;k++){
        let pr=1,pi=0;
        for(let j=1;j<=n;j++){const nr=pr*zr[k]-pi*zi[k]+a[j],ni=pr*zi[k]+pi*zr[k];pr=nr;pi=ni}
        let dr=1,di=0;
        for(let j=0;j<n;j++)if(j!==k){const xr=zr[k]-zr[j],xi=zi[k]-zi[j],nr=dr*xr-di*xi,ni=dr*xi+di*xr;dr=nr;di=ni}
        const den=dr*dr+di*di||1e-30,qr=(pr*dr+pi*di)/den,qi=(pi*dr-pr*di)/den;
        zr[k]-=qr;zi[k]-=qi;md=Math.max(md,Math.abs(qr)+Math.abs(qi));
      }
      if(md<1e-7)break;
    }
    return[zr,zi];
  }
  function lpcFormants(b,sr){   // formant candidates by linear prediction on the newest ~32 ms
    const dc=Math.max(1,Math.round(sr/11025)),fs2=sr/dc,N=Math.floor(.032*sr/dc),L=b.length,o=L-N*dc,p=2+Math.round(fs2/1000);
    const x=new Float64Array(N);
    for(let i=0;i<N;i++){let s=0;for(let k=0;k<dc;k++)s+=b[o+i*dc+k];x[i]=s/dc}
    for(let i=N-1;i>0;i--)x[i]-=.9*x[i-1];
    for(let i=0;i<N;i++)x[i]*=.54-.46*Math.cos(2*Math.PI*i/(N-1));
    const r=new Float64Array(p+1);
    for(let k=0;k<=p;k++){let s=0;for(let i=k;i<N;i++)s+=x[i]*x[i-k];r[k]=s}
    if(r[0]<1e-10)return null;
    r[0]*=1.0001;
    let a=new Float64Array(p+1);a[0]=1;let e=r[0];
    for(let i=1;i<=p;i++){
      let acc2=r[i];for(let j=1;j<i;j++)acc2+=a[j]*r[i-j];
      const k=-acc2/e,na=a.slice();for(let j=1;j<i;j++)na[j]=a[j]+k*a[i-j];na[i]=k;a=na;e*=1-k*k;if(e<=0)break;
    }
    const[zr,zi]=polyRoots(Array.from(a)),c=[];
    for(let k=0;k<zr.length;k++){
      if(zi[k]<=.01)continue;
      const mag=Math.hypot(zr[k],zi[k]),f=Math.atan2(zi[k],zr[k])*fs2/(2*Math.PI),bw=-Math.log(mag)*fs2/Math.PI;
      if(f>180&&f<fs2/2-400&&bw<450)c.push(f);
    }
    return c.sort((u,v)=>u-v);
  }
  function pickF(c){   // choose F1 to F3 from the candidates, staying close to where they were a moment ago
    const out=[0,0,0],rng=[[200,1000],[700,3000],[1600,3800]];let used=-1;
    for(let k=0;k<3;k++){
      let best=-1,bd=1e9;
      for(let i=used+1;i<c.length;i++){
        const f=c[i];if(f<rng[k][0]||f>rng[k][1]||(k>0&&out[k-1]&&f<out[k-1]+250))continue;
        const d=Math.abs(f-TR[k]);if(d<bd){bd=d;best=i}
      }
      if(best>=0){out[k]=c[best];used=best}
    }
    return out;
  }
  const med3=a=>[...a].sort((u,v)=>u-v)[a.length>>1];
  function trackFormants(c){
    if(!c||c.length<2)return;
    const o=pickF(c);
    for(let k=0;k<3;k++){
      if(!o[k])continue;
      const h=FH[k];h.push(o[k]);if(h.length>3)h.shift();
      TR[k]+=(med3(h)-TR[k])*.5;
    }
  }
  function hiss(){   // how much of the sound is high frequency hiss, and where its centre sits
    ma.getFloatFrequencyData(mspec);
    const bin=ac.sampleRate/4096,s3=Math.floor(3000/bin),top=Math.min(mspec.length-1,Math.floor(10000/bin));
    let lo=0,hi=0,cs=0;
    for(let i=Math.floor(100/bin);i<=top;i++){const p=Math.pow(10,mspec[i]/10);if(i<s3)lo+=p;else{hi+=p;cs+=p*i*bin}}
    return[hi/(lo+hi+1e-20),hi?cs/hi:5000];
  }
  function analyse(){   // one mic frame -> {f:pitch (0 = unvoiced), a:talking, g:loudness 0..1, f1..f3:vowel resonances, fr/fg:hiss centre + level}
    ma.getFloatTimeDomainData(mbuf);
    const t=performance.now(),sr=ac.sampleRate;
    let r0=0;for(let i=mbuf.length-1024;i<mbuf.length;i++)r0+=mbuf[i]*mbuf[i];r0=Math.sqrt(r0/1024);   // loudness first, so the gate follows the room instead of a fixed number
    if(nfn<10){nfn++;nfl=nfn===1?r0:Math.min(nfl,r0)}
    else if(r0<nfl)nfl+=(r0-nfl)*.2;
    else nfl+=(r0-nfl)*(r0<nfl*2.2?.01:.0004);
    nfl=Math.max(nfl,.0006);
    const on=Math.max(.004,nfl*3),off=Math.max(.003,nfl*2);   // a slightly lower gate: soft f / th / h / s no longer lose their start
    const[f0v,r]=f0(mbuf,sr,off);
    let a;
    if(r>(act?off:on)){hang=5;a=true}else if(act&&hang>0){hang--;a=true}else a=false;
    act=a;
    peak=Math.max(r,peak*.9993,.02);
    let f=f0v;
    if(f&&a){
      if(PH.length>=10){const m=[...PH].sort((u,v)=>u-v)[PH.length>>1];if(f>1.7*m&&f<2.3*m)f/=2}
      if(pf&&t-pt<120){if(f>1.8*pf&&f<2.2*pf)f/=2;else if(f>.45*pf&&f<.55*pf)f*=2}
      PH.push(f);if(PH.length>30)PH.shift();
      const w5=PH.slice(-5).sort((u,v)=>u-v);f=w5[w5.length>>1];pf=f;pt=t;
    }else if(a&&t-pt<50)f=pf;
    else f=0;
    if(!a){PH.length=0;pf=0}
    let fr=0,fg=0;
    // (no formant search and no hiss search any more: both voice types are vocoders, which only need the bands below. That was the heaviest part of the 20 ms mic step)
    let pmv=null,hr=1;const[pm0,hr0]=bandPM(mbuf,sr,1/peak);hr=hr0;if(a)pmv=pm0;   // pm0: the bands even before the gate opens (for the pre-roll)
    if(f){lf=f;lt=t;}
    const fv=a?(f||(hr<.35&&lf&&t-lt<500?lf:0)):0;   // voiced pitch that survives a frame where the pitch tracker lost it (no more dropped vowels)
    return{fv,pm:pmv,raw:pm0,loud:r>nfl*1.3,f:a?f:0,a,lv:Math.min(1,r/peak),g:Math.min(.9,.12+.8*Math.min(1,r/peak)),f1:TR[0],f2:TR[1],f3:Math.min(3600,Math.max(2000,TR[2])),fr,fg};
  }
    return{
      analyse,
      reset(){PH.length=0;pf=0;act=false;hang=0;},
      attach(stream){const hp=ac.createBiquadFilter();hp.type='highpass';hp.frequency.value=70;hp.Q.value=.7;const src=ac.createMediaStreamSource(stream);src.connect(hp);hp.connect(ma);return()=>{try{src.disconnect();hp.disconnect();}catch(_){}};}   // heard by the analyser only, never played back
    };
  }
  // your settings applied to one analysed frame -> the line that is sent (null = nothing to say). Settings at their defaults add nothing to the line.
  function encode(cur,seq,S){
    const rd=Math.round,pm=Math.pow(2,S.pitch/12),ff=Math.pow(2,-S.size/200);   // size -100..100 moves every resonance x1.41 .. x0.71
    let h=null;
    const F=cur.fv||cur.f;
    if(cur.a&&F)h=[seq,rd(cl(F*pm,50,600,0)),rd(cl(cur.f1*ff,150,1100,500)),rd(cl(cur.f2*ff,500,3500,1500)),rd(cl(cur.f3*ff,1500,4200,2500)),rd(cur.g*100),0,0];
    else if(cur.a&&cur.fr)h=[seq,0,0,0,0,0,rd(cl(cur.fr*ff,1500,8000,5000)),rd(cur.fg*100)];
    if(!h)return null;
    if(S.vib!==DEF.vib||S.bright!==DEF.bright||S.breath!==DEF.breath||S.vol!==DEF.vol)h.push(S.vib,S.bright,S.breath,S.vol);
    return h.join(',');
  }
  const noise=new WeakMap();
  function synth(ac){   // the formant synth: a buzzing saw shaped by three band-pass filters, plus hiss for s / f / sh. .out is its output
    const osc=ac.createOscillator();osc.type='sawtooth';osc.frequency.value=120;
    const lfo=ac.createOscillator();lfo.frequency.value=5;
    const lg=ac.createGain();lg.gain.value=1.5;lfo.connect(lg);lg.connect(osc.frequency);           // a little vibrato
    const tilt=ac.createBiquadFilter();tilt.type='lowpass';tilt.frequency.value=3000;tilt.Q.value=.4;   // brightness
    const gate=ac.createGain();gate.gain.value=0;osc.connect(tilt);tilt.connect(gate);
    const sum=ac.createGain();sum.gain.value=LEVEL;
    const fl=[0,1,2].map(i=>{const f=ac.createBiquadFilter();f.type='bandpass';f.Q.value=[8,11,14][i];f.frequency.value=[500,1500,2500][i];const g=ac.createGain();g.gain.value=[2.4,2,1.4][i];gate.connect(f);f.connect(g);g.connect(sum);return f;});
    let nb=noise.get(ac);if(!nb){nb=ac.createBuffer(1,ac.sampleRate,ac.sampleRate);const d=nb.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;noise.set(ac,nb);}
    const ns=ac.createBufferSource();ns.buffer=nb;ns.loop=true;
    const nf=ac.createBiquadFilter();nf.type='bandpass';nf.Q.value=1.5;
    const ng=ac.createGain();ng.gain.value=0;ns.connect(nf);nf.connect(ng);ng.connect(sum);
    osc.start();lfo.start();ns.start();
    return{osc,lfo,lg,tilt,gate,fl,nf,ns,ng,sum,out:sum,talk:false,last:0,kill(){try{osc.stop();lfo.stop();ns.stop();sum.disconnect();}catch(_){}}};
  }
  function stop(sy,ac){const n=ac.currentTime;sy.talk=false;sy.gate.gain.setTargetAtTime(0,n,.04);sy.ng.gain.setTargetAtTime(0,n,.015);if(sy.voc)vocStop(sy,ac);}
  function vocBuild(ac,sy){   // the vocoder half of a synth: one carrier (buzz or hiss) through 16 band-pass filters, each band's loudness set by what the sender measured
    const re=new Float32Array(129),im=new Float32Array(129).fill(1);im[0]=0;
    const osc=ac.createOscillator();osc.setPeriodicWave(ac.createPeriodicWave(re,im,{disableNormalization:true}));osc.frequency.value=120;
    const lfo=ac.createOscillator();lfo.frequency.value=5.5;const lg=ac.createGain();lg.gain.value=0;lfo.connect(lg);lg.connect(osc.frequency);
    const vg=ac.createGain();vg.gain.value=0;osc.connect(vg);
    const ns=ac.createBufferSource();ns.buffer=noise.get(ac);ns.loop=true;const ng=ac.createGain();ng.gain.value=0;ns.connect(ng);
    const tilt=ac.createBiquadFilter();tilt.type='lowpass';tilt.frequency.value=7000;tilt.connect(sy.sum);
    const bands=[];
    for(let k=0;k<NB;k++){const fc=Math.sqrt(EDG[k]*EDG[k+1]),f=ac.createBiquadFilter();f.type='bandpass';f.frequency.value=fc;f.Q.value=bandQ()*fc/(EDG[k+1]-EDG[k]);const g=ac.createGain();g.gain.value=0;vg.connect(f);ng.connect(f);f.connect(g);g.connect(tilt);bands.push({f,g,fc,bw:EDG[k+1]-EDG[k],tl:1});}   // tl: up to +9 dB on the high bands so s / t / f are not buried under the vowels
    osc.start();lfo.start();ns.start();
    return{osc,lfo,lg,vg,ng,tilt,bands,nextT:0,size:null,live:false,avg:0,qv:TUNE.q};
  }
  function vocStop(sy,ac){const V=sy.voc,n=ac.currentTime;V.live=false;V.nextT=0;[V.vg,V.ng,...V.bands.map(b=>b.g)].forEach(g=>{g.gain.cancelScheduledValues(n);g.gain.setTargetAtTime(0,n,.03);});}
  function driveV(sy,ac,v){   // a packet of vocoder frames: each is scheduled at its own time, 120 ms ahead, so jitter in the network does not cut the speech up
    const p=v.split(',');
    if(p.length<8||!p[7]){if(sy.voc&&sy.voc.live){sy.talk=false;sy.voc.live=false;}else stop(sy,ac);return false;}   // "0": let the queued frames finish playing
    const rob=p[8]==='1',sz=cl(+p[2],-40,40,0),vib=cl(+p[3],0,100,DEF.vib),br=cl(+p[4],0,100,DEF.bright),bt=cl(+p[5],0,100,DEF.breath),vo=cl(+p[6],10,150,DEF.vol),fs=p[7];
    const V=sy.voc||(sy.voc=vocBuild(ac,sy)),n=ac.currentTime;
    if(!V.live)V.avg=0;sy.talk=true;V.live=true;sy.last=performance.now();
    sy.gate.gain.setTargetAtTime(0,n,.02);sy.ng.gain.setTargetAtTime(0,n,.02);   // the classic synth stays quiet while the vocoder talks
    sy.sum.gain.setTargetAtTime(vo/100,n,.05);
    V.tilt.frequency.setTargetAtTime(Math.min(16000,5000*Math.pow(2,(br-50)/50)),n,.05);
    if(V.qv!==TUNE.q){V.qv=TUNE.q;V.bands.forEach(b=>b.f.Q.setTargetAtTime(bandQ()*b.fc/b.bw,n,.05));}
    if(V.size!==sz){V.size=sz;const ff=Math.pow(2,-sz/200);V.bands.forEach(b=>b.f.frequency.setTargetAtTime(b.fc*ff,n,.05));}
    let t=V.nextT;if(!(t>n+.02)||t>n+.6)t=n+JIT;   // first packet, ran dry, or fell far behind: restart with a cushion
    const ix=c=>A64.indexOf(c);
    for(let o=0;o+NB+1<=fs.length;o+=NB+1,t+=HOP){
      const pc=ix(fs[o]);
      if(pc>0){let f=50*Math.pow(12,(pc-1)/62);
        if(rob){V.avg=V.avg?V.avg+(f-V.avg)*.03:f;f=V.avg*Math.pow(f/V.avg,.1);}   // robot: the pitch hardly moves, so the voice sounds like a machine but every word is still there
        V.osc.frequency.setTargetAtTime(f,t,.03);V.lg.gain.setTargetAtTime(f*VIB*vib/100,t,.05);V.vg.gain.setTargetAtTime(Math.sqrt(2.1*f/ac.sampleRate),t,.016);V.ng.gain.setTargetAtTime(Math.min(1,.05+.8*TUNE.noise/100+.5*bt/100),t,.016);}
      else{V.vg.gain.setTargetAtTime(0,t,.016);V.ng.gain.setTargetAtTime(.3+.7*TUNE.hiss/100,t,.016);}
      for(let k=0;k<NB;k++){const q=ix(fs[o+1+k]);V.bands[k].g.gain.setTargetAtTime(q>0?VK*V.bands[k].tl*Math.pow(10,(DBLO+q/63*(DBHI-DBLO))/20):0,t,.014);}
    }
    V.nextT=t;return true;
  }
  function drive(sy,ac,v){   // play one received line on a synth (false = they stopped talking)
    if(typeof v==='string'&&v.charCodeAt(0)===86)return driveV(sy,ac,v);   // "V,...": a vocoder packet
    const p=typeof v==='string'?v.split(','):[];
    if(p.length<8){if(sy.voc&&sy.voc.live){sy.talk=false;sy.voc.live=false;return false;}stop(sy,ac);return false;}
    if(sy.voc&&sy.voc.live)vocStop(sy,ac);
    const f=+p[1],g=cl(+p[5]/100,0,.9,0),fr=+p[6],fg=cl(+p[7]/100,0,.5,0);
    const vib=cl(+p[8],0,100,DEF.vib),br=cl(+p[9],0,100,DEF.bright),bt=cl(+p[10],0,100,DEF.breath),vo=cl(+p[11],10,150,DEF.vol);   // the sender's voice settings (old lines without them = defaults)
    const n=ac.currentTime;
    sy.last=performance.now();
    sy.sum.gain.setTargetAtTime(LEVEL*vo/100,n,.05);
    sy.tilt.frequency.setTargetAtTime(Math.min(12000,3000*Math.pow(2,(br-50)/50*1.5)),n,.05);
    if(f>=50&&f<=600&&g>0){                          // a vowel: pitch, the three resonances, loudness (+ breath noise)
      sy.talk=true;
      sy.osc.frequency.setTargetAtTime(f,n,.04);sy.lg.gain.value=f*VIB*vib/50;
      [cl(+p[2],150,1100,500),cl(+p[3],500,3500,1500),cl(+p[4],1500,4200,2500)].forEach((x,i)=>sy.fl[i].frequency.setTargetAtTime(x,n,.035));
      sy.gate.gain.setTargetAtTime(g,n,.03);
      if(bt>0){sy.nf.frequency.setTargetAtTime(2600,n,.02);sy.ng.gain.setTargetAtTime(g*bt/100*.35,n,.02);}else sy.ng.gain.setTargetAtTime(0,n,.01);
      return true;
    }
    if(fr>=1500&&fr<=8000&&fg>0){                    // a hissy consonant
      sy.talk=true;
      sy.gate.gain.setTargetAtTime(0,n,.015);sy.nf.frequency.setTargetAtTime(fr,n,.01);sy.ng.gain.setTargetAtTime(fg,n,.01);
      return true;
    }
    stop(sy,ac);return false;
  }
  function sender(getS,emit){   // paces the lines: one every 50 ms while there is sound, then a single "0" when it goes quiet
    let seq=0,on=false,last=0,vb=[],idle=0,pre=[];
    const SIL='A'.repeat(NB+1),vflush=()=>{if(!vb.length)return;const S=getS();emit(['V',++seq,S.size,S.vib,S.bright,S.breath,S.vol,vb.join(''),S.mode?0:1].join(','));vb=[];};
    function vframe(c,S){const F=c.fv?cl(c.fv*Math.pow(2,S.pitch/12),50,600,120):0;let o=F?A64[1+Math.round(Math.log(F/50)/Math.log(12)*62)]:'A';for(let k=0;k<NB;k++){const q=Math.round((10*Math.log10(c.pm[k]+1e-12)-DBLO)/(DBHI-DBLO)*63);o+=A64[q<2?0:Math.min(63,q)];}return o;}
    return{
      step(cur,mute,free){const S0=getS();
        {   // vocoder (clear or robot): a frame every 20 ms, 3 silent frames after you stop, then one packet per 5 frames
          if(!mute&&cur.a&&cur.pm){
            if(!on){on=true;for(const q of pre)vb.push(q);pre.length=0;}   // pre-roll: the up to 3 quiet frames just before the gate opened (the start of f / th / s / h) go out first
            idle=0;vb.push(vframe(cur,S0));
          }
          else if(on&&!mute&&++idle<=3)vb.push(SIL);
          else if(on){vflush();on=false;emit('0');return;}
          else if(!mute&&cur.raw&&cur.loud){pre.push(vframe({fv:0,pm:cur.raw},S0));if(pre.length>3)pre.shift();}
          else pre.length=0;
          if(vb.length>=5)vflush();
          return;
        }
        const now=performance.now();if(!free&&now-last<SEND_MS)return;last=now;const s=mute?null:encode(cur,++seq,getS());if(s){on=true;emit(s);}else if(on){on=false;emit('0');}},
      stop(){if(on){vflush();on=false;emit('0');}}
    };
  }
  // ---- the settings menu's preview: the same encode -> drive steps as the network, played straight to your speakers ----
  const PV={ac:null,sy:null,sampleT:0,monT:0,mic:null,detach:null,an:null,snd:null,want:false,fx:null};
  function pvOut(){
    if(!PV.ac){const C=window.AudioContext||window.webkitAudioContext;if(!C)return false;PV.ac=new C();PV.sy=synth(PV.ac);const comp=PV.ac.createDynamicsCompressor();comp.threshold.value=-20;comp.ratio.value=4;PV.sy.out.connect(comp);comp.connect(PV.ac.destination);}
    if(PV.ac.state==='suspended')PV.ac.resume();
    return true;
  }
  const say=s=>drive(PV.sy,PV.ac,s);
  const VOW={a:[730,1090,2440],o:[570,840,2410],e:[530,1840,2480],i:[270,2290,3010],u:[300,870,2240]};
  const fakePM=(fm,g,sib)=>{const o=new Float32Array(NB);for(let k=0;k<NB;k++){const fc=Math.sqrt(EDG[k]*EDG[k+1]);let e=sib?(fc>4000?.02:1e-5):1e-6;if(!sib)fm.forEach((f,i)=>{e+=[.05,.02,.008][i]*g*Math.exp(-.5*Math.pow((fc-f)/[90,140,200][i],2));});o[k]=e;}return o;};
  function sampleFrames(H){   // a made-up "ss - ah oh eh ee oo ah - ss" so every slider can be heard without a mic
    const out=[];let t=0;
    for(const[v,d]of[['s',.3],['a',.45],['o',.4],['e',.4],['i',.4],['u',.45],['a',.55],['s',.3]]){
      for(let k=0;k<Math.round(d/H);k++,t+=H)out.push(v==='s'?{a:true,f:0,fv:0,pm:fakePM(null,0,1),fr:6000,fg:.3,g:0}:{a:true,fv:118+24*Math.sin(t*2.6),pm:fakePM(VOW[v],.7),f:118+24*Math.sin(t*2.6),f1:VOW[v][0],f2:VOW[v][1],f3:VOW[v][2],g:.7,fr:0,fg:0});
      out.push({a:false,f:0,fr:0,fg:0});
    }
    return out;
  }
  function stopSample(){clearInterval(PV.sampleT);PV.sampleT=0;if(PV.sy)say('0');}
  function stopMonitor(){
    PV.want=false;clearInterval(PV.monT);PV.monT=0;
    if(PV.detach){PV.detach();PV.detach=null;}
    if(PV.mic){PV.mic.getTracks().forEach(t=>t.stop());PV.mic=null;}
    PV.an=null;if(PV.snd){PV.snd.stop();PV.snd=null;}
    if(PV.fx){PV.fx.destroy();PV.fx=null;}
  }
  function sample(getS,onEnd){   // plays the sample through your settings; false = no audio here
    stopSample();if(!pvOut())return false;
    const H=HOP,fr=sampleFrames(H),snd=sender(getS,say);let i=0;
    PV.sampleT=setInterval(()=>{if(i>=fr.length){snd.stop();stopSample();if(onEnd)onEnd();return;}snd.step(fr[i++],false,true);},H*1000);
    return true;
  }
  async function monitor(getS,onEnd){   // hear yourself through your settings (headphones!); returns '' or the reason it did not start
    stopMonitor();if(!pvOut())return 'no audio here';
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)return 'no mic here (needs https)';
    PV.want=true;let s;
    try{s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!!getS().aec,noiseSuppression:!!getS().real,autoGainControl:!!getS().real,channelCount:1}});}
    catch(e){PV.want=false;return 'mic blocked - allow it and try again';}
    if(!PV.want){s.getTracks().forEach(t=>t.stop());return '';}   // switched off again while the browser was asking
    if(getS().real){   // real voice: your mic through the effects, straight to your headphones
      PV.mic=s;
      let f=null;
      try{f=await makeFx(PV.ac,s,getS,false);}catch(e){console.error('voice preview:',e);}
      if(!f||!PV.want){if(f)f.destroy();stopMonitor();return f?'':'effects are not supported here';}
      PV.fx=f;f.node.connect(PV.ac.destination);
      PV.monT=setInterval(()=>{try{f.tick(false);}catch(e){console.error('voice preview:',e);stopMonitor();if(onEnd)onEnd();}},20);
      return '';
    }
    PV.mic=s;PV.an=analyser(PV.ac);PV.detach=PV.an.attach(s);PV.snd=sender(getS,say);
    PV.monT=setInterval(()=>{try{PV.snd.step(PV.an.analyse(),false);}catch(e){console.error('voice preview:',e);stopMonitor();if(onEnd)onEnd();}},20);
    return '';
  }

  /* ---- REAL VOICE: your mic goes through the effects (pitch, size, tone, wobble, whisper, robot, radio, loudness) and the result is what gets sent ---- */
  const PSRC=`class PS extends AudioWorkletProcessor{
static get parameterDescriptors(){return[{name:'ratio',defaultValue:1,minValue:.5,maxValue:2,automationRate:'k-rate'}];}
constructor(){super();this.L=2048;this.N=8192;this.b=new Float32Array(8192);this.w=0;this.p=0;}
rd(d){let q=this.w-d;if(q<0)q+=this.N;const i=Math.floor(q),f=q-i;return this.b[i]+(this.b[(i+1)%this.N]-this.b[i])*f;}
process(inputs,outputs,P){
const x=inputs[0]&&inputs[0][0],y=outputs[0]&&outputs[0][0];
if(!y)return true;
if(!x){y.fill(0);return true;}
const r=P.ratio[0],L=this.L;
for(let k=0;k<y.length;k++){
this.b[this.w]=x[k];
if(Math.abs(r-1)<.002){y[k]=x[k];}
else{
const p1=this.p,p2=(p1+.5)%1;
y[k]=this.rd(p1*L+1)*(.5-.5*Math.cos(6.2831853*p1))+this.rd(p2*L+1)*(.5-.5*Math.cos(6.2831853*p2));
this.p+=(1-r)/L;if(this.p>=1)this.p-=1;else if(this.p<0)this.p+=1;
}
this.w=(this.w+1)%this.N;
}
return true;}
}registerProcessor('pt-pitch',PS);`;
  const WKL=new WeakMap();
  function workletReady(ac){   // the pitch shifter lives in an AudioWorklet; false = not available here (everything else still works)
    if(WKL.has(ac))return WKL.get(ac);
    let pr;
    try{
      if(!ac.audioWorklet)throw 0;
      const url=URL.createObjectURL(new Blob([PSRC],{type:'application/javascript'}));
      pr=ac.audioWorklet.addModule(url).then(()=>true,()=>false);
    }catch(_){pr=Promise.resolve(false);}
    WKL.set(ac,pr);return pr;
  }
  async function makeFx(ac,stream,getS,send){   // send = also make a MediaStream of the result (for the network); otherwise it is only for hearing yourself
    const ok=await workletReady(ac);
    const src=ac.createMediaStreamSource(stream);
    const hp=ac.createBiquadFilter();hp.type='highpass';hp.frequency.value=80;hp.Q.value=.7;src.connect(hp);
    const ana=ac.createAnalyser();ana.fftSize=1024;hp.connect(ana);   // only to measure how loud you are
    let pitch=null;
    if(ok){try{pitch=new AudioWorkletNode(ac,'pt-pitch',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});}catch(_){pitch=null;}}
    const pin=pitch||ac.createGain();hp.connect(pin);
    const vd=ac.createDelay(.05);vd.delayTime.value=.004;pin.connect(vd);   // wobble: a delay that is rocked back and forth
    const vl=ac.createOscillator();vl.frequency.value=5.5;const vg=ac.createGain();vg.gain.value=0;vl.connect(vg);vg.connect(vd.delayTime);vl.start();
    const lo=ac.createBiquadFilter();lo.type='lowshelf';lo.frequency.value=220;   // size: boomy lows / squeaky highs
    const hi=ac.createBiquadFilter();hi.type='highshelf';hi.frequency.value=3000;   // tone
    vd.connect(lo);lo.connect(hi);
    const mix=ac.createGain(),dry=ac.createGain();hi.connect(dry);dry.connect(mix);
    const rg=ac.createGain();rg.gain.value=0;const ro=ac.createOscillator();ro.frequency.value=70;ro.connect(rg.gain);ro.start();   // robot: ring modulation
    const rw=ac.createGain();rw.gain.value=0;hi.connect(rg);rg.connect(rw);rw.connect(mix);
    const rh=ac.createBiquadFilter();rh.type='highpass';rh.frequency.value=500;rh.Q.value=.7;   // radio: narrow band + crunch
    const rl=ac.createBiquadFilter();rl.type='lowpass';rl.frequency.value=2800;rl.Q.value=.7;
    const sh=ac.createWaveShaper();const cv=new Float32Array(257);for(let i=0;i<257;i++){const x=i/128-1;cv[i]=Math.tanh(x*3)/Math.tanh(3);}sh.curve=cv;
    const dw=ac.createGain();dw.gain.value=0;hi.connect(rh);rh.connect(rl);rl.connect(sh);sh.connect(dw);dw.connect(mix);
    let nb=noise.get(ac);if(!nb){nb=ac.createBuffer(1,ac.sampleRate,ac.sampleRate);const d=nb.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;noise.set(ac,nb);}
    const ns=ac.createBufferSource();ns.buffer=nb;ns.loop=true;   // whisper layer: breath noise that follows how loud you talk
    const nf=ac.createBiquadFilter();nf.type='bandpass';nf.frequency.value=2600;nf.Q.value=.8;
    const bg=ac.createGain();bg.gain.value=0;ns.connect(nf);nf.connect(bg);bg.connect(mix);ns.start();
    const vol=ac.createGain();mix.connect(vol);
    const lim=ac.createDynamicsCompressor();lim.threshold.value=-8;lim.knee.value=6;lim.ratio.value=10;vol.connect(lim);   // loudness can go to 150% without clipping
    const mute=ac.createGain();lim.connect(mute);
    let dest=null;if(send){dest=ac.createMediaStreamDestination();mute.connect(dest);}
    const buf=new Float32Array(1024);let lvl=0,env=0,last='';
    function apply(S,t){
      const key=[S.pitch,S.size,S.bright,S.vib,S.robot,S.radio,S.vol].join();
      if(key===last)return;last=key;
      const semis=cl(S.pitch-S.size*.05,-12,12,0);
      if(pitch)pitch.parameters.get('ratio').setTargetAtTime(Math.pow(2,semis/12),t,.03);
      lo.gain.setTargetAtTime(S.size*.08,t,.05);
      hi.gain.setTargetAtTime(cl((S.bright-50)*.2-S.size*.06,-12,12,0),t,.05);
      vg.gain.setTargetAtTime(.0016*S.vib/100,t,.05);
      const r=S.robot/100,d=S.radio/100;
      rw.gain.setTargetAtTime(r*1.5,t,.05);dw.gain.setTargetAtTime(d*1.1,t,.05);dry.gain.setTargetAtTime(1-.85*Math.max(r,d),t,.05);
      vol.gain.setTargetAtTime(S.vol/100,t,.05);
    }
    function tick(off){   // call about every 20 ms: settings, loudness, whisper level, mute
      const S=getS(),t=ac.currentTime;apply(S,t);
      ana.getFloatTimeDomainData(buf);let e=0;for(let i=0;i<buf.length;i++)e+=buf[i]*buf[i];lvl=Math.sqrt(e/buf.length);
      env+=(Math.min(1,lvl*8)-env)*.3;
      bg.gain.setTargetAtTime(env*S.breath/100*.7,t,.03);
      mute.gain.setTargetAtTime(off?0:1,t,.03);
    }
    return{node:mute,stream:dest?dest.stream:null,tick,get level(){return lvl;},pitched:!!pitch,
      destroy(){try{vl.stop();ro.stop();ns.stop();src.disconnect();mute.disconnect();if(pitch)pitch.disconnect();}catch(_){}}};
  }
  return{DEF,LIM,tune:TUNE,saveTune,resetTune,load,save,analyser,synth,encode,drive,stop,sender,fx:makeFx,preview:{sample,stopSample,monitor,stopMonitor,stopAll(){stopSample();stopMonitor();}}};
})();
