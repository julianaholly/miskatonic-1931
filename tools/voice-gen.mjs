// Generates Dyer's voice lines with ElevenLabs, runs each through the 1931 radio filter,
// and writes audio/voice/<node>-<line>.mp3 plus audio/voice/index.json { key: { d: seconds, t: text } }.
// The game voices any line listed in index.json; every other line stays text only.
//
// Run: ELEVENLABS_API_KEY=... node tools/voice-gen.mjs [nodePrefix ...] [--force key ...]
//   node tools/voice-gen.mjs c1_          → chapter I (skips lines already generated with the same text)
//   node tools/voice-gen.mjs --force c1_who-1  → redo one line
// Needs ffmpeg. The key is read from ELEVENLABS_API_KEY and is never written anywhere.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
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
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--force') { while (args[i + 1] && !args[i + 1].startsWith('--')) force.add(args[++i]); }
  else prefixes.push(args[i]);
}
for (const k of force) prefixes.push(k.replace(/-\d+$/, ''));
if (!prefixes.length) { console.log('usage: node tools/voice-gen.mjs <nodePrefix ...> [--force key ...]'); process.exit(1); }
const key = process.env.ELEVENLABS_API_KEY;
if (!key) { console.log('Set ELEVENLABS_API_KEY first.'); process.exit(1); }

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
    if (!force.has(k) && current) { kept++; continue; }
    const prev = lines.slice(0, i).reverse().find((x) => x.from === 'dyer');
    const next = lines.slice(i + 1).find((x) => x.from === 'dyer');
    const raw = rawDir + k + '.mp3';
    if (force.has(k) || !existsSync(raw) || !current) await speak(said, prev && prev.text, next && next.text, raw);
    const pad = radioFilter(raw, out, STRENGTH, seedOf(k));
    const h = createHash('md5').update(readFileSync(out)).digest('hex').slice(0, 8); // fingerprint: busts phone caches
    index[k] = { d: Math.round(duration(out) * 100) / 100, p: pad, h, t: l.text, ...(DIRECTIONS[k] ? { dir: DIRECTIONS[k] } : {}) }; // p: seconds before and after the voice
    writeFileSync(indexFile, JSON.stringify(index, null, 1) + '\n');
    made++;
    process.stdout.write(`${k} `);
  }
}
console.log(`\n${made} generated, ${kept} already up to date, ${Object.keys(index).length} voiced lines in total.`);
