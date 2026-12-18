import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PieChart } from 'lucide-react';

/**
 * Donut chart breaking down registered learners into Activated, Enrolled (Pending Activation),
 * and Registered (Not Enrolled), showing total registered learners at the center.
 */
export default function LearnerStatusDonutCard({ breakdown }) {
  const [hoveredKey, setHoveredKey] = useState(null);

  const totalRegistered = Number(breakdown?.totalRegistered || 0);
  const activated = Number(breakdown?.activated || 0);
  const pendingActivation = Number(breakdown?.pendingActivation || 0);
  const notEnrolled = Number(breakdown?.notEnrolled || 0);
  const suspendedEnrolled = Number(breakdown?.suspendedEnrolled || 0);

  const rawSegments = [
    {
      key: 'activated',
      label: 'Activated Learners',
      count: activated,
      color: '#4361EE',
      to: '/admin/learners?enrolment=activated',
    },
    {
      key: 'pending',
      label: 'Enrolled · Pending Activation',
      count: pendingActivation,
      color: '#06B6D4',
      to: '/admin/learners?enrolment=pending_activation',
    },
    {
      key: 'not_enrolled',
      label: 'Registered · Not Enrolled',
      count: notEnrolled,
      color: '#7C3AED',
      to: '/admin/learners?enrolment=not_enrolled',
    },
    ...(suspendedEnrolled > 0
      ? [
          {
            key: 'suspended',
            label: 'Enrolled · Suspended',
            count: suspendedEnrolled,
            color: '#1E293B',
            to: '/admin/learners?enrolment=enrolled',
          },
        ]
      : []),
  ];

  const denom = Math.max(
    1,
    rawSegments.reduce((s, seg) => s + seg.count, 0)
  );

  const segments = rawSegments.map((seg) => ({
    ...seg,
    percent: totalRegistered > 0 ? Math.round((seg.count / totalRegistered) * 1000) / 10 : 0,
  }));

  const radius = 64;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;
  const arcs = segments.map((seg) => {
    const length = (seg.count / denom) * circumference;
    const dashArray = `${Math.max(0, length)} ${circumference}`;
    const dashOffset = -cumulativeOffset;
    cumulativeOffset += length;
    return { ...seg, dashArray, dashOffset };
  });

  const activeSeg = segments.find((s) => s.key === hoveredKey);

  return (
    <section className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#7C3AED]/10 text-[#7C3AED]">
            <PieChart className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Learner Status Breakdown</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              Classification across activation &amp; enrolment states
            </p>
          </div>
        </div>
      </div>

      <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row">
        {/* Donut SVG */}
        <div className="relative flex shrink-0 items-center justify-center">
          <svg
            viewBox="0 0 180 180"
            className="h-44 w-44 -rotate-90"
            role="img"
            aria-label="Learner status donut chart"
          >
            <circle
              cx="90"
              cy="90"
              r={radius}
              fill="none"
              stroke="#F1F5F9"
              strokeWidth={strokeWidth}
            />
            {totalRegistered > 0 &&
              arcs.map(
                (arc) =>
                  arc.count > 0 && (
                    <circle
                      key={arc.key}
                      cx="90"
                      cy="90"
                      r={radius}
                      fill="none"
                      stroke={arc.color}
                      strokeWidth={hoveredKey === arc.key ? strokeWidth + 4 : strokeWidth}
                      strokeDasharray={arc.dashArray}
                      strokeDashoffset={arc.dashOffset}
                      className="cursor-pointer transition-all duration-200"
                      opacity={hoveredKey && hoveredKey !== arc.key ? 0.5 : 1}
                      onMouseEnter={() => setHoveredKey(arc.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                    />
                  )
              )}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-2xl font-bold tracking-tight text-[#101827] tabular-nums">
              {activeSeg ? activeSeg.count : totalRegistered}
            </span>
            <span className="mt-0.5 max-w-[96px] truncate text-[11px] font-medium text-slate-500">
              {activeSeg ? `${activeSeg.percent}%` : 'Registered'}
            </span>
          </div>
        </div>

        {/* Category counts & percentages alongside */}
        <ul className="w-full min-w-0 flex-1 space-y-2.5">
          {segments.map((seg) => (
            <li key={seg.key}>
              <Link
                to={seg.to}
                onMouseEnter={() => setHoveredKey(seg.key)}
                onMouseLeave={() => setHoveredKey(null)}
                className="flex items-center justify-between gap-3 rounded-xl border border-transparent bg-[#F1F5F9]/75 px-3.5 py-2.5 transition hover:border-slate-200 hover:bg-white"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-[12.5px] font-medium text-[#1E293B]">{seg.label}</span>
                </div>
                <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                  <span className="text-[13.5px] font-bold text-[#101827]">{seg.count}</span>
                  <span className="w-11 text-right text-[11.5px] font-medium text-slate-500">
                    {seg.percent}%
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
