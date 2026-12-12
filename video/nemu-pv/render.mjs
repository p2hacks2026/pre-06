// Preview the three custom scenes in a local browser. No remote requests.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extname, resolve } from 'node:path';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const jobs = {
  intro: {entry:'intro.js', first:0, count:208, sample:60},
  touch: {entry:'stage.ts', first:208, count:554, sample:439},
  calendar: {entry:'calendar.js', first:0, count:311, sample:180},
};
const [scene, selection] = process.argv.slice(2);
assert(Object.hasOwn(jobs,scene), 'node render.mjs intro|touch|calendar [60,70|all]');
const { entry, first, count, sample } = jobs[scene];
const frames = selection === 'all' ? Array.from({length:count},(_,i)=>i+first)
  : selection ? selection.split(',').map(Number) : [sample];
assert(frames.every(n=>Number.isInteger(n) && n>=first && n<first+count), 'フレーム番号を確認してください');
const repo = resolve(process.env.PV_REPO || '../..');
const assets = resolve(process.env.PV_ASSETS || repo + '/app/public');
const model = readFileSync(assets+'/models/nemu.vrm');
assert.equal(model.subarray(0,4).toString(),'glTF','Git LFS で nemu.vrm を取得してください');
if (scene!=='calendar') assert(existsSync('media/plates/bg.png'),'素材 ZIP の media/plates が必要です');

// The original opening and the interaction scenes used different versions of the actor.
const revision = scene==='intro' ? '58be48f8a39119fc72c68f8df096cfb91f9d93df'
  : 'f51ec1270e8a861df16b3c9e7957e2fb3048ce89';
const work = resolve('.work',scene);
const out = resolve('out',scene);
mkdirSync(work,{recursive:true});
mkdirSync(out,{recursive:true});
try {
  execFileSync('git',['-C',repo,'archive','--format=tar','--output='+work+'/app.tar',revision,'app/src']);
} catch (cause) {
  throw new Error('README の git fetch 手順で描画用のコミットを取得してください。',{cause});
}
execFileSync('tar',['-xf',work+'/app.tar','-C',work]);
cpSync(work+'/app/src',work+'/src',{recursive:true});
cpSync('scenes',work,{recursive:true});
if (scene==='intro') {
  const vrm = work+'/src/characters/vrm.ts';
  const src = readFileSync(vrm,'utf8')
    .replace('const TEXTURE_MAX = 2048;', 'const TEXTURE_MAX = 4096;')
    .replace('let nextBlink = 2;', 'let nextBlink = 2.5467;')
    .replace('nextBlink = m.time + 2 + random() * 3;', 'nextBlink = m.time<4?5.760:10;');
  writeFileSync(vrm,src);
}
execFileSync(resolve('node_modules/@esbuild/win32-x64/esbuild.exe'),
  [entry,'--bundle','--format=esm','--define:import.meta.env.BASE_URL="/"','--outfile=bundle.js'],
  {cwd:work,stdio:'inherit'});

const types = {'.css':'text/css','.js':'text/javascript','.png':'image/png','.woff2':'font/woff2',
  '.woff':'font/woff','.vrm':'application/octet-stream'};
const origin = 'http://127.0.0.1';
const browser = await chromium.launch({
  ...(process.env.EDGE_PATH ? {executablePath:process.env.EDGE_PATH} : {channel:'msedge'}),
  headless:true, args:['--disable-background-networking','--enable-unsafe-swiftshader',
    '--disable-sync','--disable-extensions','--disable-background-timer-throttling','--disable-renderer-backgrounding']
});
try {
  const page = await browser.newPage();
  page.on('pageerror',error=>console.error(error));
  await page.route('**/*', async route=>{
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin!==origin) return route.abort();
    const p = url.pathname.slice(1);
    if (!p) return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/fonts/800.css"><link rel="icon" href="data:,">'+
      '<canvas width=1920 height=1080></canvas><script type=module src="/bundle.js"></script>'});
    if (p==='write' && request.method()==='POST') {
      const name=request.headers().name;
      assert(/^[fcn]\d+\.png$/.test(name));
      writeFileSync(resolve(out,name),request.postDataBuffer());
      return route.fulfill({body:'ok'});
    }
    let file;
    if (p==='bundle.js') file=work+'/bundle.js';
    else if (/^fonts\/[\w./-]+$/.test(p) && !p.includes('..')) file='node_modules/@fontsource/line-seed-jp/'+p.slice(6);
    else if (/^(nemu|nelka)-avatar\.png$/.test(p) || p==='models/nemu.vrm') file=assets+'/'+p;
    else if (/^(bg|orig\d+|in\/o\d+)\.png$/.test(p)) file='media/plates/'+p;
    if (!file || !existsSync(file)) return route.fulfill({status:404});
    return route.fulfill({path:resolve(file),contentType:types[extname(file)]});
  });
  await page.goto(origin);
  await page.waitForFunction(()=>!!window.prepare);
  await page.evaluate(()=>window.prepare(1,0));
  for (let i=0;i<frames.length;i+=10) {
    await page.evaluate(async ns=>{for(const n of ns) await window.output(n)},frames.slice(i,i+10));
    console.log(scene, Math.min(i+10,frames.length)+'/'+frames.length);
  }
} finally {
  await browser.close();
}
