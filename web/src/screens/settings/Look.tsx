import { skyAt } from "@/lib/sky";
import { applyTheme, type Theme, useTheme } from "@/lib/theme";
import { Icon } from "@/ui";

/** A tiny picture of each look: its sky, hills and ground. */
function Tiny({ theme }: { theme: Theme }) {
  const night = theme === "dark", s = skyAt(night ? 21 : 12, night), x = 124;
  return (
    <svg viewBox="0 0 180 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="180" height="96" fill={s.rings[5]} />
      {[92, 70, 52, 36, 24].map((r, i) => <circle key={r} cx={x} cy="34" r={r} fill={s.rings[4 - i]} />)}
      <circle cx={x} cy="34" r="13" fill={night ? "var(--moon)" : "var(--sun)"} />
      <path d="M0 62Q40 44 90 60T180 52V96H0Z" fill={s.back} />
      <path d="M0 72Q55 58 100 72T180 68V96H0Z" fill={s.front} />
      <path d="M0 80Q90 74 180 80V96H0Z" fill={s.ground} />
    </svg>
  );
}

export function Look() {
  const theme = useTheme();
  return (
    <section className="set-panel" id="set-s-look" aria-labelledby="set-look">
      <h2 id="set-look">Light or dark</h2>
      <div className="set-looks" role="radiogroup" aria-labelledby="set-look">
        {(["light", "dark"] as const).map((t) => (
          <label key={t}>
            <Tiny theme={t} />
            <input type="radio" name="set-look" checked={theme === t} onChange={() => applyTheme(t)} />
            <span><Icon name={t === "light" ? "sun" : "moon"} size={20} />{t === "light" ? "Light" : "Dark"}{theme === t && <em aria-hidden="true"><Icon name="check" size={18} /> In use</em>}</span>
          </label>
        ))}
      </div>
    </section>
  );
}
