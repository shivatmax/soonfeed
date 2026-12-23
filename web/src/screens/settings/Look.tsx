import { applyTheme, type Theme, useTheme } from "@/lib/theme";
import { Icon } from "@/ui";

/** A tiny picture of each look: a menu, a heading and two cards. */
const Tiny = ({ theme }: { theme: Theme }) => <span className="set-tiny" data-theme={theme} aria-hidden="true"><i /><b /><u /><u /></span>;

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
