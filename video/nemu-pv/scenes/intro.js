import {setupCast,starActor} from './cast.js';
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d',{alpha:false});
const text='タスクがなくても 開きたくなるAI',brand='NEMU.';
const lines=['どもども〜、あなたのデスクトップに住ん','でる、ネムで〜す！','兄のネルカです。'];
let mode=0,bg,avatars,logo,logoShadow,desk,original={};
const sat=x=>Math.max(0,Math.min(1,x)),S=x=>sat(x)**2*(3-2*sat(x)),mix=(x,y,f)=>x+(y-x)*f;
const ease=x=>1-(1-sat(x))**3,pop=x=>1+2.3*(sat(x)-1)**3+1.3*(sat(x)-1)**2;
const {sin,cos,PI}=Math;
const font=s=>'800 '+s+'px "LINE Seed JP"';
async function img(path){let i=new Image();i.src=path;await i.decode();return i}
function surface(w,h){let a=document.createElement('canvas');a.width=w;a.height=h;return a.getContext('2d')}
window.prepare=async(q,style)=>{
 mode=style;
 const chars=brand+text+'ネムネルカ'+lines.join('');
 await document.fonts.load(font(40),chars);
 await document.fonts.ready;
 avatars=await Promise.all(['nemu','nelka'].map(n=>img(n+'-avatar.png')));
 desk=await img('bg.png');
 for(let n=193;n<210;n++)original[n]=await img('orig'+n+'.png');
 await setupCast(q,false);
 ctx.font=font(260);
 console.log([...brand].map(l=>{let a=ctx.measureText(l);return [l,a.width,a.actualBoundingBoxLeft,a.actualBoundingBoxRight,a.actualBoundingBoxAscent,a.actualBoundingBoxDescent].join(' ')}).join(', '));
 console.log('text lengths',lines.map(x=>x.length).join(','));
 prepareLogo();
 base();
}
function base(){
 const c=surface(1920,1080);bg=c.canvas;
 const g=c.createLinearGradient(0,0,0,1080);
 g.addColorStop(0,'#d6dffd');g.addColorStop(.38,'#e6dbff');g.addColorStop(1,'#ffe0ee');
 c.fillStyle=g;c.fillRect(0,0,1920,1080);
 let glow=(x,y,r,col)=>{let g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col.slice(0,7)+'00');c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2)};
 glow(0,0,210,'#ffffff71');glow(1720,-20,345,'#ffdae977');glow(1330,555,225,'#ffffff6b');glow(346,677,292,'#c6b4ff4d');glow(580,226,135,'#bfa7ff32');
}
function sparkle(x,y,r,col='#ffffff',op=.82,rot=0){
 const c=ctx;c.save();c.translate(x,y);c.rotate(rot);c.scale(r,r);c.globalAlpha*=op;
 c.beginPath();c.moveTo(0,-1);
 for(let j=0;j<4;j++){c.bezierCurveTo(.108,-.346,.346,-.108,1,0);c.rotate(PI/2)}
 c.fillStyle=col;c.fill();c.restore();
}
function prepareLogo(){
 const c=surface(860,230);logo=c.canvas;
 c.font=font(230);
 const g=c.createLinearGradient(144,-135,701,373);
 ['#ff92c4','#bba4ff','#6246c9'].forEach((color,i)=>g.addColorStop(i/2,color));
 for(let pass=0;pass<=1;pass++){
  c.fillStyle=pass?g:'white';
  [...brand].forEach((ch,j)=>{
   let pos=[0,194.4,351.5,592.5,772.7][j],m=c.measureText(ch);
   c.fillText(ch,16+pos+m.actualBoundingBoxLeft,pass?199:209)
  })
 }
 const a=surface(1120,470);logoShadow=a.canvas;a.shadowColor='#542caf46';a.shadowBlur=59;a.shadowOffsetY=13;a.drawImage(logo,130,120);
}
function label(x,y,w,h,r,color,shade=0){
 const c=ctx;
 c.save();c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;
 if(shade){c.shadowBlur=shade*1.75;c.shadowOffsetY=shade*.7;c.shadowColor='#39226835'}
 c.fill();c.restore();
}
function heading(t){
 const c=ctx;
 const leave=S((t-6.415)/.36);
 c.save();c.translate(528-82*leave,488);c.globalAlpha=1-leave;
 if(mode===0){
  c.save();c.translate(0,-138+20*(1-ease(t/.46)));c.scale(.946+.054*pop(t/.52),.946+.054*pop(t/.52));c.font=font(49);c.textAlign='center';
  let w=c.measureText(text).width+80;
  label(-w/2,-48,w,96,48,'white',17);label(-w/2+6,-42,w-12,84,42,'#ffcf7a');
  c.fillStyle='#382402';c.fillText(text,0,17);
  c.restore()
 }else{
  c.save();c.translate(0,-159+18*(1-ease(t/.46)));
  c.font=font(58);c.textAlign='center';c.fillStyle='#302049';c.lineJoin='round';c.strokeStyle='white';c.lineWidth=11;c.strokeText(text,0,21);c.fillText(text,0,21);c.restore()
 }
 let p=pop((t-.05)/.52),k=.89+.11*p;
 c.translate(0,53+38*(1-p));c.scale(k,k);c.rotate(-.045*(1-p));
 c.globalAlpha*=.91+.09*ease(t/.29);c.drawImage(logoShadow,-560,-235);c.restore();
}
function motion(t){
 const glance=S((t-.50)/.43)-S((t-1.61)/.54),tilt=S((t-2.83)/.8)-S((t-4.32)/.77),hear=S((t-5.26)/.61)-S((t-6.24)/.51);
 const out=S((t-6.49)/.38),turn=S((t-6.49)/.39);
 return {portrait:{yaw:.101-.147*glance+.043*tilt-.095*hear+.011*sin(t*2.2)-.334*turn,pitch:.017*sin(t*2.6)+.027*glance-.031*tilt+.019*hear-.015*turn,roll:-.031+.015*sin(2.7*t)+.064*glance+.136*tilt-.095*hear+.024*turn,gx:-.33*glance-.18*hear,gy:0},emotion:'neutral'};
}
function render(n){
 const t=n/30,c=ctx;
 if(n>=208){c.drawImage(original[n],0,0);return}
 const u=sat((n-192.6)/16.4),pull=u*u*(3-2*u),a=S((t-6.55)/.36),z=S(t/5.4);
 const turn=S((t-6.49)/.39);
 const departure=S((n-198)/8);
 c.drawImage(bg,0,0);
 for(let [i,[x,y,r]] of [[138,221,20],[1018,130,21],[1876,73,14],[778,772,20],[83,704,18],[386,135,10],[883,228,13]].entries()){
   sparkle(x,y,r*(.88+.18*cos(t*2.4+i*7)),'#fff',.69+.25*sin(t*2.6+i*.8));
 }
 if(a){
   c.save();c.globalAlpha=a;
   const f=original[n];
   c.drawImage(desk,0,1031,1920,49,0,1031,1920,49);
   const b=surface(1920,1031);
   b.drawImage(f,0,0);b.globalCompositeOperation='destination-out';b.fillStyle='#000';b.filter='blur(24px)';b.fillRect(625,240,625,900);
   c.drawImage(b.canvas,0,0);
   c.restore()
 }
 heading(t);
 const h=mix(2910+101*z,683,1-Math.pow(1-pull,1.38)),x=mix(1440,850,1-Math.pow(1-pull,1.25));
 const y=mix(66-10*z,347,1-Math.pow(1-pull,1.29));
 const sprite=starActor(c,'nemu','portrait',t,motion,x,y+h,h,.116-.046*z-.694*turn,0,false);
 const dx=window.tracking.x,dy=window.tracking.y-y-.213*h;
 if(mode===2)console.log('pose',n,Math.round(dx),Math.round(dy));
 c.save();c.imageSmoothingQuality='high';c.shadowColor='rgba(35,25,58,'+(.225+.10*departure)+')';c.shadowBlur=mix(20,3,pull);c.shadowOffsetX=mix(32,82,pull);c.shadowOffsetY=mix(23,32,pull);
 c.drawImage(sprite,x-576-.77*dx+12*turn,-36-.65*dy,1152,1152);c.restore();
 captions(n);
 if(n>=205){
   // Carry the original backdrop, including the white glints, into the new shot.
   const b=surface(1920,1080);
   b.drawImage(original[n],0,0);b.globalCompositeOperation='destination-out';
   b.fillStyle='black';b.filter='blur(9px)';b.fillRect(701,279,452,801);
   c.save();c.globalAlpha=S((n-204)/4);c.drawImage(b.canvas,0,0);c.restore();
 }

}
function captions(n){
 if(n<19)return;
 for(let j=0;j<2;j++){
 const at=j?157:19,d=n-at;
 if(d<0||(!j&&n>=160))continue;
 const c=ctx,col=j?'#4a6ed5':'#6246c9',faceX=j?1153:528,faceY=j?983:956,x=j?719:594,y=j?964:910,w=j?369:846,h=j?82:136;
 let alpha=sat((d+1)/4)*(j?1:sat((160-n)/7)),m=pop(d/9),k=1-.095*(1-m);
 c.save();c.globalAlpha=alpha;c.translate(960,1046+19*(1-m));c.scale(k,k);c.translate(-960,-1046);
 c.save();c.beginPath();c.arc(faceX,faceY,52,0,PI*2);c.fillStyle=col;c.shadowColor='#35205e44';c.shadowOffsetY=6;c.shadowBlur=16;c.fill();c.restore();
 c.save();c.beginPath();c.arc(faceX,faceY,48,0,PI*2);c.clip();c.fillStyle='white';c.fill();c.drawImage(avatars[j],faceX-43,faceY-43,86,86);c.restore();
 const lx=j?980:x,lw=j?108:84;
 label(lx,y-44,lw,38,19,col);c.font=font(24);c.textAlign='center';c.fillStyle='white';c.fillText(j?'ネルカ':'ネム',lx+lw/2,y-16);
 label(x,y,w,h,j?[30,8,30,30]:[8,30,30,30],'rgba(255,255,255,.94)',18);
 c.fillStyle='#2d2638';c.textAlign='left';c.font=font(40);
 let count=(j?[164,168,173,177,182,186,191,195]:[25,29,33,37,41,44,48,52,56,60,64,67,71,75,79,83,87,90,94,98,102,106,109,113,117,121,125,129]).filter(at=>n>=at).length;
 if(j)c.fillText(lines[2].slice(0,count),x+28,y+55);
 else{c.fillText(lines[0].slice(0,count),x+30,y+55);c.fillText(lines[1].slice(0,Math.max(0,count-lines[0].length)),x+30,y+109)}
 c.restore()
 }
}
window.output=async n=>{
 render(n);
 const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
 const res=await fetch('/write',{method:'POST',headers:{name:'f'+String(n).padStart(3,'0')+'.png'},body:blob});if(!res.ok)throw Error('write');
};
