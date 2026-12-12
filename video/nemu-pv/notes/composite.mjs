import {openSync as open,readSync,writeSync,statSync,closeSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const W=1920,H=1080,w=1088,h=872,ox=464;
const size=W*H*3/2,tile=w*h*3/2;
const get=(p,s,mode='r')=>{assert.equal(statSync(p).size,s);return open(p,mode)};
const work=get('work.yuv',size*797,'r+'),zoom=get('intro.yuv',size*5),input=get('originalcrop.yuv',tile*554),changed=get('crops.yuv',tile*554);
const a=Buffer.alloc(size),org=Buffer.alloc(tile),patch=Buffer.alloc(tile);
const load=(fd,b,i)=>assert.equal(readSync(fd,b,0,b.length,b.length*i),b.length);
const save=(n)=>assert.equal(writeSync(work,a,0,size,(n-203)*size),size);
for(let n=203;n<208;n++){load(zoom,a,n-203);save(n)}
const stats=[];
for(let n=208;n<762;n++){
 load(input,org,n-208);load(changed,patch,n-208);
 if(n>=285&&n<375){assert(org.equals(patch),'pat '+n);continue}
 load(work,a,n-203);
 let x0=w,x1=0,y0=h,y1=0,count=0;
 const cols=w/4,rows=h/4,mask=new Uint8Array(cols*rows);
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++)if(org[i]!==patch[i]){
   const j=(y>>2)*cols+(x>>2);
   mask[j]=1;count++;
   if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
 }
 const statsRow={n,rect:[x0+ox,y0,x1+ox,y1],count};
 stats.push(statsRow);
 if(count<130||n%45===0||[284,375,429,492,493,761].includes(n))console.log(statsRow);
 for(let by=0;by<rows;by++)for(let bx=0;bx<cols;bx++){
   const j=by*cols+bx;
   if(!(mask[j]||mask[j+1]||mask[j-1]||mask[j-cols]||mask[j+cols]||mask[j-cols+1]||mask[j-cols-1]||mask[j+cols+1]||mask[j+cols-1]))continue;
   for(let plane=0;plane<3;plane++){
     let stride=plane?2:1,area=plane?1+(plane-1)/4:0;
     let i=area*w*h+4*(by*w/stride+bx)/stride,k=area*W*H+(4*by*W/stride+4*bx+ox)/stride;
     for(let r=0;r<4/stride;r++){
       patch.copy(a,k,i,i+4/stride);i+=w/stride;k+=W/stride;
     }
   }
 }
 save(n);
}
[work,zoom,input,changed].forEach(fd=>closeSync(fd));writeFileSync('changes.json',JSON.stringify(stats));
console.log('Patched frames',stats.length+5);
