"use client";
import { useEffect, useRef, useState } from "react";
import { lampClick } from "@/lib/sounds";

// A small hanging lamp at the top of the page. It shows when the pointer is near it;
// a click switches dark mode on or off (lamp on = light, lamp off = dark), and its beam fades on or off.
const KEY = "ta_theme";

// Safari colours its address bar and bottom bar from this tag; change it together with the page so the bars switch at once
function setTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  let m = document.querySelector('meta[name="theme-color"]');
  if (!m) {
    m = document.createElement("meta");
    m.setAttribute("name", "theme-color");
    document.head.appendChild(m);
  }
  m.setAttribute("content", dark ? "#000000" : "#fdfcfa");
}

// Safari 26 takes its bar colour from the page background but only looks again after a scroll,
// so nudge the page by one pixel and back (too small to see) right after switching
function nudgeSafariBars() {
  const y = window.scrollY;
  requestAnimationFrame(() => {
    window.scrollTo(0, y > 0 ? y - 1 : y + 1);
    requestAnimationFrame(() => window.scrollTo(0, y));
  });
}

export function applySavedTheme() {
  try {
    setTheme(localStorage.getItem(KEY) === "dark");
  } catch {}
}

export default function Lamp() {
  const [dark, setDark] = useState(false);
  const [swing, setSwing] = useState(0);
  const [pulled, setPulled] = useState(false);

  useEffect(() => {
    applySavedTheme();
    setDark(document.documentElement.dataset.theme === "dark");
  }, []);

  function toggle() {
    const next = !dark;
    lampClick();
    setDark(next);
    setSwing((s) => s + 1);
    setTheme(next);
    nudgeSafariBars();
    try {
      localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {}
  }

  const lastPull = useRef(0);
  function pull() {
    if (Date.now() - lastPull.current < 600) return; // one pull, however many events the phone sends
    lastPull.current = Date.now();
    toggle();
    setPulled(true);
    setTimeout(() => setPulled(false), 450);
  }

  return (
    <>
    {/* phones: a small pull cord in the top right corner */}
    <button
      className={`lamp-pull ${pulled ? "pulled" : ""}`}
      // react to the finger itself (touchend / pointerup), not only to the later click, which phones can drop;
      // whichever comes first wins, the others are ignored
      onTouchEnd={(e) => { e.preventDefault(); pull(); }}
      onPointerUp={(e) => { if (e.pointerType !== "mouse") pull(); }}
      onClick={pull}
      aria-label={dark ? "Light mode" : "Dark mode"}
    >
      <span className="lamp-pull-cord" />
      <span className="lamp-pull-knob" />
    </button>
    <div className="lamp-zone">
      <button
        className={`lamp ${dark ? "off" : "on"} ${swing ? "touched" : ""}`}
        onClick={toggle}
        title={dark ? "Turn the light on" : "Turn the light off"}
        aria-label={dark ? "Light mode" : "Dark mode"}
      >
        <svg width="40" height="34" viewBox="0 0 40 34" aria-hidden>
          <line x1="20" y1="0" x2="20" y2="10" stroke="currentColor" strokeWidth="1.4" />
          <path d="M7 25 Q7 10 20 10 Q33 10 33 25 Z" fill="currentColor" />
          <circle className="lamp-bulb" cx="20" cy="28.5" r="4" />
        </svg>
        <span className="lamp-beam" />
      </button>
    </div>
    </>
  );
}
