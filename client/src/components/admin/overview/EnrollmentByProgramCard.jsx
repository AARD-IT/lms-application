import { Link } from 'react-router-dom';
import { Layers } from 'lucide-react';

const BAR_COLORS = {
  basic_lms: '#4361EE',
  partial_lms: '#7C3AED',
  full_lms: '#06B6D4',
  other_packages: '#1E293B',
};

/**
 * Horizontal bar chart showing learner distribution across Basic LMS, Partial LMS,
 * Full LMS, and other configured LMS packages.
 */
export default function EnrollmentByProgramCard({ programs = [], enrolledTotal = 0 }) {
  const maxCount = Math.max(1, ...programs.map((p) => p.count || 0));

  return (
    <section className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#06B6D4]/12 text-[#0891B2]">
            <Layers className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Enrollment by Program</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              Share across {enrolledTotal} enrolled learners by package tier
            </p>
          </div>
        </div>
        <Link
          to="/admin/learners?enrolment=enrolled"
          className="text-[12.5px] font-semibold text-[#4361EE] hover:text-[#3451D1]"
        >
          View learners
        </Link>
      </div>

      {programs.length === 0 ? (
        <div className="mt-6 grid h-40 place-items-center rounded-xl bg-[#F1F5F9]/60 text-xs text-slate-500">
          No program enrolments yet.
        </div>
      ) : (
        <ul className="mt-5 space-y-4">
          {programs.map((prog) => {
            const fill = BAR_COLORS[prog.key] || '#4361EE';
            const widthPct = prog.count > 0 ? Math.max(6, (prog.count / maxCount) * 100) : 0;
            return (
              <li key={prog.key || prog.label}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3">
                  <span className="truncate text-[13px] font-semibold text-[#101827]">{prog.label}</span>
                  <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                    <span className="text-[13.5px] font-bold text-[#101827]">{prog.count}</span>
                    <span className="w-11 text-right text-[11.5px] font-medium text-slate-500">
                      {prog.percent}%
                    </span>
                  </div>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F1F5F9]">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${widthPct}%`, backgroundColor: fill }}
                  />
                </div>
                {Array.isArray(prog.details) && prog.details.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {prog.details.map((sub) => (
                      <span
                        key={sub.name}
                        className="inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-medium text-[#1E293B]"
                      >
                        {sub.name}: <strong className="font-semibold">{sub.count}</strong> ({sub.percent}%)
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
