import { GraduationCap } from 'lucide-react';

/**
 * Visual course progress summary driven by existing saved Progress records and
 * shared `computeCourseProgress` rules without altering progress tracking logic.
 */
export default function CourseProgressCard({ summary = {} }) {
  const avg = Number(summary.averageProgress || 0);
  const completed = Number(summary.completedLessons || 0);
  const inProgress = Number(summary.inProgressLessons || 0);
  const notStarted = Number(summary.notStartedLessons || 0);
  const total = Math.max(1, completed + inProgress + notStarted);

  const completedPct = Math.round((completed / total) * 100);
  const inProgressPct = Math.round((inProgress / total) * 100);
  const notStartedPct = Math.max(0, 100 - completedPct - inProgressPct);

  const items = [
    {
      label: 'Completed lessons',
      count: completed,
      pct: completedPct,
      color: '#4361EE',
      dot: 'bg-[#4361EE]',
    },
    {
      label: 'Lessons in progress',
      count: inProgress,
      pct: inProgressPct,
      color: '#06B6D4',
      dot: 'bg-[#06B6D4]',
    },
    {
      label: 'Not-started lessons',
      count: notStarted,
      pct: notStartedPct,
      color: '#CBD5E1',
      dot: 'bg-slate-300',
    },
  ];

  return (
    <section className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#7C3AED]/10 text-[#7C3AED]">
            <GraduationCap className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Course Progress</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              Across {summary.trackedLearnersCount ?? 0} enrolled learners
            </p>
          </div>
        </div>
        <span className="rounded-full bg-[#4361EE]/10 px-2.5 py-1 text-xs font-bold text-[#4361EE] tabular-nums">
          {avg}% avg
        </span>
      </div>

      {/* Average progress headline + stacked bar */}
      <div className="mt-4 rounded-xl bg-[#F1F5F9]/85 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12px] font-medium text-[#1E293B]">Average Learner Progress</span>
          <span className="text-xl font-bold text-[#101827] tabular-nums">{avg}%</span>
        </div>

        <div
          className="mt-2.5 flex h-3 w-full overflow-hidden rounded-full bg-white"
          role="img"
          aria-label={`Lesson progress split: ${completedPct}% completed, ${inProgressPct}% in progress, ${notStartedPct}% not started`}
        >
          {completed > 0 && (
            <div style={{ width: `${(completed / total) * 100}%`, backgroundColor: '#4361EE' }} />
          )}
          {inProgress > 0 && (
            <div style={{ width: `${(inProgress / total) * 100}%`, backgroundColor: '#06B6D4' }} />
          )}
          {notStarted > 0 && (
            <div style={{ width: `${(notStarted / total) * 100}%`, backgroundColor: '#CBD5E1' }} />
          )}
        </div>
      </div>

      {/* Three breakdown rows */}
      <ul className="mt-4 space-y-2.5">
        {items.map((item) => (
          <li key={item.label} className="flex items-center justify-between gap-3 text-[12.5px]">
            <span className="inline-flex items-center gap-2 font-medium text-[#1E293B]">
              <span className={`h-2.5 w-2.5 rounded-full ${item.dot}`} aria-hidden="true" />
              {item.label}
            </span>
            <span className="tabular-nums text-slate-600">
              <strong className="font-semibold text-[#101827]">{item.count}</strong> ({item.pct}%)
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
