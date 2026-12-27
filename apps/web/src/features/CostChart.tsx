import { useEffect, useRef, useState } from "react";
import { locale, money, t } from "@/i18n";

interface Day {
  date: string;
  cost_usd: number;
}
const H = 200;
const PAD = { left: 52, right: 4, top: 10, bottom: 24 };
const label = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });

/** Arrondit le haut de l'axe à 1, 2, 2,5 ou 5 fois une puissance de dix. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 2.5, 5, 10].find((m) => m * power >= value) ?? 10) * power;
}

/** Coût par jour : une seule série, donc une seule teinte et pas de légende. */
export function CostChart({ days }: { days: Day[] }) {
  const [active, setActive] = useState<number | null>(null);
  const [W, setWidth] = useState(720);
  const frame = useRef<HTMLElement>(null);
  useEffect(() => {
    // Largeur réelle : le texte garde sa taille sur un petit écran au lieu d'être réduit avec le dessin.
    const observer = new ResizeObserver(([e]) => e && setWidth(Math.max(240, e.contentRect.width)));
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const max = niceMax(Math.max(...days.map((d) => d.cost_usd)));
  const step = (W - PAD.left - PAD.right) / days.length;
  const bar = Math.min(24, Math.max(1, step - 2));
  const plot = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plot * (1 - v / max);
  const ticks = [0, max / 2, max];
  const every = Math.ceil(days.length / (W < 480 ? 3 : 6));
  const current = active != null ? days[active] : undefined;
  return (
    <figure ref={frame} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={t("Coût par jour. Le détail est dans le tableau.")} onPointerLeave={() => setActive(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--border)" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{v === 0 ? "0" : money(v).replace(/\s?\$US/, " $")}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = PAD.left + i * step + (step - bar) / 2;
          const h = Math.max(d.cost_usd > 0 ? 2 : 0, plot * (d.cost_usd / max));
          const r = Math.min(4, bar / 2, h);
          const top = PAD.top + plot - h;
          return (
            <g key={d.date}>
              {h > 0 && <path d={`M${x},${top + h}v${-(h - r)}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}v${h - r}z`} fill="var(--primary)" opacity={active == null || active === i ? 1 : 0.45} />}
              {i % every === 0 && <text x={x + bar / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--muted)">{label(d.date)}</text>}
              <rect x={PAD.left + i * step} y={PAD.top} width={step} height={plot} fill="transparent" onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)} />
            </g>
          );
        })}
      </svg>
      {current && active != null && (
        <div className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] whitespace-nowrap shadow-lg" style={{ left: `clamp(4rem, ${((PAD.left + (active + 0.5) * step) / W) * 100}%, calc(100% - 4rem))` }}>
          <span className="font-semibold">{money(current.cost_usd)}</span> <span className="text-muted">{label(current.date)}</span>
        </div>
      )}
      <details className="mt-3 text-sm">
        <summary className="text-muted hover:text-foreground">{t("Voir le tableau")}</summary>
        <table className="mt-2 w-full max-w-sm tabular-nums">
          <thead><tr className="text-left text-muted"><th className="py-1 font-medium">{t("Jour")}</th><th className="text-right font-medium">{t("Coût")}</th></tr></thead>
          <tbody>{days.filter((d) => d.cost_usd > 0).map((d) => <tr key={d.date} className="border-t border-border"><td className="py-1">{label(d.date)}</td><td className="text-right">{money(d.cost_usd)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
