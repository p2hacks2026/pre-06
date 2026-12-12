import fs from 'node:fs';import assert from 'node:assert/strict';
const bytes=1920*1080*3/2,source=fs.readFileSync('old.yuv'),get=n=>source.subarray((n-1950)*bytes,(n-1949)*bytes);
assert.equal(source.length,bytes*128);
const output=fs.openSync('repair.yuv','w');
const planes=[[0,1,1920],[2073600,2,960],[2592000,2,960]];
function rect(a,b,x0,y0,x1,y1){
 for(const [off,s,stride] of planes)for(let y=y0;y<y1;y+=s){
   const k=off+stride*y/s+x0/s;
   b.copy(a,k,k,k+(x1-x0)/s)
 }
}
function steady(n){
 const f=Buffer.from(get(2030));
 // Use the complete body and its shadow from the corresponding source pose.
 // Keep the window stationary and retain the completed second subtitle line.
 if(n<2031){
  rect(f,get(n),366,396,836,1080);
  if(n<2028)rect(f,get(2030),502,974,692,1030);
 }else{
  // Remove the small onset of the outgoing camera move from the turn.
  const b=get(n);
  for(const [off,s,stride] of planes)for(let y=416;y<908;y+=s){
   const k=off+stride*y/s;
   for(let x=380;x<832;x+=s){
     const i=k+x/s;
     const weight=Math.min(1,(x-380)/24,(832-x)/24,(y-416)/24,(908-y)/24);
     const v=s===1?b[i+1]:(b[i]+b[i+1])/2;
     f[i]=Math.round(f[i]+(v-f[i])*weight)
   }
  }
 }
 return f
}
for(let n=2009;n<2068;n++){
 let f=get(n);
 if(n>=2031&&n<=2053){
   const pose=n<2034?2031:n<=2043?4064-n:n-23;
   f=steady(pose);
 }else if(n===2054||n===2055)f=get(n-23);
 assert.equal(fs.writeSync(output,f),bytes);
}
fs.closeSync(output);
