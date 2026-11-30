// Turns a clean voice recording into a 1931 shortwave transmission (needs ffmpeg).
// Run: node tools/radio-filter.mjs <in.mp3> <out.mp3> [voice|clear|far]
//  - narrow, boxy AM band and valve warmth (soft overdrive, compression)
//  - signal fading: the voice slowly swells and sinks as the signal drifts
//  - hiss, crackle and pops, a faint mains hum
//  - a thin heterodyne whistle that drifts in and out
//  - a burst of static as the key opens and closes, at the start and end
import { execFileSync } from 'node:child_process';

const STRENGTH = {
  // the voice alone, boxy and warm, steady: the game plays the hiss, hum and crackle continuously underneath
  voice: { lo: 330, hi: 2900, drive: 2.2, fade: 0, hiss: 0, crackle: 0, hum: 0, whistle: 0, burst: 0, pad: 0.06 },
  clear: { lo: 330, hi: 2900, drive: 2.2, fade: 0.22, hiss: 0.016, crackle: 0.0006, hum: 0.006, whistle: 0.006, burst: 0.18 },
  far:   { lo: 420, hi: 2300, drive: 3.2, fade: 0.5,  hiss: 0.026, crackle: 0.0018, hum: 0.01,  whistle: 0.012, burst: 0.3 },
};

export function radioFilter(input, output, strength = 'clear', seed = 1) {
  const s = STRENGTH[strength] || STRENGTH.clear;
  const pad = s.pad ?? 0.2; // seconds before and after the voice (static bursts, when the strength has them)
  const voiceDur = parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', input]).toString());
  const D = (voiceDur + pad * 2).toFixed(3);
  const sr = 44100;
  // envelope that is loud at the very start and very end: the key opening and closing
  const keyEnv = `(exp(-t/0.09)+exp(-(${D}-t)/0.09))`;
  const graph = [
    // the voice: delayed by the pad, banded, driven, gently fading in and out with the signal
    `[0:a]aformat=sample_rates=${sr}:channel_layouts=mono,adelay=${Math.round(pad * 1000)},apad=whole_dur=${D},` +
      `highpass=f=${s.lo},highpass=f=${s.lo},lowpass=f=${s.hi},lowpass=f=${s.hi},equalizer=f=1400:t=q:w=1.2:g=5,` +
      `acompressor=threshold=-22dB:ratio=5:attack=5:release=120,volume=${s.drive},asoftclip=type=tanh,` +
      `volume='1-${s.fade}*(0.5+0.5*sin(2*PI*0.23*t+${seed})*sin(2*PI*0.07*t+${seed * 2}))':eval=frame[v]`,
    // hiss, a little louder when the key opens and closes
    `anoisesrc=d=${D}:c=white:r=${sr}:a=1:s=${seed},highpass=f=400,lowpass=f=3500,` +
      `volume='${s.hiss}+${s.burst}*${keyEnv}':eval=frame[n]`,
    // crackle and pops: sparse random clicks
    `aevalsrc='if(lt(random(0),${s.crackle}),(random(1)-0.5)*0.9,0)':d=${D}:s=${sr},lowpass=f=3000[c]`,
    // mains hum and a drifting heterodyne whistle that comes and goes
    `aevalsrc='${s.hum}*(sin(2*PI*60*t)+0.5*sin(2*PI*120*t))+${s.whistle}*pow(max(0,sin(2*PI*0.045*t+${seed})),3)*sin(2*PI*1150*t-(160/0.06)*cos(2*PI*0.06*t))':d=${D}:s=${sr}[h]`,
    `[v][n][c][h]amix=inputs=4:duration=first:normalize=0,highpass=f=80,lowpass=f=4200,lowpass=f=4200,loudnorm=I=-17:TP=-1.5:LRA=9,alimiter=limit=0.9[o]`,
  ].join(';');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', input, '-filter_complex', graph, '-map', '[o]', '-ac', '1', '-ar', String(sr), '-b:a', '80k', output]);
  return pad;
}

if (process.argv[1] && process.argv[1].endsWith('radio-filter.mjs')) {
  const [, , input, output, strength] = process.argv;
  if (!input || !output) { console.log('usage: node tools/radio-filter.mjs <in.mp3> <out.mp3> [clear|far]'); process.exit(1); }
  radioFilter(input, output, strength);
  console.log('wrote', output);
}
