// Real recorded sounds (Kenney, CC0) in /public/sounds.
const cache: Record<string, HTMLAudioElement> = {};

function play(name: string, volume: number) {
  if (typeof window === "undefined") return;
  try {
    const base = (cache[name] ??= Object.assign(new Audio(`/sounds/${name}.mp3`), { preload: "auto" }));
    const a = base.cloneNode() as HTMLAudioElement;
    a.volume = volume;
    a.play().catch(() => {});
  } catch {}
}

export const drawerOpen = () => play("drawer-open", 0.17);
export const drawerClose = () => play("drawer-close", 0.17);

let lastFlip = 0;
export function pageFlip() {
  const now = Date.now();
  if (now - lastFlip < 150) return;
  lastFlip = now;
  play("page-flip", 0.2);
}
