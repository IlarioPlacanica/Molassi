// Encodes the Movie Render Queue PNG sequences into web videos + thumbnails, driven by project.config.json.
// Input : <unreal.rendersDir>/<Sequence>/frame.####.png  (1920x1080)   override folder with env RENDERS_DIR
// Output: public/media/loop_<view>.mp4 (+ _m mobile 960x540, _poster.jpg, _thumb.jpg)
//         public/media/tr_<from>_<to>.mp4 and the reversed tr_<to>_<from>.mp4 (+ _m)
// Run   : npm run encode            all clips
//         npm run encode -- <id>    one view id, transition "from>to", or sequence name
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CFG = JSON.parse(readFileSync(path.join(ROOT, 'project.config.json'), 'utf8'));
const RENDERS = process.env.RENDERS_DIR || CFG.unreal.rendersDir;
const FPS = String(CFG.fps || 24);
const OUT = path.join(ROOT, 'public', 'media');
mkdirSync(OUT, { recursive: true });

// Loops are ping-pong encoded (0..n-1 then n-2..1) so they repeat without a jump.
// Transitions are encoded forward and reversed (the way back reuses the same render).
const JOBS = [];
// Extra shots (config.shots) are not views: they are kept as forward sources in raw/clips (not deployed) for montages.
for (const sh of CFG.shots || []) JOBS.push({ id: sh.id, out: null, seq: sh.sequence, mode: 'source' });
// A view with montage = [sequences] plays them one after the other with crossfades (e.g. interiors of several units).
for (const v of CFG.views) {
  if (v.montage && v.montage.length > 1) JOBS.push({ id: v.id, out: 'loop_' + v.id, seq: v.sequence, mode: 'montage', parts: v.montage, thumb: true });
  else JOBS.push({ id: v.id, out: 'loop_' + v.id, seq: v.sequence, mode: 'pingpong', thumb: true });
}
for (const t of CFG.transitions || []) {
  JOBS.push({ id: `${t.from}>${t.to}`, out: `tr_${t.from}_${t.to}`, seq: t.sequence, mode: 'forward' });
  JOBS.push({ id: `${t.from}>${t.to}`, out: `tr_${t.to}_${t.from}`, seq: t.sequence, mode: 'reverse' });
}

const only = process.argv[2];
// desktop and mobile sizes (renders may be bigger, e.g. 4K, and are scaled down: sharper than rendering at the target size)
const VD = (CFG.video && CFG.video.desktop) || [1920, 1080], VM = (CFG.video && CFG.video.mobile) || [960, 540];
const SIZES = [['', `${VD[0]}:${VD[1]}`], ['_m', `${VM[0]}:${VM[1]}`]];
const CRF = String((CFG.video && CFG.video.crf) || 26), CRF_M = String((CFG.video && CFG.video.crfMobile) || 26);
const X264 = ['-c:v', 'libx264', '-preset', 'slow', '-tune', 'film', '-crf', CRF, '-pix_fmt', 'yuv420p', '-g', FPS, '-bf', '0', '-movflags', '+faststart', '-an'];

function run(args) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + args.join(' '));
}

const CLIPS = path.join(ROOT, 'raw', 'clips');
const FADE = 0.6;   // seconds of crossfade between montage parts
const pngCount = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => /^frame\.\d+\.png$/.test(f)).length : 0);
const frameCount = (file) => {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-map', '0:v', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = [...(r.stderr || '').matchAll(/frame=\s*(\d+)/g)].pop();
  return m ? +m[1] : 0;
};
// forward, nearly lossless copy of a rendered sequence: lets the PNG frames be deleted and the clip be re-used later
function source(seq) {
  const dir = path.join(RENDERS, seq), out = path.join(CLIPS, seq + '.mp4');
  if (pngCount(dir)) {
    mkdirSync(CLIPS, { recursive: true });
    run(['-framerate', FPS, '-i', path.join(dir, 'frame.%04d.png'), '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p', '-an', out]);
  }
  return existsSync(out) ? out : null;
}

for (const job of JOBS) {
  if (only && ![job.id, job.seq, job.out].includes(only)) continue;
  if (job.mode === 'source') {
    const f = source(job.seq);
    console.log(f ? 'ok sorgente ' + job.seq : 'manca ' + job.seq);
    continue;
  }
  if (job.mode === 'montage') {
    const files = job.parts.map((q) => (existsSync(path.join(CLIPS, q + '.mp4')) && !pngCount(path.join(RENDERS, q)) ? path.join(CLIPS, q + '.mp4') : source(q)));
    if (files.some((f) => !f)) { console.warn('montaggio incompleto, manca:', job.parts.filter((q, i) => !files[i]).join(', ')); continue; }
    const durs = files.map((f) => frameCount(f) / +FPS);
    let chain = '', last = '[0:v]', t = 0;
    for (let i = 1; i < files.length; i++) {
      t += durs[i - 1] - FADE;
      chain += `${last}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${t.toFixed(3)}[x${i}];`;
      last = `[x${i}]`;
    }
    const inputs = files.flatMap((f) => ['-i', f]);
    for (const [suffix, scale] of SIZES) {
      const sc = `${last}scale=${scale}:flags=lanczos[o]`;
      run([...inputs, '-filter_complex', chain + sc, '-map', '[o]', '-r', FPS, ...(suffix ? X264.map((x) => (x === CRF ? CRF_M : x)) : X264), path.join(OUT, job.out + suffix + '.mp4')]);
    }
    run(['-i', files[0], '-frames:v', '1', '-vf', `scale=${VD[0]}:${VD[1]}:flags=lanczos`, '-q:v', '3', path.join(OUT, job.out + '_poster.jpg')]);
    run(['-i', files[0], '-frames:v', '1', '-vf', 'scale=320:180:flags=lanczos', '-q:v', '4', path.join(OUT, job.out + '_thumb.jpg')]);
    console.log('ok', job.out, `(montaggio di ${files.length} clip, ${durs.reduce((a, b) => a + b, 0).toFixed(1)} s)`);
    continue;
  }
  const dir = path.join(RENDERS, job.seq);
  if (!existsSync(dir)) { console.warn('manca', dir); continue; }
  const n = readdirSync(dir).filter((f) => /^frame\.\d+\.png$/.test(f)).length;
  const input = ['-framerate', FPS, '-i', path.join(dir, 'frame.%04d.png')];
  for (const [suffix, scale] of SIZES) {
    const sc = `,scale=${scale}:flags=lanczos`;
    let filter;
    if (job.mode === 'pingpong') {
      filter = `[0:v]split[f][r];[r]reverse,trim=start_frame=1:end_frame=${n - 1},setpts=PTS-STARTPTS[rv];[f][rv]concat=n=2:v=1${sc}[o]`;
    } else if (job.mode === 'reverse') {
      filter = `[0:v]reverse${sc}[o]`;
    } else {
      filter = `[0:v]null${sc}[o]`;
    }
    run([...input, '-filter_complex', filter, '-map', '[o]', '-r', FPS, ...(suffix ? X264.map((x) => (x === CRF ? CRF_M : x)) : X264), path.join(OUT, job.out + suffix + '.mp4')]);
  }
  if (job.thumb) {
    run([...input, '-frames:v', '1', '-vf', `scale=${VD[0]}:${VD[1]}:flags=lanczos`, '-q:v', '3', path.join(OUT, job.out + '_poster.jpg')]);
    run([...input, '-frames:v', '1', '-vf', 'scale=320:180:flags=lanczos', '-q:v', '4', path.join(OUT, job.out + '_thumb.jpg')]);
  }
  console.log('ok', job.out, `(${n} frame sorgente)`);
}
