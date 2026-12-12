import {PRE,tick,pointerAt,cues,CAM,fxOf,grip,START_X} from './actions';
import {bake,seeded,STAGE} from './scene';
import {getGl} from './gl';
import {camAt} from './camKeys';
import {viewOf,toScreen} from './camera';
import {PX_PER_METER} from './src/stage';
import {Effects} from './src/effects';
import {Vector3} from 'three';
import {beatPhase,BEAT} from './beats';
const cv=document.querySelector('canvas'),c=cv.getContext('2d',{willReadFrequently:true});
const surf=(w,h)=>{let el=document.createElement('canvas');el.width=w;el.height=h;return el.getContext('2d',{willReadFrequently:true})}
const {min,max,abs,round,exp,sin,cos,PI}=Math;
const clamp=x=>min(1,max(0,x)),smooth=x=>clamp(x)**2*(3-2*clamp(x));
const ex=464;
cv.width=1088;cv.height=872;
let cast,debug,ems,effects,impact,fist;
const g=getGl(),{renderer,camera}=g;
window.prepare=async(q,style)=>{
 debug=+style;
 const hand=await getOriginal(414),a=surf(82,84);
 a.drawImage(hand,-412,-480);
 const im=a.getImageData(0,0,82,84),d=im.data;
 for(let y=0;y<84;y++)for(let x=0;x<82;x++){
  const i=(82*y+x)*4,red=d[i],green=d[i+1],blue=d[i+2];
  const inside=x>=16&&x<=73&&y>=12&&y<=71;
  d[i+3]=inside?255*clamp((red-blue-56)/82)*clamp((green-blue+12)/59):0;
 }
 a.putImageData(im,0,0);fist=a.canvas;
 cast=await bake(PRE+25.4,cues,{startX:START_X,tick});
 effects=fxOf(cast.events).map(e=>({...e,at:e.at-60}));
 console.log('FX',JSON.stringify(effects),'Grip',JSON.stringify(grip));
 ems=cast.vrm.expressionManager;
 console.log('Available expressions',ems.expressions.map(e=>e.expressionName).join(','));
 impact=effects.find(a=>a.kind==='shock')?.at??429;
 console.log('Impact',impact, JSON.stringify(cast.events.filter(e=>!e.kind.includes('stroke'))));
};
function face(n,name){
 for(const e of ems.expressions)e.weight=0;
 if(name!=='neutral')ems.setValue(name,1);
 ems.update();
 for(const material of cast.vrm.materials)material.update?.(0);
}
async function getOriginal(n){
 const img=new Image();img.src='in/o'+n+'.png';await img.decode();return img;
}
function render(n){
 const t=n/30,f=n+60,head=cast.heads[f],cam=camAt(CAM,t,head),v=viewOf(cam);
 const p=toScreen(cam,head.x,head.y),r=head.r*p.k;
 const desired=n>=285&&n<375?'happy':n>=impact&&n<489?'sad':'neutral';
 const pointer=pointerAt(t,head);
 const m=toScreen(cam,pointer.x,pointer.y);
 const {renderer,camera}=g;
 camera.clearViewOffset();
 camera.left=v.left/PX_PER_METER;camera.right=(v.left+v.w)/PX_PER_METER;
 camera.top=(STAGE.height-v.top)/PX_PER_METER;camera.bottom=(STAGE.height-v.top-v.h)/PX_PER_METER;
 camera.updateProjectionMatrix();
 cast.pose(f);
 if(n>=impact && n<=492){
   face(n,desired);
   return rebound(n,cam,p,r,head,m);
 }
 if(desired==='happy')return cv;
 const xx=round(p.x)-144,yy=round(p.y)-50;
 if(renderer.domElement.width!==288)renderer.setSize(288,220,false);
 camera.setViewOffset(1920,1080,xx,yy,288,220);
 // Isolate the face by comparing the same pose rendered with both expressions.
 const pass=expr=>{
  face(n,expr);
  renderer.render(cast.scene,camera);
  temp.clearRect(0,0,288,220);temp.drawImage(renderer.domElement,0,0);
  return temp.getImageData(0,0,288,220).data;
 }
 const orig=pass('happy');
 const blink=min(...[243,406,489,547,637,731].map(k=>abs(n-k-.5)));
 const target=pass(blink<1?'blink':blink<2?'sleepy':'neutral');
 const im=c.getImageData(xx-ex,yy,288,220),data=im.data;
 let edits=0;
 for(let i=0;i<data.length;i+=4){
  if(target[i+3]<215)continue;
  let diff=max(abs(target[i]-orig[i]),abs(target[i+1]-orig[i+1]),abs(target[i+2]-orig[i+2]));
  if(diff<2)continue;
  // The original hand cursor is above the face. Keep its pixels and shadow.
  const x=xx+(i/4)%288,y=yy+Math.floor(i/1152);
  const near=abs(x-m.x)<r*.76 && abs(y-m.y)<r*.9;
  if(near && data[i]-data[i+2]>75 && data[i+1]-data[i+2]>19)continue;
  let alpha=1;
  if(near){
    const err=max(abs(data[i]-orig[i]),abs(data[i+1]-orig[i+1]),abs(data[i+2]-orig[i+2]));
    alpha=1-smooth((err-48)/65);
  }
  for(let j=0;j<3;j++)data[i+j]+=alpha*(target[i+j]-data[i+j]);
  edits++;
 }
 c.putImageData(im,xx-ex,yy);
 if(debug)console.log(n,'changed',edits,'head',round(p.x),round(p.y));
 return cv;
}
const temp=surf(288,220);
function backdrop(n,cam){
 const a=surf(1088,872),t=n/30,k=cam.zoom*1.5,top=toScreen(cam,0,0).y;
 const g=a.createLinearGradient(0,min(0,top),0,top+672*k);
 g.addColorStop(0,'#cfe3ff');g.addColorStop((top+360*k-min(0,top))/(top+672*k-min(0,top)),'#e7dcff');g.addColorStop(1,'#ffe0ef');
 a.fillStyle=g;a.fillRect(0,0,1088,872);
 const beat=exp(-beatPhase(t)*BEAT*9);
 const bubbles=[[150,140,110,'#ffffff80'],[1050,110,150,'#ffd6ec8c'],[860,430,90,'#ffffff66'],[330,480,130,'#d6cdff80'],[620,80,70,'#ffffff80'],[1190,520,100,'#ffd6ec73'],[470,260,60,'#d6cdff66']];
 bubbles.forEach(([x,y,r,col],i)=>{
  const drift=sin(n/80+i*1.7)*14;
  const p=toScreen(cam,x+drift,y-drift*.6),s=r*k*(1+beat*.07*(i%2?1:.5));
  const h=a.createRadialGradient(p.x-ex,p.y,0,p.x-ex,p.y,s*.99);
  h.addColorStop(0,col);h.addColorStop(1,col.slice(0,7)+'00');a.fillStyle=h;a.fillRect(p.x-ex-s,p.y-s,2*s,2*s);
 });
 [[240,300],[700,210],[980,300],[1130,180],[90,560],[560,520],[400,90]].forEach(([x,y],i)=>{
  const p=toScreen(cam,x,y),tw=.55+.45*sin(n/9+i*2.1),s=9*k*(.7+tw*.5+beat*.3);
  a.save();a.translate(p.x-ex,p.y);a.scale(s,s);a.globalAlpha=.5+tw*.4;
  a.fillStyle='#fff';a.fill(new Path2D('M0 -1 Q0.12 -0.12 1 0 Q0.12 0.12 0 1 Q-0.12 0.12 -1 0 Q-0.12 -0.12 0 -1Z'));a.restore()
 });
 const mask=surf(1088,872);mask.filter='blur(13px)';mask.fillRect(632-ex,-80,658,1010);
 a.globalCompositeOperation='destination-in';a.drawImage(mask.canvas,0,0);
 c.drawImage(a.canvas,0,0);
}
function rebound(n,cam,p,r,head,m){
 const dt=n-impact;
 // The first rebound starts one frame after contact. Ease back into the original descent.
 let dest=dt===0?p.y:dt<14?[0,48,76,103,126,140,145,144,142,139,136,134,133,132][dt]:132;
 if(n>=482)dest=[132,132.5,134,136,141,147,156,170,190,215,246][n-482];
 const shift=round(dest-p.y),x=600,w=708;
 backdrop(n,cam);
 if(renderer.domElement.width!==w)renderer.setSize(w,872,false);
 camera.setViewOffset(1920,1080,x,-shift,w,872);
 renderer.render(cast.scene,camera);
 c.drawImage(renderer.domElement,x-ex,0);
 const fxPos=toScreen(cam,head.x,head.crown+head.r*.35);
 effects.forEach(({kind,at},i)=>{
   if(n<at||n-at>60)return;
   const effect=new Effects(),random=Math.random;Math.random=seeded(100+i);effect.play(kind);Math.random=random;
   effect.update((n-at)/30);effect.draw(c,fxPos.x-ex,fxPos.y+shift,r*.85);
 });
 const cursorY=dest+113+74*smooth((n-477)/12);
 c.save();c.shadowColor='rgba(35,27,61,.35)';c.shadowBlur=7;c.shadowOffsetY=3;
 c.drawImage(fist,round(m.x-ex-41),round(cursorY-35));c.restore();
 if(debug)console.log(n,'head from',round(p.y),'to',round(dest),'hand',round(cursorY));
 return cv;
}
window.output=async n=>{
 const original=await getOriginal(n);c.drawImage(original,0,0);
 const result=render(n);
 const blob=await new Promise(r=>result.toBlob(r,'image/png'));
 const res=await fetch('/write',{method:'POST',headers:{name:'n'+n+'.png'},body:blob});if(!res.ok)throw Error('write');
};
