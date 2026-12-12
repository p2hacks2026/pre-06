// Maintain exact timing and audio. Use the new BT.709 sample entry and bitstream.
import {readFileSync as read,writeFileSync as write} from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
let src=read(process.env.PV05),fix=read('wipe.mp4'),film=read('master.mp4');
const cat=a=>Buffer.concat(a),u=(b,i)=>b.readUInt32BE(i);
function n(v){let b=Buffer.alloc(4);b.writeUInt32BE(v);return b}
function box(k,...a){return cat([n(8+a.reduce((s,b)=>s+b.length,0)),Buffer.from(k,'latin1'),...a])}
function list(b,i=0){
 const out=[];while(i<b.length){
   let size=u(b,i);assert(size>=8&&i+size<=b.length,'box');
   out.push([b.toString('latin1',i+4,i+8),b.subarray(i,i+size)]);i+=size;
 }return out;
}
function get(b,k,i=8){return list(b,i).find(([kind])=>kind===k)[1]}
function stbl(b){return ['trak','mdia','minf','stbl'].reduce((c,k)=>get(c,k),get(b,'moov',0))}
const old=stbl(src);
const avcc=b=>get(get(get(b,'stsd'),'avc1',16),'avcC',86);
const graded=stbl(film);let cfg=avcc(graded);
const config=cfg,cut=stbl(fix);
assert(cfg.subarray(8,8+47).equals(avcc(cut).subarray(8,8+47)),'New cut must use identical AVC settings');
function array(b,k,skip=16){let d=get(b,k);return Array.from({length:(d.length-skip)/4},(_,i)=>u(d,skip+i*4))}
function runs(b){let d=array(b,'ctts'),a=[];for(let i=0;i<d.length;i+=2)a.push(...Array(d[i]).fill(d[i+1]));return a}
const sizes=array(old,'stsz',20),offs=array(old,'stco');
assert.equal(sizes.length,2280);assert.equal(offs.length,2280);
const before=1410,end=1660;
const packets=(name,buf)=>JSON.parse(execFileSync(process.env.FFPROBE,['-v','error','-select_streams','v','-show_entries','packet=size,pos,pts,dts,flags','-of','json',name],{maxBuffer:4e6})).packets.map(({pos,size})=>buf.subarray(+pos,Number(pos)+Number(size)));
const all=packets('master.mp4',film);
const replacement=[...all.slice(0,before),...packets('wipe.mp4',fix),...all.slice(end)];
assert.equal(replacement.length,2280);
let pts=[...runs(graded).slice(0,before),...runs(cut),...runs(graded).slice(end)];
assert.equal(pts.length,2280);
assert.deepEqual(pts.map((v,i)=>v/3000+i-2).sort((a,b)=>a-b),Array.from({length:2280},(_,i)=>i));
let r=[];
for(let x of pts){if(r.at(-1)===x)r[r.length-2]++;else r.push(1,x)}
const keys=[...array(graded,'stss').filter(v=>v<=before),...array(cut,'stss').map(v=>v+before),...array(graded,'stss').filter(f=>f>end)];
console.log('IDR samples',keys.join(', '));assert(keys.includes(end+1));
const mod={
 stss:box('stss',n(0),n(keys.length),...keys.map(n)),
 stsz:box('stsz',n(0),n(0),n(sizes.length),...replacement.map(x=>n(x.length))),
 stsd:get(graded,'stsd'),
 ctts:box('ctts',n(0),n(r.length/2),...r.map(n)),avcC:config,
};
const sizesChanged=[0];
const origData=get(src,'mdat',0),first=origData.byteOffset-src.byteOffset+8;
let pos=first,parts=[];
for(let i=0;i<replacement.length;i++){
 const off=offs[i];assert(off>=pos);
 parts.push(src.subarray(pos,off),replacement[i]);pos=off+sizes[i];sizesChanged.push(sizesChanged.at(-1)+replacement[i].length-sizes[i]);
}
parts.push(src.subarray(pos,first+origData.length-8));
const data=box('mdat',...parts),ftyp=get(src,'ftyp',0);
function remap(offset,delta){
 let i=0;while(i<replacement.length&&offs[i]<offset)i++;
 return offset+delta+sizesChanged[i];
}
const descend={moov:8,trak:8,mdia:8,minf:8,stbl:8,stsd:16,avc1:86};
function rebuild(key,b,delta,video=false){
 if(key==='trak')video=get(get(b,'mdia'),'hdlr').toString('ascii',16,20)==='vide';
 if(key==='stco'){
   const c=Buffer.from(b);
   for(let i=16;i<b.length;i+=4)c.writeUInt32BE(remap(u(b,i),delta),i);
   return c;
 }
 if(video&&mod[key])return mod[key];
 let skip=descend[key];if(!skip)return b;
 return box(key,b.subarray(8,skip),...list(b,skip).map(([k,v])=>rebuild(k,v,delta,video)));
}
const meta=get(src,'moov',0),newLen=rebuild('moov',meta,0).length;
const finalMeta=rebuild('moov',meta,ftyp.length+newLen+8-first);
const output=cat([ftyp,finalMeta,data]);
assert.equal(output.length,ftyp.length+newLen+data.length);
write('final.mp4',output);
console.log('MP4 size',output.length,'keyframes',keys.join(', '),'pps',config.toString('hex'));
