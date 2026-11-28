// Real recorded sounds in /public/sounds; each play picks one at random.
const cache: Record<string, HTMLAudioElement> = {};

function play(names: string[], volume: number) {
  if (typeof window === "undefined") return;
  try {
    const name = names[Math.floor(Math.random() * names.length)];
    const base = (cache[name] ??= Object.assign(new Audio(`/sounds/${name}.mp3`), { preload: "auto" }));
    const a = base.cloneNode() as HTMLAudioElement;
    a.volume = volume;
    a.play().catch(() => {});
  } catch {}
}

export const drawerOpen = () => play(["open-1", "open-2"], 0.5);
export const drawerClose = () => play(["close-1", "close-2", "close-3"], 0.5);

let lastFlip = 0;
export function pageFlip() {
  const now = Date.now();
  if (now - lastFlip < 150) return;
  lastFlip = now;
  play(["page-1", "page-2", "page-3", "page-4"], 0.5);
}
