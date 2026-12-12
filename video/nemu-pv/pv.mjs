import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const project = JSON.parse(readFileSync('project.json', 'utf8'));
const { width, height, fps, frames, scenes } = project;
const ffmpeg = process.env.FFMPEG || resolve('node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe');
const ffprobe = process.env.FFPROBE || resolve('node_modules/@ffprobe-installer/win32-x64/ffprobe.exe');
const media = id => resolve('media/NEMU. PV ' + id + '.mp4');
const run = (...args) => execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-n', ...args], { stdio: 'inherit' });
const digest = data => createHash('sha256').update(data).digest('hex');
const audioHash = path => digest(execFileSync(ffmpeg, ['-v', 'error', '-i', path,
  '-map', '0:a:0', '-c:a', 'copy', '-f', 'adts', '-'], { maxBuffer: 16e6 }));

function probe(path, count = frames) {
  const info = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', path]));
  const v = info.streams.find(s => s.codec_type === 'video');
  assert(v && v.width === width && v.height === height, path + ' サイズ');
  assert.equal(Number(v.nb_frames), count, path + ' フレーム数');
  assert.equal(v.avg_frame_rate, fps + '/1', path + ' フレームレート');
  assert(Math.abs(Number(v.duration) - count / fps) < 0.001, path + ' 尺');
  assert(Math.abs(Number(v.start_time)) < 0.001, path + ' 開始時刻');
  if (count === frames) {
    const a = info.streams.find(s => s.codec_type === 'audio');
    assert(a && a.codec_name === 'aac' && Number(a.sample_rate) === 48000 && a.channels === 2, 'AAC stereo 48kHz');
  }
  console.log(path, count + ' frames', v.color_range, v.color_space);
  return v;
}

function verify(id) {
  const file = media(id);
  assert(existsSync(file), '素材ZIPの media フォルダをここに展開してください。' + file);
  assert.equal(digest(readFileSync(file)), project.sha256[id], '素材の SHA-256 が違います。' + file);
  return probe(file);
}

// Compare H.264 packets in presentation order, independent of the MP4 container.
function packets(path) {
  const data = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_packets',
    '-show_data_hash', 'sha256', '-show_entries', 'packet=pts,data_hash', '-of', 'json', path],
    { maxBuffer: 8e6 });
  return JSON.parse(data).packets.sort((a,b) => a.pts - b.pts).map(p => p.data_hash);
}

function verifyClips() {
  const original = packets(media('06'));
  const parts = scenes.flatMap(s => packets('out/clips/' + s.name + '.mp4'));
  assert.equal(original.length, frames);
  assert.equal(parts.length, frames);
  original.forEach((value,i) => assert.equal(parts[i], value, '異なるフレーム ' + i));
  assert.equal(audioHash('out/clips/audio.m4a'), audioHash(media('06')), '分離した音声が異なります');
  console.log(frames, 'video packets and AAC match PV 06');
}

function split() {
  verify('06');
  const folder = 'out/clips';
  assert(!existsSync(folder), 'out/clips は既にあります。別の場所に移してから分割してください。');
  mkdirSync(folder, { recursive: true });
  run('-i', media('06'), '-map', '0:v:0', '-c:v', 'copy', '-f', 'segment',
    '-avoid_negative_ts', 'disabled', '-segment_frames', scenes.slice(1).map(s => s.start).join(','),
    '-reset_timestamps', '1', '-segment_format_options', 'video_track_timescale=90000', folder + '/%02d.mp4');
  const list = [];
  for (const [i, scene] of scenes.entries()) {
    const count = (scenes[i + 1]?.start ?? frames) - scene.start;
    const path = folder + '/' + scene.name + '.mp4';
    renameSync(folder + '/' + String(i).padStart(2, '0') + '.mp4', path);
    probe(path, count);
    list.push("file '" + scene.name + ".mp4'", 'duration ' + (count / fps).toFixed(9));
  }
  writeFileSync(folder + '/clips.ffconcat', ['ffconcat version 1.0', ...list, ''].join('\n'));
  run('-i', media('06'), '-map', '0:a:0', '-c:a', 'copy', folder + '/audio.m4a');
  verifyClips();
}

const [command, candidate] = process.argv.slice(2);
if (command === 'split') {
  split();
} else if (command === 'verify-clips') {
  verify('06');
  verifyClips();
} else if (command === 'check') {
  verify('06');
  if (existsSync(media('05'))) {
    verify('05');
    assert.equal(audioHash(media('05')), audioHash(media('06')), 'PV 05 と 06 の音声が違います');
  }
  if (candidate) {
    const v = probe(candidate);
    assert.equal(v.color_space, 'bt709');
    assert.equal(v.color_range, 'tv');
    assert.equal(audioHash(candidate), audioHash(media('06')), 'PV 06 から音声が変わっています');
    run('-i', candidate, '-f', 'null', '-');
  }
  console.log('OK');
} else {
  console.log('node pv.mjs check [out/movie.mp4]  |  node pv.mjs split  |  node pv.mjs verify-clips');
  process.exitCode = 1;
}
