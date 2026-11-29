"use client";
import { useEffect, useState } from "react";

// A hanging lamp at the top of the page. It shows when the pointer is near the top;
// a click switches dark mode on or off (lamp on = light, lamp off = dark), with a small swing.
const KEY = "ta_theme";

export function applySavedTheme() {
  try {
    document.documentElement.dataset.theme = localStorage.getItem(KEY) === "dark" ? "dark" : "light";
  } catch {}
}

export default function Lamp() {
  const [dark, setDark] = useState(false);
  const [swing, setSwing] = useState(0);

  useEffect(() => {
    applySavedTheme();
    setDark(document.documentElement.dataset.theme === "dark");
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    setSwing((s) => s + 1);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {}
  }

  return (
    <div className="lamp-zone">
      <button
        key={swing}
        className={`lamp ${dark ? "off" : "on"} ${swing ? "swing" : ""}`}
        onClick={toggle}
        title={dark ? "Turn the light on" : "Turn the light off"}
        aria-label={dark ? "Light mode" : "Dark mode"}
      >
        <svg width="34" height="54" viewBox="0 0 34 54" aria-hidden>
          <line x1="17" y1="0" x2="17" y2="22" stroke="currentColor" strokeWidth="1.2" />
          <path d="M8 34 Q8 22 17 22 Q26 22 26 34 Z" fill="currentColor" />
          <rect x="6" y="33.5" width="22" height="2" rx="1" fill="currentColor" />
          <circle className="lamp-bulb" cx="17" cy="38.5" r="3.4" />
          <circle className="lamp-glow" cx="17" cy="40" r="13" />
        </svg>
      </button>
    </div>
  );
}
