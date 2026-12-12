import * as T from 'three';
import {loadVrmCharacter} from './src/characters/vrm';
const actors={};
let renderer,cam,sz;
export async function setupCast(s,withBrother){
 sz=Math.round(1152*s);
 renderer=new T.WebGLRenderer({stencil:true,alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'});
 renderer.setSize(sz,sz); renderer.localClippingEnabled=true;
 cam=new T.OrthographicCamera(-1,1,1,-1,.01,30);
 for(let who of withBrother?['nemu','nelka']:['nemu']){
   const scene=new T.Scene(),root=new T.Group();
   let seed=who==='nemu'?691:921;
   const {body,vrm}=await loadVrmCharacter('/models/'+who+'.vrm',()=>((seed=seed*16807%2147483647)/2147483647),who==='nelka'?{tuck:.2,limit:1.45,seatHands:{back:.22,open:.13,elbow:.06,wrist:.4}}:undefined);
   scene.add(root);root.add(body.object);
   scene.add(new T.AmbientLight(0xfffaff,1.32));
   const keyLight=new T.DirectionalLight(0xfffaff,1.68);keyLight.position.set(1,2,2);
   const rim=new T.DirectionalLight(0xd6ddff,.45);rim.position.set(-1,1,-1);
   scene.add(keyLight,rim);
   actors[who]={body,root,scene,vrm,time:0,shot:null,last:-1};
   console.log(who,body.height, JSON.stringify(body.head));
 }
}
export const pose=(act,t,time=5,side=1,w=1)=>({act,t,time,side,w});
export function stroke(t){
 const p=t*6.1;
 return {k:Math.min(t*5,1),t,sway:.42*Math.sin(p-.26),stroke:.77*Math.cos(p),ruffle:0,melt:Math.min(t*.36,.8),mood:t<.2?'startled':t<1.65?'smile':'melty',after:0,hand:{dx:.116*Math.sin(p),above:1.49}};
}
export function groove(t,k=1){
 return {beat:t/.8,nod:k*.88,bounce:k*.92,sway:k*.99,drift:k*.55,notice:0,bliss:k*(.6+.35*Math.sin(t*2)),legs:k};
}
function step(a,time,opt){
 const {body,root}=a,dt=1/30;
 const motion={dt,time:a.time,stride:0,moved:0,lift:0,hop:0,floating:0,floatLift:0,held:0,crouch:0,jump:null,leap:null,low:null,tap:null,poke:null,typing:null,pocket:null,scroll:null,cue:null,look:null,emotion:'neutral',idle:null,pat:null,headBump:null,groove:null,sit:null,think:null,rest:1,restTurn:null,spin:0,...opt(time)};
 body.pose(motion);
 if(motion.portrait){
   const {yaw,pitch,roll,gx,gy}=motion.portrait;
   for(const [key,ratio] of [['neck',.38],['head',.62]]) {
     const bone=a.vrm.humanoid.getNormalizedBoneNode(key);
     bone.rotateY(yaw*ratio);bone.rotateX(pitch*ratio);bone.rotateZ(roll*ratio);
   }
   body.model?.eyes?.(gx,gy);
 }
 let y=motion.lift+body.rise+motion.hop-body.drop,dy=y-root.position.y;
 root.position.y=y;
 const em=a.vrm.expressionManager;
 if(em)for(const n of ['aa','ih','ou','ee','oh'])em.setValue(n,motion.mouth===n?1:0);
 body.settle(motion,motion.stride/220,dy,y);
 a.time+=dt;
}
export function starActor(c,who,shot,t,opt,x,feet,h,az=0,tilt=0,border=true){
 let a=actors[who],{body,scene}=a;
 let f=Math.round(t*30);
 if(a.shot!==shot||f<a.last){
  a.shot=shot;a.last=-21;
  body.resetMotion?.();body.setFacing?.(0);
  body.reset?.();
 }
 for(let i=a.last+1;i<=f;i++) step(a,Math.max(0,i/30),opt);
 a.last=f;
 const plane=1152*body.height/h,cy=(feet-540)*body.height/h;
 cam.left=cam.bottom=-plane/2;cam.right=cam.top=plane/2;
 cam.position.set(10*Math.sin(az)*Math.cos(tilt),cy+10*Math.sin(tilt),10*Math.cos(az)*Math.cos(tilt));
 cam.lookAt(0,cy,0);cam.updateProjectionMatrix();
 renderer.render(scene,cam);
 const track=a.vrm.humanoid.getRawBoneNode('head').getWorldPosition(new T.Vector3()).project(cam);
 window.tracking={x:track.x*576,y:540-track.y*576};
 return renderer.domElement;
}
