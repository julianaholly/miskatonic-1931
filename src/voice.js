// Dyer's voice: pre-recorded lines (already through the 1931 radio filter) played as his text types.
// audio/voice/index.json lists the voiced lines { "<node>-<line>": { d: seconds, t: text } };
// any line not listed stays text only. One reusable <audio> element, unlocked on the first tap
// (iPhone only lets an element play sound after a tap has started it once).
import { settings } from './store.js';

const DIR = 'audio/voice/';
let index = {};
const urls = new Map();   // key → blob URL (same-page, like the music)
const pending = new Map();
let el = null, unlocked = false, current = null;

fetch(DIR + 'index.json').then((r) => (r.ok ? r.json() : {})).then((j) => { index = j || {}; }).catch(() => {});

function element() {
  if (!el) { el = new Audio(); el.preload = 'auto'; }
  return el;
}

function fetchLine(key) {
  if (urls.has(key)) return Promise.resolve(urls.get(key));
  if (pending.has(key)) return pending.get(key);
  const p = fetch(DIR + key + '.mp3')
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
    .then((b) => { const u = URL.createObjectURL(b); urls.set(key, u); pending.delete(key); return u; })
    .catch(() => { pending.delete(key); return null; });
  pending.set(key, p);
  return p;
}

export const voice = {
  on() { return settings.get('voice') !== false; },
  // Seconds of recording for this line, or 0 when it is not voiced (or the voice is off).
  has(key) { return this.on() && index[key] ? index[key].d : 0; },
  // Start loading lines a little ahead, so they play without a gap.
  prefetch(keys) { if (this.on()) for (const k of keys) if (index[k]) fetchLine(k); },
  // Call from a tap.
  unlock() {
    if (unlocked) return;
    const a = element();
    a.src = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYwLjE2LjEwMAAAAAAAAAAAAAAA//NwwAAAAAAAAAAAAEluZm8AAAAPAAAABAAAAlgAenp6enp6enp6enp6enp6enp6enp6enp6pqampqampqampqampqampqampqampqamptPT09PT09PT09PT09PT09PT09PT09PT09P/////////////////////////////////AAAAAExhdmM2MC4zMQAAAAAAAAAAAAAAACQCcQAAAAAAAAJY+/rsqgAAAAAAAAAAAAAAAAD/80DEAAAAA0gAAAAATEFNRTMuMTAwVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQsRbAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zQMSkAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NCxKMAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV';
    a.play().then(() => { a.pause(); unlocked = true; }).catch(() => {});
  },
  // Play one line. Once sound has actually started, resolves with { ended } (a promise for its end);
  // resolves with null if it could not play (then the text simply types as usual).
  // (Wrapped in an object: an async function returning a bare promise would wait for it.)
  async speak(key) {
    if (!this.has(key)) return null;
    const url = await fetchLine(key);
    if (!url) return null;
    const a = element();
    a.pause(); a.src = url; a.currentTime = 0;
    const ended = new Promise((res) => { a.onended = res; a.onerror = res; current = res; });
    try { await a.play(); } catch (e) { current = null; return null; }
    return { ended };
  },
  stop() {
    if (el) { el.pause(); el.removeAttribute('src'); }
    if (current) { const r = current; current = null; r(); }
  },
};
