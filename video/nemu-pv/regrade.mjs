// Run in an x64 Native Tools Command Prompt with MSVC and AVX2.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, statSync, copyFileSync, constants, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const ff = process.env.FFMPEG || resolve('node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe');
const probe = process.env.FFPROBE || resolve('node_modules/@ffprobe-installer/win32-x64/ffprobe.exe');
const input = resolve('media/NEMU. PV 05.mp4');
const output = resolve('out/regraded.mp4');
assert(existsSync(input), 'PV 05 が必要です');
assert(!existsSync(output), 'out/regraded.mp4 が既にあります');
const power = Number(process.argv[2] ?? 1);
assert(Number.isFinite(power) && power >= 0 && power <= 2, '補正強度は 0〜2 です');
execFileSync(process.execPath, ['pv.mjs', 'check'], { stdio: 'inherit' });
mkdirSync('.work', {recursive:true});
mkdirSync('out', {recursive:true});
const cwd = mkdtempSync(resolve('.work/grade-'));
console.log(cwd);
const run = (bin, ...args) => execFileSync(bin, args, {
  cwd, stdio: 'inherit', env: {...process.env, FFPROBE:probe, PV05:input}
});
for (const name of ['track','grade']) {
  run('cl.exe', '/nologo','/utf-8','/std:c++17','/EHsc','/O2','/fp:fast','/arch:AVX2','/openmp',
    resolve('grade',name+'.cpp'));
}
const size = 1920 * 1080 * 1.5;
const raw = (file, count) => assert.equal(statSync(join(cwd,file)).size, count * size, file);
const encode = (full) => run(ff, '-v','error','-xerror','-n','-f','rawvideo','-pix_fmt','yuv420p',
  '-s','1920x1080','-framerate','30','-i',full?'graded.yuv':'wipe.yuv',
  ...(full?['-i',input,'-map','0:v:0','-map','1:a:0','-c:a','copy']:['-an']),
  '-vf','setsar=1','-c:v','libx264','-preset','medium','-profile:v','high','-level:v','4.1',
  '-pix_fmt','yuv420p','-crf','14','-x264-params','chromaloc=1:threads='+(full?8:6)+':qpmax=17',
  ...(full?['-force_key_frames','expr:eq(n,208)+eq(n,762)+eq(n,1099)+eq(n,1410)+eq(n,1759)+eq(n,2068)']:[]),
  '-video_track_timescale','90000','-color_range','tv','-colorspace','bt709','-color_primaries','bt709',
  '-color_trc','bt709','-chroma_sample_location','center','-movflags','+faststart+write_colr',
  full?'master.mp4':'wipe.mp4');
try {
  run(ff, '-v','error','-xerror','-n','-i',input,'-map','0:v','-vsync','0','-c:v','rawvideo',
    '-pix_fmt','yuvj420p','-f','rawvideo','pv05.yuv');
  raw('pv05.yuv',2280);
  run(join(cwd,'track.exe'));
  run(join(cwd,'grade.exe'),'full',String(power));
  raw('graded.yuv',2280);
  encode(true);
  run(process.execPath, resolve('grade/wipe.mjs'));
  raw('wipe.yuv',250);
  encode(false);
  run(process.execPath, resolve('grade/pack.mjs'));
  const candidate = join(cwd,'final.mp4');
  execFileSync(process.execPath, ['pv.mjs','check',candidate], {stdio:'inherit'});
  copyFileSync(candidate,output,constants.COPYFILE_EXCL);
  console.log(output);
} finally {
  // Only large scratch files created in this run are removed.
  for (const file of ['pv05.yuv','graded.yuv','wipe.yuv']) {
    const path = join(cwd,file);
    if (existsSync(path)) unlinkSync(path);
  }
}
