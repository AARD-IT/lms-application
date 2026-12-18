import { useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';

const WINDOWS = [
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '90d', label: '90 Days' },
];

/**
 * Line & area chart visualizing course enrolments (distinct learner-course seats,
 * separate from unique learners) over time with interactive tooltips and data points.
 */
export default function CourseEnrollmentsChartCard({ trends, totalCourseEnrolments = 0 }) {
  const [windowKey, setWindowKey] = useState('30d');
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const activeWindow = trends?.[windowKey] || { buckets: [], totals: { courseEnrolments: 0 } };
  const buckets = activeWindow.buckets || [];
  const windowTotal = activeWindow.totals?.courseEnrolments ?? 0;

  const maxVal = useMemo(() => {
    let m = 1;
    for (const b of buckets) m = Math.max(m, b.courseEnrolments || 0);
    return m;
  }, [buckets]);

  const yMax = useMemo(() => {
    if (maxVal <= 4) return 4;
    const step = Math.ceil(maxVal / 4);
    return step * 4;
  }, [maxVal]);

  const yTicks = [yMax, Math.round((yMax * 3) / 4), Math.round(yMax / 2), Math.round(yMax / 4), 0];

  const chartW = 640;
  const chartH = 228;
  const padL = 38;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const points = useMemo(() => {
    if (!buckets.length) return [];
    const stepX = buckets.length > 1 ? plotW / (buckets.length - 1) : 0;
    return buckets.map((b, i) => {
      const x = buckets.length > 1 ? padL + i * stepX : padL + plotW / 2;
      const y = padT + plotH - ((b.courseEnrolments || 0) / yMax) * plotH;
      return { x, y, ...b };
    });
  }, [buckets, plotW, plotH, yMax]);

  const linePath = useMemo(() => {
    if (!points.length) return '';
    return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  }, [points]);

  const areaPath = useMemo(() => {
    if (!points.length) return '';
    const baseY = (padT + plotH).toFixed(1);
    const first = points[0];
    const last = points[points.length - 1];
    return `${linePath} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
  }, [points, linePath, plotH]);

  const hoveredPoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <section className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
            <TrendingUp className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Course Enrollments Over Time</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              {windowTotal} course seats added in window · {totalCourseEnrolments} total course enrolments
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1" role="tablist" aria-label="Course enrolment window">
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
                  active ? 'bg-white text-[#101827] shadow-xs' : 'text-slate-500 hover:text-[#101827]'
                }`}
              >
                {w.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="relative mt-4 w-full">
        {points.length === 0 ? (
          <div className="grid h-52 place-items-center rounded-xl bg-[#F1F5F9]/60 text-xs text-slate-500">
            No course enrolments recorded in this period.
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="h-56 w-full overflow-visible"
            role="img"
            aria-label="Course enrollments over time area chart"
          >
            <defs>
              <linearGradient id="courseEnrolAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4361EE" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#4361EE" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {yTicks.map((tick, idx) => {
              const y = padT + plotH - (tick / yMax) * plotH;
              return (
                <g key={`${tick}-${idx}`}>
                  <line x1={padL} x2={chartW - padR} y1={y} y2={y} stroke="#F1F5F9" strokeWidth="1.2" />
                  <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748B" className="tabular-nums">
                    {tick}
                  </text>
                </g>
              );
            })}

            <path d={areaPath} fill="url(#courseEnrolAreaGrad)" />
            <path d={linePath} fill="none" stroke="#4361EE" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

            {hoveredPoint && (
              <line
                x1={hoveredPoint.x}
                x2={hoveredPoint.x}
                y1={padT}
                y2={padT + plotH}
                stroke="#06B6D4"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            )}

            {points.map((pt, idx) => {
              const isHovered = hoveredIdx === idx;
              const showLabel = points.length <= 10 || idx % 2 === 0 || idx === points.length - 1;
              return (
                <g
                  key={pt.label}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={pt.x - Math.max(12, plotW / (points.length * 2))}
                    y={padT}
                    width={Math.max(24, plotW / points.length)}
                    height={plotH}
                    fill="transparent"
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isHovered ? 5.5 : 3.5}
                    fill={isHovered ? '#06B6D4' : '#4361EE'}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                  {showLabel && (
                    <text
                      x={pt.x}
                      y={chartH - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight={isHovered ? '600' : '500'}
                      fill={isHovered ? '#101827' : '#64748B'}
                    >
                      {pt.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {hoveredPoint && (
          <div className="pointer-events-none absolute right-3 top-1 z-10 rounded-xl bg-[#101827] px-3 py-2 text-[11.5px] text-white shadow-lg">
            <p className="font-semibold">{hoveredPoint.fullLabel || hoveredPoint.label}</p>
            <div className="mt-1 space-y-0.5 tabular-nums text-slate-200">
              <p className="flex items-center justify-between gap-4">
                <span>Course seats added</span>
                <span className="font-semibold text-[#06B6D4]">{hoveredPoint.courseEnrolments}</span>
              </p>
              <p className="flex items-center justify-between gap-4">
                <span>Cumulative total</span>
                <span className="font-semibold text-white">{hoveredPoint.cumulativeCourseEnrolments}</span>
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
