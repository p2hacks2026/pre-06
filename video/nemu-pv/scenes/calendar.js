import {bake,seeded,STAGE,getGl,camAt,viewOf,toScreen,PX_PER_METER,Effects,Vector3,beatPhase,BEAT} from './lib';
const cv=document.querySelector('canvas'),c=cv.getContext('2d',{willReadFrequently:true});
const {min,max,abs,cos,sin,exp,PI,round,floor}=Math;
const clip=v=>min(1,max(0,v)),ease=x=>clip(x)**2*(3-2*clip(x));
const span=(n,a,b)=>ease((n-a)/(b-a)),lerp=(a,b,t)=>a+(b-a)*t;
const C='#6246c9',ink='#291f42',violet='#392965',gray='#776d90',line='#e6e1f1',white='#ffffff';
const event='発表リハーサル',request='「13日の15時に、発表リハーサルを入れて」',quote='予定が近づいたら、リマインドもするよ。',oldLine='本気を出せば、有能なんだよね。……本気を出せば。';
const load=async src=>{const i=new Image();i.src=src;await i.decode();return i};
let avatar,brother,stage,debug,actor,current,now=0,marks={},tips=[],keys=[];
const {camera,renderer}=getGl(),pre=60;
const action=(at,run)=>({at:(at+pre)/30,run});
const press=(name,x,y)=>a=>a.pressForAction(x/1.5,y/1.5,()=>{marks[name]=now+1;a.release()},flag=>marks[name+'End']=[now+1,flag]);
const cues=[
 action(-60,a=>{a.setDynamicIdle(false);a.setEmotion('neutral')}),
 action(12,a=>a.lookAt({x:620,y:210})),
 action(38,press('open',1180,646)),
 action(86,a=>a.typeText(event,undefined,txt=>keys.push([now+1,txt]),flag=>marks.typed=[now+1,flag])),
 action(138,press('save',1176,730)),
 action(184,a=>{a.lookAt(null);a.react('success')}),
 action(197,a=>a.talking=true),action(301,a=>a.talking=false)
];
window.prepare=async(q,style)=>{
 debug=style;
 await document.fonts.load('800 36px "LINE Seed JP"','カレンダーに予定を入れる日時の登録からリマインドまで 0123456789月火水木金土日今日時間追加保存を追加しましたなし通知分前タイトル未定入力中ネムネルカミュージックごみ箱発表資料新しい予定です'+event+request+quote+oldLine+'で、ウィンドウのふちに座って休憩、と。');
 [avatar,brother]=await Promise.all(['nemu','nelka'].map(s=>load('/'+s+'-avatar.png')));
 stage=await bake(12.6,cues,{startX:944,tick:(a,t)=>{now=round(t*30)-pre;if(now>=0){const tip=k=>{const p=a.typingTip(k);return p?[round(p.x*1.5),round(p.y*1.5)]:[]};tips[now]=[tip('left'),tip('right')]}}});
 console.log('events',JSON.stringify({marks,keys}));
 console.log('pose',JSON.stringify([0,35,50,60,78,95,100,121,143,155,161,171,182,210,260,280].map(i=>[i,round(stage.heads[i+pre].x*1.5),round(stage.heads[i+pre].y*1.5),...tips[i]])));
 camera.left=0;camera.right=1280/PX_PER_METER;camera.top=720/PX_PER_METER;camera.bottom=0;camera.updateProjectionMatrix();
 camera.setViewOffset(1920,1080,820,180,1100,900); renderer.setSize(1100,900,false);
};
function person(n){
 const f=n+pre;
 stage.pose(f);
 const e=stage.vrm.expressionManager;
 for(const d of e.expressions)d.weight=0;
 const blink=min(...[23,80,130,216,282].map(i=>abs(n-i-.5)));
 const mouth= [0,.48,.88,.68,.93,.3,.86,.62,.15,.56,.8,0,0,.16,.68,.85,.31,.56,.24,.64,.37,0][floor((n-194)/4.4)]||0;
 if(n>=187&&n<211)e.setValue('happy',1);
 else if(n>287)e.setValue('happy',1);
 else if(blink<1)e.setValue('blink',1);
 else if(blink<2)e.setValue('sleepy',1);
 if(mouth&&n>=211)e.setValue('aa',mouth);
 e.update();for(let m of stage.vrm.materials)m.update?.(0);
 renderer.render(stage.scene,camera);
 c.drawImage(renderer.domElement,820,180);
}
function rr(x,y,w,h,r,col,stroke,lw=2){
 c.beginPath();c.roundRect(x,y,w,h,r);if(col){c.fillStyle=col;c.fill()}if(stroke){c.strokeStyle=stroke;c.lineWidth=lw;c.stroke()}
}
function shade(f,blur=18,offset=6,col='#38226833'){c.save();c.shadowColor=col;c.shadowBlur=blur;c.shadowOffsetY=offset;f();c.restore()}
function stroke(x1,y1,x2,y2,col,lw=2){c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.strokeStyle=col;c.lineWidth=lw;c.stroke()}
function circle(x,y,r,col,edge,lw=2){c.beginPath();c.arc(x,y,r,0,2*PI);if(col){c.fillStyle=col;c.fill()}if(edge){c.strokeStyle=edge;c.lineWidth=lw;c.stroke()}}
function text(s,x,y,sz,color=ink,align='left',gap=0){
 c.font='800 '+sz+'px "LINE Seed JP", "Segoe UI Emoji", sans-serif';c.letterSpacing=gap+'px';c.textAlign=align;c.textBaseline='middle';c.fillStyle=color;
 const m=c.measureText(s);c.fillText(s,x,y+(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)*.5);return m.width
}
function group(x,y,s,opacity,fn,rot=0){if(opacity<=0||s<=0)return;c.save();c.globalAlpha*=clip(opacity);c.translate(x,y);c.scale(s,s);c.rotate(rot);fn();c.restore()}
function pop(age){return 1-exp(-.21*max(0,age))*cos(.31*max(0,age))}
function icon(k,x,y,sz,col=C){
 const path={
 mic:'M8 5a4 4 0 0 1 8 0v7a4 4 0 0 1-8 0z M4 11a8 8 0 0 0 16 0 M12 19v4 M8 23h8',
 clock:'M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0 M12 6v6l4 2',
 bell:'M5 10a7 7 0 1 1 14 0c0 6 2.5 5 2.5 8h-19C2.5 15 5 16 5 10M10 21a2.5 2.5 0 0 0 4 0 M12 1v2',
 check:'M3 12l6 6L21 5',plus:'M3 12h18M12 3v18',prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',
 }[k];
 group(x,y,sz/24,1,()=>{c.translate(-12,-12);c.lineCap=c.lineJoin='round';c.lineWidth=2.3;c.strokeStyle=col;c.stroke(new Path2D(path))})
}
function calIcon(x,y){
 group(x,y,1,1,()=>{rr(-18,-16,36,34,7,white,C);rr(-18,-16,36,12,[6,6,0,0],C);
 for(let s of [-9,9])rr(s-2,-21,4,10,2,'#ff9fbe');text('13',0,7,15,C,'center')})
}
function sparkle(x,y,s,color,edge){
 group(x,y,s,1,()=>{const p=new Path2D('M0 -1 Q0.12 -0.12 1 0 Q0.12 0.12 0 1 Q-0.12 0.12 -1 0 Q-0.12 -0.12 0 -1Z');c.fillStyle=color;c.fill(p);if(edge){c.lineWidth=.06;c.strokeStyle=edge;c.stroke(p)}})
}
function desktop(n){
 const lin=c.createLinearGradient(0,0,0,1008);lin.addColorStop(0,'#cfe3ff');lin.addColorStop(540/1008,'#e7dcff');lin.addColorStop(1,'#ffe0ef');c.fillStyle=lin;c.fillRect(0,0,1920,1080);
 const beat=exp(-beatPhase((n+1099)/30)*BEAT*9);
 let f=n+1734;
 [[150,140,110,'#ffffff80'],[1050,110,150,'#ffd6ec8c'],[860,430,90,'#ffffff66'],[330,480,130,'#d6cdff80'],[620,80,70,'#ffffff80'],[1190,520,100,'#ffd6ec73'],[470,260,60,'#d6cdff66']].forEach(([x,y,r,col],i)=>{
   let dx=sin(f/80+i*1.7)*14; x=1.5*(x+dx);y=1.5*(y-dx*.6);r*=1.5*(1+beat*.07*(i%2?1:.5));
   const grad=c.createRadialGradient(x,y,0,x,y,r*.99);grad.addColorStop(0,col);grad.addColorStop(1,col.slice(0,7)+'00');c.fillStyle=grad;c.fillRect(x-r,y-r,r*2,r*2)
 });
 [[240,300],[700,210],[980,300],[1130,180],[90,560],[560,520],[400,90]].forEach(([x,y],i)=>{
   let tw=.55+.45*sin(f/9+i*2.1);sparkle(1.5*x,1.5*y,13.5*(.7+tw*.5+beat*.3),'rgba(255,255,255,'+(.5+tw*.4)+')')
 });
 [['🗂️','発表資料'],['🎵','ミュージック'],['🗑️','ごみ箱']].forEach(([ico,title],i)=>{const y=45+i*129;shade(()=>rr(65,y,69,69,18,'#ffffffb8'),12,4,'#6246c926');c.font='39px "Segoe UI Emoji"';c.textAlign='center';c.textBaseline='middle';c.fillText(ico,99,y+34);text(title,99,y+85,15,'#4a3f72','center')});
 rr(0,1008,1920,72,0,'#ffffffb8');stroke(0,1008,1920,1008,'#6246c920',1.5);
 [C,'#ff8fbf','#7fc8ff','#ffcf7a','#9be3b8','#c7b8ff'].forEach((co,i)=>rr(795+i*57,1026,36,36,10,i?co+'bf':co));
 text('23:58',1884,1033,18,'#4a3f72','right');text('2026/12/11',1884,1059,18,'#4a3f72','right');
}
function tag(n){
 let p=pop(n+2);
 group(60-72*(1-p),115,1,1-span(n,299,311),()=>{
  shade(()=>{circle(37,0,35,'#ffcf7a',white,4);rr(92,-59,576,72,37,C,white,4)},17,6,'#39286f46');
  text('4',37,-1,40,'#432c03','center');text('カレンダーに予定を入れる',118,-23,44,white);
  rr(90,21,445,40,22,'#fffffff0');text('予定の登録からリマインドまで',108,41,24,C);
 },-(1-p)*.12)
}
function requestBox(n){
 const a=pop(n-11),alpha=span(n,11,16)*(1-span(n,112,123));if(alpha<=0)return;
 let s=request.slice(0,Math.ceil(request.length*clip((n-14)/40)));
 c.font='800 40px "LINE Seed JP"';c.letterSpacing='.25px';
 const w=120+c.measureText(s).width;
 group(1300,107,.9+.10*a,alpha,()=>{
  shade(()=>rr(-w/2,-50,w,100,50,'#fffffffb'),32,9);
  circle(54-w/2,0,36,'#ff8fbf');icon('mic',54-w/2,0,39,white);text(s,99-w/2,0,40,ink,'left',.25)
 })
}
function caption(n){
 const old=n<30,start=191;
 const out=old?1-span(n,23,30):span(n,start-3,start+3)*(1-span(n,299,310));
 if(out<=0)return;
 let s=old?oldLine:quote,anim=old?1:pop(n-start+3);
 const width=846,height=old?136:82,by=1046-height,ax=old?1392:528,ay=old?956:983,bx=old?480:594;
 const color=old?'#4f6fd8':C;
 group(960,974+(1-anim)*30,.9+.1*anim,out,()=>{
  c.translate(-960,-974);
  shade(()=>rr(bx,by,width,height,old?[30,8,30,30]:[8,30,30,30],'#fffffff0'),30,10);
  shade(()=>circle(ax,ay,50,white,color,4),18,6);
  c.save();c.beginPath();c.arc(ax,ay,43,0,PI*2);c.clip();c.drawImage(old?brother:avatar,ax-43,ay-43,86,86);c.restore();
  const nameW=old?108:84,lx=old?bx+width-nameW:bx;
  rr(lx,by-44,nameW,38,22,color);text(old?'ネルカ':'ネム',lx+nameW/2,by-26,26,white,'center');
  if(old){text(s.slice(0,19),bx+28,by+41,40,'#32283c','left',.4);text(s.slice(19),bx+28,by+95,40,'#32283c','left',.4)}
  else{let shown=floor(clip((n-start)/81)*s.length);text(s.slice(0,shown),bx+28,by+41,40,'#32283c','left',.4)}
 })
}
function month(n){
 text('2026年 12月',254,374,34,violet);icon('prev',542,374,26);icon('next',596,374,26);
 let color=i=>i===0?'#db587f':i===6?'#5179c5':gray;
 [...'日月火水木金土'].forEach((d,i)=>text(d,267+i*54,452,23,color(i),'center'));
 for(let j=0;j<35;j++){
  let i=j%7,d=j-1,x=267+i*54,y=518+floor(j/7)*63,day=d<1?d+30:d>31?d-31:d;
  if(d===13)circle(x,y,26,C);if(d===11)circle(x,y,24,null,'#b3a1f3',2.6);
  text(String(day),x,y,24,d===13?white:d<1||d>31?'#c0bcd0':i===6||i===0?color(i):ink,'center');
  if(d===13&&n>=marks.save)circle(x,y+19,3.6,'#ffda81');
 }
}
function appointment(n){
 const a=marks.open,b=marks.save,t=span(n,a,a+8),u=span(n,b,b+8);
 text('12月13日（日）',692,376,39,ink);
 const rows=['14:00','15:00','16:00'];
 group(0,0,1,1-t+u,()=>{
  rows.forEach((s,i)=>{
   const y=471+i*114;text(s,694,y,26,i===1?C:gray);
   stroke(787,y,1218,y,line);stroke(802,y,802,y+114,line,2);
  });
  if(n<b){
    rr(814,586,401,107,13,'#eee9ff');
    group(1091,646,1-.07*exp(-abs(n-a)*.7),1,()=>{
     rr(-120,-33,240,66,32,C);icon('plus',-86,0,26,white);text('予定を追加',16,-1,30,white,'center')
    });
  }else{
    group(1015,640,.94+.06*pop(n-b),1,()=>{
     rr(-201,-54,402,108,13,'#e9e2ff');rr(-201,-54,9,108,[9,0,0,9],C);
     text(event,-169,-21,33,C);
     const b=span(n,228,240);rr(-182,0,231,43,21,'rgba(255,220,140,'+.94*b+')');
     group(-155,21,1+.16*b,1,()=>icon('bell',0,0,23,b>.55?'#67400a':C),sin((n-230)*.67)*.43*b*(1-span(n,248,264)));text('10分前に通知',-131,20,24,b>.55?'#67400a':'#574594')
    });
    group(935,796,.93+.07*pop(n-b-4),span(n,b+4,b+11),()=>{
     rr(-234,-32,468,64,32,'#207751');icon('check',-191,0,30,white);
     text('予定を追加しました',16,0,29,white,'center')
    });
  }
 });
 group(0,16*(1-t)-10*u,1,t*(1-u),()=>{
  let typed=keys.filter(row=>row[0]<=n).at(-1)?.[1]||'';
  rr(684,443,520,88,16,'#f5f2ff',n<133?'#9474e9':'#e9e3fa',3);
  let width=text(typed||'タイトル',709,488,39,typed?ink:'#ada4be');
  if(n<133&&(n<121||n%22<11))rr(709+(typed?width+4:0),463,3,50,1,C);
  icon('clock',705,585,30);text('15:00  –  16:00',742,585,32);
  icon('bell',705,657,30);text('10分前に通知',742,657,29);
  group(1129,730,1-.08*exp(-abs(n-b)*.5),span(n,124,135),()=>{
    rr(-86,-34,172,68,33,C);text('保存',0,-1,32,white,'center')
  });
 });
}
function app(n){
 const p=pop(n-15);group(737,550+45*(1-p),.89+.11*p,span(n,15,22),()=>{
   c.translate(-737,-550);
   shade(()=>rr(184,212,1086,652,25,'#fcfaff','#cec2e4',2),46,16,'#41216639');
   rr(185,213,1084,76,[25,25,0,0],'#f3eff9');stroke(186,289,1268,289,line);
   calIcon(235,251);text('カレンダー',274,251,29);
   stroke(1089,251,1107,251,gray);rr(1154,242,18,18,3,null,gray,2);stroke(1214,243,1230,259,gray);stroke(1230,243,1214,259,gray);
   rr(186,291,461,570,[0,0,0,24],'#f9f7fe');stroke(646,291,646,864,line);
   month(n);appointment(n)
 });
}
function keyboard(n){
 let p=pop(n-84),alpha=span(n,84,92)*(1-span(n,124,134));if(alpha<=0)return;
 group(1194,676+10*(1-p),.80+.20*p,alpha,()=>{
   c.transform(1,0,-.28,.61,0,0);
   shade(()=>rr(-108,-40,216,87,12,'#7263c8'),12,8);rr(-109,-48,218,87,12,'#ded7ff',white,2);
   let tap=keys.findIndex(([f])=>n>=f&&n<=f+2);
   for(let i=0;i<3;i++)for(let j=0;j<10;j++){
    const on=tap>=0&&i===tap%3&&j===[4,6,5,3,4,6,5][tap];rr(-99+j*20,-39+i*20,17,16,3,on?'#ff90bd':white)
   }
   rr(-61,22,122,10,4,white)
 })
}
function ripples(n){
 for(let [x,y,f] of [[1180,646,marks.open],[1176,730,marks.save]]){
  let t=clip((n-f)/12);if(t>0&&t<1)group(x,y,1,1-t,()=>{circle(0,0,12+46*t,null,'#8a6aef',6-4*t);circle(0,0,5+15*t,'#ffce77bb')})
 }
 let at=n-181;
 if(at>=0&&at<44){
  let h=stage.heads[n+pre],alpha=span(at,0,6)*(1-span(at,26,44));
  for(let [j,dx,dy] of [[0,-127,-66],[1,-47,-130],[2,100,-95],[3,140,-10]]){
    let s=alpha*(.84+.23*sin(at*.45+j*1.7));
    sparkle(1.5*h.x+dx,1.5*h.y+dy-at*.6,(j%2?18:24)*s,'#ffda77','#82569f')
  }
 }
}
function draw(n){
 desktop(n);c.save();c.translate(116,0);app(n);keyboard(n);person(n);ripples(n);c.restore();requestBox(n);tag(n);caption(n);
}
window.output=async n=>{
 current=n;draw(n);
 const blob=await new Promise(r=>cv.toBlob(r,'image/png'));
 const res=await fetch('/write',{method:'POST',headers:{name:'c'+String(n).padStart(3,'0')+'.png'},body:blob});if(!res.ok)throw Error('write');
};
