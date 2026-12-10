import { setSound, useSoundOn } from "../lib/sound";
import { useTheme } from "../lib/theme";

/** Day or night on the heath. */
export function ThemeToggle() {
  const [theme, toggle] = useTheme();
  const night = theme === "night";
  return (
    <button
      className="icon-btn theme-toggle"
      onClick={toggle}
      aria-label={night ? "Switch to day" : "Switch to night"}
      title={night ? "Switch to day" : "Switch to night"}
    >
      <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">
        {night ? (
          <path d="M20,3 A13,13 0 1 0 29,21 A10,10 0 0 1 20,3 Z" fill="#ffe27a" stroke="#2a1a0c" strokeWidth="2.2" />
        ) : (
          <g stroke="#2a1a0c" strokeWidth="2.2" strokeLinecap="round">
            {Array.from({ length: 8 }, (_, i) => {
              const a = (i / 8) * Math.PI * 2;
              return (
                <path
                  key={i}
                  d={`M${16 + Math.cos(a) * 10},${16 + Math.sin(a) * 10} L${16 + Math.cos(a) * 14},${16 + Math.sin(a) * 14}`}
                />
              );
            })}
            <circle cx="16" cy="16" r="7" fill="#ffd23f" />
          </g>
        )}
      </svg>
    </button>
  );
}

export function SoundToggle() {
  const on = useSoundOn();
  return (
    <button
      className="icon-btn sound-toggle"
      onClick={() => setSound(!on)}
      aria-pressed={on}
      aria-label={on ? "Sound on" : "Sound off"}
      title={on ? "Sound on" : "Sound off"}
    >
      <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">
        <g stroke="#2a1a0c" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round">
          <path d="M5,12 H11 L18,6 V26 L11,20 H5 Z" fill="#ffd23f" />
          {on ? (
            <path d="M22,11 Q26,16 22,21 M25,7 Q32,16 25,25" fill="none" />
          ) : (
            <path d="M22,12 L29,20 M29,12 L22,20" fill="none" />
          )}
        </g>
      </svg>
    </button>
  );
}
