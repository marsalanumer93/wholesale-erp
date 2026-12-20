'use client';
/**
 * Hand-rolled SVG charts following the data-viz rules used across the app:
 * single-hue (validated slot-1 blue), 2px lines, ~10% area wash, hairline solid grid,
 * crosshair + tooltip on hover, text in text tokens, and a table view for every chart.
 */
import { ReactNode, useRef, useState } from 'react';
import { fmt } from '@/lib/format';

const SERIES = '#257de0';
const GRID = '#ebebeb';

function niceTicks(max: number, count = 4) {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(+v.toFixed(10));
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}
const tickLabel = (v: number, top: number) => (top >= 10000 ? fmt.compactMoney(v) : `$${v.toLocaleString('en-US')}`);

export interface TrendPoint { day: string; value: number; sub?: string }

/** Daily-sales area/line with crosshair tooltip. */
export function TrendChart({ data, label = 'Sales', height = 220 }: { data: TrendPoint[]; label?: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = height, L = 52, R = 16, T = 12, B = 26;
  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const x = (i: number) => L + (data.length <= 1 ? 0 : (i * (W - L - R)) / (data.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join('');
  const area = data.length ? `${line}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z` : '';
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - L) / (W - L - R)) * (data.length - 1));
    setHover(i >= 0 && i < data.length ? i : null);
  };
  const h = hover !== null ? data[hover] : null;
  const last = data[data.length - 1];

  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none select-none" role="img" aria-label={`${label}, last ${data.length} days`}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text x={L - 8} y={y(t)} dy="0.32em" textAnchor="end" fill="#666666" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{tickLabel(t, top)}</text>
          </g>
        ))}
        {data.map((d, i) => (i % labelEvery === 0 || i === data.length - 1) && (i === data.length - 1 || data.length - 1 - i >= labelEvery / 2) ? (
          <text key={d.day} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fill="#666666" fontSize={11}>
            {new Date(d.day + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
          </text>
        ) : null)}
        <path d={area} fill={SERIES} fillOpacity={0.1} />
        <path d={line} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {last && hover === null && <circle cx={x(data.length - 1)} cy={y(last.value)} r={4} fill={SERIES} stroke="#fff" strokeWidth={2} />}
        {h && hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={y(0)} stroke="#c4c4c4" strokeWidth={1} />
            <circle cx={x(hover)} cy={y(h.value)} r={5} fill={SERIES} stroke="#fff" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${Math.min(88, Math.max(12, (x(hover) / W) * 100))}%` }}>
          <div className="text-ink-muted">{fmt.date(h.day + 'T00:00:00')}</div>
          <div className="font-semibold tabular-nums text-ink">{fmt.money(h.value)}</div>
          {h.sub && <div className="text-ink-muted">{h.sub}</div>}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars for ranked magnitudes (best sellers etc.). */
export function BarList({ rows, valueFormat = fmt.money }: { rows: { label: string; sub?: string; value: number; hint?: string }[]; valueFormat?: (v: number) => string }) {
  const max = Math.max(0, ...rows.map((r) => r.value)) || 1;
  const [hover, setHover] = useState<number | null>(null);
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={r.label + i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} title={r.hint}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
            <span className="truncate text-ink">{r.label}{r.sub && <span className="ml-1 font-mono text-ink-muted">{r.sub}</span>}</span>
            <span className="shrink-0 tabular-nums text-ink">{valueFormat(r.value)}</span>
          </div>
          <div className="h-2 w-full">
            <div className="h-2 rounded-r" style={{ width: `${Math.max(1, (r.value / max) * 100)}%`, background: SERIES, opacity: hover === null || hover === i ? 1 : 0.55 }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Toggle between a chart and its table view (accessibility requirement). */
export function ChartOrTable({ chart, table }: { chart: ReactNode; table: ReactNode }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <div>
      <div className="mb-2 flex justify-end gap-1 text-xs">
        {(['chart', 'table'] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} aria-pressed={view === v}
            className={`rounded px-2 py-0.5 ${view === v ? 'bg-gray-100 font-medium text-ink' : 'text-ink-muted hover:text-ink'}`}>{v === 'chart' ? 'Chart' : 'Table'}</button>
        ))}
      </div>
      {view === 'chart' ? chart : <div className="max-h-72 overflow-y-auto">{table}</div>}
    </div>
  );
}
