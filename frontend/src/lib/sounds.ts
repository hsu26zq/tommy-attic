// Small sounds made in the browser (no files). Soft and short.
let ctx: AudioContext | null = null;
const ac = () => {
  if (typeof window === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  } catch {
    return null;
  }
};

// filtered noise burst: the base of wood slides and paper rustles
function noise(c: AudioContext, start: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q: number, gain: number) {
  const len = Math.ceil(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, start);
  f.frequency.exponentialRampToValueAtTime(f1, start + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + dur * 0.25);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(start);
  src.stop(start + dur);
}

function thump(c: AudioContext, start: number, freq: number, gain: number) {
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(freq, start);
  o.frequency.exponentialRampToValueAtTime(freq * 0.5, start + 0.12);
  const g = c.createGain();
  g.gain.setValueAtTime(gain, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
  o.connect(g).connect(c.destination);
  o.start(start);
  o.stop(start + 0.15);
}

export function drawerOpen() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  noise(c, t, 0.28, "bandpass", 500, 1100, 1.2, 0.09); // slide out
  thump(c, t + 0.26, 140, 0.08); // soft stop
}

export function drawerClose() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  noise(c, t, 0.22, "bandpass", 1100, 450, 1.2, 0.09); // slide in
  thump(c, t + 0.2, 110, 0.14); // shut
}

let lastFlip = 0;
export function pageFlip() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  if (t - lastFlip < 0.15) return;
  lastFlip = t;
  noise(c, t, 0.09, "highpass", 2500, 5000, 0.7, 0.05); // paper lift
  noise(c, t + 0.07, 0.18, "bandpass", 3500, 1500, 0.8, 0.06); // swish over
}
