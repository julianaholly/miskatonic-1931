// Generates Dyer's voice lines with ElevenLabs, runs each through the 1931 radio filter,
// and writes audio/voice/<node>-<line>.mp3 plus audio/voice/index.json { key: { d: seconds, t: text } }.
// The game voices any line listed in index.json; every other line stays text only.
//
// Run: ELEVENLABS_API_KEY=... node tools/voice-gen.mjs [nodePrefix ...] [--force key ...]
//   node tools/voice-gen.mjs c1_          → chapter I (skips lines already generated with the same text)
//   node tools/voice-gen.mjs --force c1_who-1  → redo one line
// Needs ffmpeg. The key is read from ELEVENLABS_API_KEY and is never written anywhere.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { NODES } from '../src/story/act1.js';
import { radioFilter } from './radio-filter.mjs';

const VOICE_ID = '8mzjph6g2Ps3CDud5zDb'; // "Dyer 1931": designed with ElevenLabs Voice Design (1930s New England professor)
// v3 is the expressive model: it acts on [audio tags] such as [frightened] or [exhales shakily].
const MODEL = 'eleven_v3';
const SETTINGS = { stability: 0.5, similarity_boost: 0.75 }; // v3 stability: 0 creative, 0.5 natural, 1 robust
// Acting directions: audio/voice/directions.json { key: line with [tags] }. Lines without one are read plainly.
const directionsFile = new URL('../audio/voice/directions.json', import.meta.url);
const DIRECTIONS = existsSync(directionsFile) ? JSON.parse(readFileSync(directionsFile, 'utf8')) : {};
const STRENGTH = 'voice'; // the game adds the continuous radio static underneath (sfx.bed)

const root = new URL('..', import.meta.url).pathname;
const dir = root + 'audio/voice/';
const indexFile = dir + 'index.json';
// Clean recordings straight from ElevenLabs, kept locally (git-ignored) so the radio filter can be
// re-applied without paying for the speech again. Speed is set in the game (VOICE_RATE in src/voice.js).
const rawDir = root + 'audio/voice-raw/';
mkdirSync(dir, { recursive: true }); mkdirSync(rawDir, { recursive: true });

const args = process.argv.slice(2);
const force = new Set();
const prefixes = [];
let refilter = false; // --refilter: re-tidy and re-filter saved recordings (no new speech, no credits)
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--refilter') refilter = true;
  else if (args[i] === '--force') { while (args[i + 1] && !args[i + 1].startsWith('--')) force.add(args[++i]); }
  else prefixes.push(args[i]);
}
for (const k of force) prefixes.push(k.replace(/-\d+$/, ''));
if (!prefixes.length) { console.log('usage: node tools/voice-gen.mjs <nodePrefix ...> [--force key ...]'); process.exit(1); }
const key = process.env.ELEVENLABS_API_KEY;
if (!key && !refilter) { console.log('Set ELEVENLABS_API_KEY first.'); process.exit(1); }

// Tidy a recording: trim silence at both ends and cut any pause longer than 1.1 s down to 0.8 s,
// so an acted pause never reads as a frozen game. Silences are measured first, then cut by time.
function tidy(input, output) {
  const total = duration(input);
  // silencedetect reports on stderr
  const text = String(spawnSync('ffmpeg', ['-hide_banner', '-i', input, '-af', 'silencedetect=n=-45dB:d=0.3', '-f', 'null', '-']).stderr || '');
  const quiet = [];
  for (const m of text.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)) quiet.push([+m[1], +m[2]]);
  const keep = []; let at = 0;
  for (const [a, b] of quiet) {
    const startEdge = a <= 0.01, endEdge = b >= total - 0.01;
    if (startEdge) { at = Math.max(0, b - 0.05); continue; }                 // leading silence: keep 0.05 s
    if (endEdge) { keep.push([at, Math.min(total, a + 0.15)]); at = total; continue; } // trailing: keep 0.15 s
    if (b - a > 1.1) { keep.push([at, a + 0.4]); at = b - 0.4; }            // long pause: keep 0.8 s of it
  }
  if (at < total) keep.push([at, total]);
  const parts = keep.map(([a, b], i) => `[0:a]atrim=${a.toFixed(3)}:${b.toFixed(3)},asetpts=N/SR/TB[p${i}]`).join(';');
  const graph = `${parts};${keep.map((_, i) => `[p${i}]`).join('')}concat=n=${keep.length}:v=0:a=1[o]`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', input, '-filter_complex', graph, '-map', '[o]', '-b:a', '128k', output]);
}

const index = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : {};
const seedOf = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7);
const duration = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

async function speak(text, previous, next, out) {
  const body = { text, model_id: MODEL, voice_settings: SETTINGS };
  if (MODEL !== 'eleven_v3') { // v3 does not take neighbouring lines; v2 uses them to keep the delivery consistent
    if (previous) body.previous_text = previous;
    if (next) body.next_text = next;
  }
  for (let attempt = 1; attempt <= 4; attempt++) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (r.ok) { writeFileSync(out, Buffer.from(await r.arrayBuffer())); return; }
    const msg = (await r.text()).slice(0, 200);
    if (r.status < 500 && r.status !== 429) throw new Error(`ElevenLabs ${r.status}: ${msg}`);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  throw new Error('ElevenLabs kept failing');
}

let made = 0, kept = 0;
for (const [id, n] of Object.entries(NODES)) {
  if (!prefixes.some((p) => id.startsWith(p))) continue;
  const lines = n.lines || [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.from !== 'dyer') continue;
    const k = `${id}-${i}`;
    const out = dir + k + '.mp3';
    const said = DIRECTIONS[k] || l.text; // the line with its acting direction, if it has one
    const current = index[k] && index[k].t === l.text && (index[k].dir || '') === (DIRECTIONS[k] || '') && existsSync(out);
    if (refilter) {
      if (!existsSync(rawDir + k + '.mp3')) continue; // nothing saved to work from
    } else if (!force.has(k) && current) { kept++; continue; }
    const prev = lines.slice(0, i).reverse().find((x) => x.from === 'dyer');
    const next = lines.slice(i + 1).find((x) => x.from === 'dyer');
    const raw = rawDir + k + '.mp3';
    if (!refilter && (force.has(k) || !existsSync(raw) || !current)) await speak(said, prev && prev.text, next && next.text, raw);
    const tidied = rawDir + k + '.tidy.mp3';
    tidy(raw, tidied);
    const pad = radioFilter(tidied, out, STRENGTH, seedOf(k));
    const h = createHash('md5').update(readFileSync(out)).digest('hex').slice(0, 8); // fingerprint: busts phone caches
    index[k] = { d: Math.round(duration(out) * 100) / 100, p: pad, h, t: l.text, ...(DIRECTIONS[k] ? { dir: DIRECTIONS[k] } : {}) }; // p: seconds before and after the voice
    writeFileSync(indexFile, JSON.stringify(index, null, 1) + '\n');
    made++;
    process.stdout.write(`${k} `);
  }
}
console.log(`\n${made} generated, ${kept} already up to date, ${Object.keys(index).length} voiced lines in total.`);
