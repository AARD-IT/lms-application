import { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';

const WINDOWS = [
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '90d', label: '90 Days' },
];

const SERIES = [
  { key: 'registered', label: 'Registered Learners', color: '#4361EE' },
  { key: 'enrolled', label: 'Enrolled Learners', color: '#7C3AED' },
  { key: 'activated', label: 'Activated Learners', color: '#06B6D4' },
];

/**
 * Grouped bar chart showing Registered, Enrolled, and Activated learners across
 * configurable 7d / 30d / 90d historical windows.
 */
export default function EnrollmentActivationTrendCard({ trends }) {
  const [windowKey, setWindowKey] = useState('30d');
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const activeWindow = trends?.[windowKey] || { buckets: [], totals: { registered: 0, enrolled: 0, activated: 0 } };
  const buckets = activeWindow.buckets || [];
  const totals = activeWindow.totals || {};

  const maxVal = useMemo(() => {
    let m = 1;
    for (const b of buckets) {
      m = Math.max(m, b.registered || 0, b.enrolled || 0, b.activated || 0);
    }
    return m;
  }, [buckets]);

  // Round nice Y-axis top tick cleanly
  const yMax = useMemo(() => {
    if (maxVal <= 4) return 4;
    const step = Math.ceil(maxVal / 4);
    return step * 4;
  }, [maxVal]);

  const yTicks = [yMax, Math.round((yMax * 3) / 4), Math.round(yMax / 2), Math.round(yMax / 4), 0];

  const chartW = 680;
  const chartH = 240;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const groupW = buckets.length > 0 ? plotW / buckets.length : plotW;
  const barW = Math.min(13, Math.max(5, (groupW * 0.66) / 3));
  const barGap = Math.max(2, barW * 0.25);

  const hoveredBucket = hoveredIdx !== null ? buckets[hoveredIdx] : null;

  return (
    <section className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
            <BarChart3 className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Enrollment &amp; Activation Trend</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              {totals.registered ?? 0} registered · {totals.enrolled ?? 0} enrolled · {totals.activated ?? 0} activated in window
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1" role="tablist" aria-label="Trend time window">
          {WINDOWS.map((w) => {
            const active = windowKey === w.id;
            return (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setWindowKey(w.id);
                  setHoveredIdx(null);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                  active
                    ? 'bg-white text-[#101827] shadow-xs'
                    : 'text-slate-500 hover:text-[#101827]'
                }`}
              >
                {w.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="mt-4 flex flex-wrap items-center gap-4 text-[12px] font-medium text-[#1E293B]">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} aria-hidden="true" />
            {s.label}
          </span>
        ))}
      </div>

      {/* Grouped Bar Chart SVG */}
      <div className="relative mt-3 w-full">
        {buckets.length === 0 ? (
          <div className="grid h-56 place-items-center rounded-xl bg-[#F1F5F9]/60 text-xs text-slate-500">
            No activity recorded in this window.
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="h-60 w-full overflow-visible"
            role="img"
            aria-label="Enrollment and activation grouped bar chart"
          >
            {yTicks.map((tick, idx) => {
              const y = padT + plotH - (tick / yMax) * plotH;
              return (
                <g key={`${tick}-${idx}`}>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={y}
                    y2={y}
                    stroke="#F1F5F9"
                    strokeWidth="1.2"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill="#64748B"
                    className="tabular-nums"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {buckets.map((bucket, idx) => {
              const gx = padL + idx * groupW;
              const clusterW = 3 * barW + 2 * barGap;
              const startX = gx + (groupW - clusterW) / 2;
              const isHovered = hoveredIdx === idx;
              const showLabel = buckets.length <= 10 || idx % 2 === 0 || idx === buckets.length - 1;

              return (
                <g
                  key={bucket.label}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={gx + 2}
                    y={padT}
                    width={Math.max(4, groupW - 4)}
                    height={plotH}
                    rx="6"
                    fill={isHovered ? '#F1F5F9' : 'transparent'}
                  />
                  {SERIES.map((s, sIdx) => {
                    const val = bucket[s.key] || 0;
                    const h = val > 0 ? Math.max(3, (val / yMax) * plotH) : 0;
                    const bx = startX + sIdx * (barW + barGap);
                    const by = padT + plotH - h;
                    return (
                      <rect
                        key={s.key}
                        x={bx}
                        y={by}
                        width={barW}
                        height={h}
                        rx="3"
                        fill={s.color}
                        opacity={hoveredIdx !== null && !isHovered ? 0.55 : 1}
                      />
                    );
                  })}
                  {showLabel && (
                    <text
                      x={gx + groupW / 2}
                      y={chartH - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight={isHovered ? '600' : '500'}
                      fill={isHovered ? '#101827' : '#64748B'}
                    >
                      {bucket.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {hoveredBucket && (
          <div className="pointer-events-none absolute right-3 top-1 z-10 rounded-xl border border-slate-200 bg-[#101827] px-3 py-2 text-[11.5px] text-white shadow-lg">
            <p className="font-semibold text-white">{hoveredBucket.fullLabel || hoveredBucket.label}</p>
            <div className="mt-1 space-y-0.5 tabular-nums text-slate-200">
              <p className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#4361EE]" /> Registered
                </span>
                <span className="font-semibold text-white">{hoveredBucket.registered}</span>
              </p>
              <p className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#7C3AED]" /> Enrolled
                </span>
                <span className="font-semibold text-white">{hoveredBucket.enrolled}</span>
              </p>
              <p className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#06B6D4]" /> Activated
                </span>
                <span className="font-semibold text-white">{hoveredBucket.activated}</span>
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
