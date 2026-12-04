'use client';

import { useId, useState } from 'react';

interface Point {
  day: string; // YYYY-MM-DD
  value: number;
}

const W = 560;
const H = 190;
const PAD = { top: 14, right: 8, bottom: 26, left: 34 };

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return Math.ceil((m * pow) / 2) * 2;
  return v;
}

function label(day: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en', { ...opts, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** A single-series column chart with hover values and a table view. */
export function DailyBars({ title, subtitle, data, unit }: { title: string; subtitle?: string; data: Point[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(1, data.length);
  const barW = Math.max(4, Math.min(24, slot - 6));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const total = data.reduce((s, d) => s + d.value, 0);

  const bar = (i: number, v: number) => {
    const x = PAD.left + i * slot + (slot - barW) / 2;
    const top = y(v);
    const base = PAD.top + plotH;
    const h = base - top;
    if (h <= 0) return null;
    const r = Math.min(4, h, barW / 2);
    return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z`;
  };

  const hovered = hover !== null ? data[hover] : null;

  return (
    <figure className="rounded-xl border border-hairline bg-surface">
      <figcaption className="flex items-start justify-between gap-2 border-b border-hairline px-4 py-3 sm:px-5">
        <div>
          <p className="text-sm font-semibold text-ink">{title}</p>
          <p className="text-xs text-ink-2">{subtitle ?? `${total.toLocaleString('en-US')} ${unit} in the last ${data.length} days`}</p>
        </div>
        <button
          type="button"
          onClick={() => setTable((t) => !t)}
          className="rounded-md px-2 py-1 text-xs font-medium text-link hover:bg-surface-2"
          aria-controls={`${id}-table`}
          aria-expanded={table}
        >
          {table ? 'Show chart' : 'Show table'}
        </button>
      </figcaption>
      <div className="p-3 sm:p-4">
        {table ? (
          <div className="max-h-56 overflow-auto" id={`${id}-table`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-2">
                  <th className="py-1 font-medium">Date</th>
                  <th className="py-1 text-right font-medium">{unit.charAt(0).toUpperCase() + unit.slice(1)}</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {data.map((d) => (
                  <tr key={d.day} className="border-t border-hairline">
                    <td className="py-1 text-ink">{label(d.day, { month: 'short', day: 'numeric' })}</td>
                    <td className="py-1 text-right text-ink">{d.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="relative">
            <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${title}: ${total} ${unit} over ${data.length} days`} onMouseLeave={() => setHover(null)}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--baseline)' : 'var(--hairline)'} strokeWidth={1} />
                  <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--axis)" className="tabular">
                    {Math.round(t).toLocaleString('en-US')}
                  </text>
                </g>
              ))}
              {data.map((d, i) => {
                const path = bar(i, d.value);
                const showLabel = (data.length - 1 - i) % 3 === 0;
                return (
                  <g key={d.day}>
                    {path ? <path d={path} fill="var(--accent)" opacity={hover === null || hover === i ? 1 : 0.45} /> : null}
                    {showLabel ? (
                      <text x={PAD.left + i * slot + slot / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--axis)">
                        {label(d.day, { month: 'short', day: 'numeric' })}
                      </text>
                    ) : null}
                    <rect
                      x={PAD.left + i * slot}
                      y={PAD.top}
                      width={slot}
                      height={plotH}
                      fill="transparent"
                      tabIndex={0}
                      aria-label={`${label(d.day, { month: 'long', day: 'numeric' })}: ${d.value} ${unit}`}
                      onMouseEnter={() => setHover(i)}
                      onFocus={() => setHover(i)}
                      onBlur={() => setHover(null)}
                      onTouchStart={() => setHover(i)}
                      className="cursor-default outline-none"
                    />
                  </g>
                );
              })}
            </svg>
            {hovered && hover !== null ? (
              <div
                className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-md border border-hairline bg-surface px-2 py-1 text-xs shadow-sm"
                style={{ left: `${((PAD.left + hover * slot + slot / 2) / W) * 100}%` }}
              >
                <span className="text-ink-2">{label(hovered.day, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                <span className="ml-1.5 font-semibold text-ink tabular">{hovered.value}</span>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </figure>
  );
}
