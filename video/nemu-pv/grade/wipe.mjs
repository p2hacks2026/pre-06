import {openSync as open,readSync,writeSync,closeSync} from 'node:fs';
import assert from 'node:assert/strict';
const input=open('graded.yuv','r'),out=open('wipe.yuv','w'),size=1920*1080*1.5;
const get=(n,buf=Buffer.alloc(size))=>{assert.equal(readSync(input,buf,0,size,n*size),size);return buf};
const prev=get(1409),curr=Buffer.alloc(size);
for(let n=1410;n<1660;n++){
  get(n,curr);
  // The calendar stays visible outside the original circular wipe through frame 1424.
  if(n<1425){
    let t=(n-1410)/15,r=1110*(1-(1-t)**2);
    for(let p=0;p<3;p++){
      const sub=p===0?1:2, start=p===0?0:2073600+(p-1)*518400,stride=1920/sub;
      for(let y=0;y<1080;y+=sub){
        let right=r>Math.abs(y-540)?Math.sqrt(r*r-(y-540)**2):0;
        let x0=Math.min(1890,Math.max(1120,Math.ceil((960+right+3)/sub)*sub));
        const index=start+y/sub*stride;
        prev.copy(curr,index+x0/sub,index+x0/sub,index+1890/sub);
      }
    }
  }
  assert.equal(writeSync(out,curr),size);
}
closeSync(out);closeSync(input);
