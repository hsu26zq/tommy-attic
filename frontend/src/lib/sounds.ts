// Real recorded sounds in /public/sounds. All are loaded once when the site opens and
// played from memory (Web Audio), so they start instantly. Each play picks one at random.
const SETS = {
  open: ["open-1", "open-2"],
  close: ["close-1", "close-2", "close-3"],
  page: ["page-1", "page-2", "page-3", "page-4"],
  trash: ["trash-1"],
  bin: ["bin-1"],
  lamp: ["lamp-1"],
} as const;
const VOLUME = 0.5;
// phones and tablets stay silent
const isTouch = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

let ctx: AudioContext | null = null;
const buffers: Record<string, AudioBuffer> = {};
let loading = false;

function getCtx() {
  if (typeof window === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    return ctx;
  } catch {
    return null;
  }
}

function preload() {
  if (loading || isTouch()) return;
  const c = getCtx();
  if (!c) return;
  loading = true;
  for (const name of Object.values(SETS).flat()) {
    fetch(`/sounds/${name}.mp3`)
      .then((r) => r.arrayBuffer())
      .then((b) => c.decodeAudioData(b))
      .then((buf) => (buffers[name] = buf))
      .catch(() => {});
  }
}

if (typeof window !== "undefined") {
  preload();
  // browsers only allow sound after the first tap or key press; wake it up then
  const wake = () => {
    if (ctx?.state === "suspended") ctx.resume();
  };
  window.addEventListener("pointerdown", wake, { capture: true });
  window.addEventListener("keydown", wake, { capture: true });
}

function play(set: readonly string[]) {
  if (isTouch()) return;
  const c = getCtx();
  if (!c) return;
  if (c.state === "suspended") c.resume();
  const buf = buffers[set[Math.floor(Math.random() * set.length)]];
  if (!buf) return;
  const src = c.createBufferSource();
  src.buffer = buf;
  const g = c.createGain();
  g.gain.value = VOLUME;
  src.connect(g).connect(c.destination);
  src.start();
}

export const drawerOpen = () => play(SETS.open);
export const drawerClose = () => play(SETS.close);

let lastFlip = 0;
export function pageFlip() {
  const now = Date.now();
  if (now - lastFlip < 150) return;
  lastFlip = now;
  play(SETS.page);
}

export const trashToss = () => play(SETS.trash);
export const trashOpen = () => play(SETS.bin);
export const lampClick = () => play(SETS.lamp);
