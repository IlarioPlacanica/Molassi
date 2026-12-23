// Web desktop videos for hosting (GitHub Pages / Netlify): media_master/<name>.mp4 (2560x1440, ~50 Mbit/s, kept out of
// the site) -> public/media/<name>.mp4 at video.web size with a bitrate cap, so every file stays around 10 MB.
// The mobile _m files are untouched. Usage: node scripts/encode_web.mjs [name ...]   (no names = all)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8'));
const W = { size: [1920, 1080], crf: 22, maxrate: '5M', ...(CFG.video?.web || {}) };
const SRC = path.join(ROOT, 'media_master'), OUT = path.join(ROOT, 'public', 'media');
const only = process.argv.slice(2);
const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.mp4') && (!only.length || only.some((n) => f.includes(n))));
let total = 0;
for (const f of files) {
  const out = path.join(OUT, f);
  const r = spawnSync(ffmpeg, ['-y', '-v', 'error', '-i', path.join(SRC, f),
    '-vf', `scale=${W.size[0]}:${W.size[1]}:flags=lanczos`,
    '-c:v', 'libx264', '-preset', 'slow', '-tune', 'film', '-crf', String(W.crf), '-maxrate', W.maxrate, '-bufsize', W.maxrate.replace(/\d+/, (n) => 2 * n),
    '-pix_fmt', 'yuv420p', '-g', String(CFG.fps || 24), '-bf', '0', '-movflags', '+faststart', '-an', out], { stdio: 'inherit' });
  if (r.status !== 0) { console.error('ERRORE', f); process.exitCode = 1; continue; }
  const mb = fs.statSync(out).size / 2 ** 20; total += mb;
  console.log(`${f}  ${mb.toFixed(1)} MB`);
}
console.log(`totale ${total.toFixed(0)} MB, ${files.length} video`);
