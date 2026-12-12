import fs from 'node:fs';import assert from 'node:assert/strict';
const size=1920*1080*1.5,raw=fs.openSync('source.yuv','r'),cal=fs.openSync('calendar.yuv','r');
const out=fs.openSync(process.argv[2]?'patches.yuv':'work.yuv','w'),frame=Buffer.alloc(size);
const get=(n,b=Buffer.alloc(size),file=raw)=>{assert.equal(fs.readSync(file,b,0,size,(n-(file===raw?750:0))*size),size);return b};
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)),quant=v=>clamp(Math.round(v),0,255);
const old7=get(762),old12=get(1398);
const start=[0,0,0,762,1111,1397,1734];
const end=[0,0,0,1111,1397,1734];
const base=new Map(),fetch=n=>{if(!base.has(n))base.set(n,get(n));return base.get(n)};
const coords=[[38,137],[43,135],[55,131],[70,125],[85,119],[98,114],[106,111],[109,109],[110,109],[108,110],[105,111],[102,112],[98,114],[96,115],[94,116],[93,116],[93,116],[94,116],[95,115],[96,115],[97,115]];
const offsets=(p)=>p===0?[0,1,1920]:[2073600+(p-1)*518400,2,960];
function digit(n,old,num){
 const age=n-start[old],atEnd=clamp((end[old]-n)/8);
 const [x,y]=coords[age]||[97,115];
 const src=fetch(start[num]+Math.min(age,45)),before=fetch(start[old]+45);
 for(let p=0;p<=2;p++){
  const [off,s,stride]=offsets(p);
  for(let j=-24;j<24;j+=s)for(let i=-22;i<22;i+=s){
    if(i*i+j*j>24*24)continue;
    let k=off+Math.floor((y+j)/s)*stride+Math.floor((x+i)/s);
    if(atEnd===1)frame[k]=src[k];else frame[k]=quant(frame[k]+atEnd*(src[k]-before[k]))
  }
 }
}
function priorLine(n){
 const fade=n<=1414?1:[.94,.8,.667,.5333,.4,.264,.126][n-1415];
 for(let p=0;p<3;p++){
  const [off,s,stride]=offsets(p);
  for(let y=924;y<1030;y+=s)for(let x=496;x<1286;x+=s){
   const k=off+(y/s)*stride+x/s;
   let original=old12[k],clean=p?128:253;
   let repl=y>=952&&y<1004&&x>510&&x<1272?old7[k+28/s*stride]:clean;
   let a=fade;
   if(n===1420&&x<670&&y>=942)a*=.86;
   if(n===1421&&y>=944){if(x<654)a*=.35;else if(y>=970)a*=.38}
   frame[k]=a===1?repl:quant(frame[k]+a*(repl-original));
  }
 }
}
function iris(n){
 const f=house,last=get(310,frame,cal);
 const t=(n-1410)/15,r=1110*(1-(1-t)**2);
 for(let p=0;p<3;p++){
  const [off,s,stride]=offsets(p);
  for(let y=0;y<1080;y+=s){
   const dy=y-540,w2=r*r-dy*dy;
   if(w2<=0)continue;
   let dx=Math.min(960,Math.sqrt(w2)),start=off+y/s*stride;
   let a=Math.max(0,Math.floor((960-dx)/s)),b=Math.min(stride,Math.ceil((960+dx)/s));
   f.copy(frame,start+a,start+a,start+b);
   for(const x of [a,b-1]){
    let d=Math.abs(x*s+s/2-960),m=clamp((dx+.5*s-d)/s);
    let h=fetchCalendar[ start+x ];
    frame[start+x]=quant(h+(f[start+x]-h)*m);
   }
  }
 }
}
const fetchCalendar=get(310,Buffer.alloc(size),cal);
get(777,frame);digit(777,3,5);const house=Buffer.from(frame);
function assemble(i){
 if(i<1099){let n=i+635;get(n,frame);digit(n,5,3);if(n<=1421)priorLine(n)}
 else if(i<1410)get(i-1099,frame,cal);
 else if(i<1425){iris(i)}
 else if(i<2068){
  let n=i-648;
  if(n>1384&&n<=1407){
    const distance=12-Math.abs(n-1396);
    get(1384-distance,frame);
    const hold=fetch(1384);
    for(let p=0;p<3;p++){
      const [off,s,stride]=offsets(p);
      for(let y=852;y<1062;y+=s){
        let at=off+y/s*stride;hold.copy(frame,at+434/s,at+434/s,at+1492/s)
      }
    }
    n=1384;
  }else {if(n>1407)n-=23;get(n,frame)}
  if(n<1111)digit(n,3,5);else digit(n,4,6)
 }else get(i,frame);
}
const nums=process.argv[2]?process.argv[2].split(',').map(Number):Array.from({length:1349},(_,i)=>762+i);
for(const i of nums){assemble(i);assert.equal(fs.writeSync(out,frame),size)}
fs.closeSync(out);console.log('Frames written',nums.length);
