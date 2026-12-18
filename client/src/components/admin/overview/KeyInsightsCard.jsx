import { BookOpen, IndianRupee, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react';
import { formatMoney } from '../ui.jsx';

/**
 * Highlighted Key Insights card styled with Analytics Avenue Deep Navy (#101827)
 * & Dark Slate (#1E293B) accents, surfacing dynamic summaries from actual DB metrics.
 */
export default function KeyInsightsCard({ data }) {
  const enrolments = data?.enrolments || {};
  const payments = data?.payments || {};
  const comparisons = data?.comparisons || {};
  const progress = data?.courseProgressSummary || {};

  const totalEnrolled = enrolments.totalLearners ?? 0;
  const activated = enrolments.activatedLearners ?? 0;
  const pendingActivation = enrolments.pendingActivationLearners ?? 0;
  const activationRate = totalEnrolled > 0 ? Math.round((activated / totalEnrolled) * 100) : 0;

  const enrolledGrowth = comparisons.enrolledPct;
  const growthText =
    enrolledGrowth !== null && enrolledGrowth !== undefined
      ? `${enrolledGrowth >= 0 ? '+' : ''}${enrolledGrowth}% vs last month (${comparisons.prevMonthEnrolledLearners ?? 0} prior)`
      : `${enrolments.newLearnersThisMonth ?? 0} new learners enrolled this month`;

  const insights = [
    {
      icon: TrendingUp,
      accent: 'text-[#06B6D4]',
      title: 'Enrolment Growth',
      detail: `${enrolments.newLearnersThisMonth ?? 0} enrolled this month · ${growthText}`,
    },
    {
      icon: ShieldCheck,
      accent: 'text-[#4361EE]',
      title: 'Activation Coverage',
      detail: `${activated} of ${totalEnrolled} enrolled learners activated (${activationRate}%) · ${pendingActivation} pending PIN`,
    },
    {
      icon: BookOpen,
      accent: 'text-[#7C3AED]',
      title: 'Course Seat Volume',
      detail: `${enrolments.totalCourseEnrolments ?? 0} total course enrolments (${enrolments.monthCourseEnrolments ?? 0} this month) · ${progress.averageProgress ?? 0}% avg progress`,
    },
    {
      icon: IndianRupee,
      accent: 'text-[#06B6D4]',
      title: 'Collections Summary',
      detail: `${formatMoney(payments.successfulAmount || 0)} verified overall · ${formatMoney(payments.monthAmount || 0)} this month · ${payments.pendingCount ?? 0} pending`,
    },
  ];

  return (
    <section
      aria-label="Key dashboard insights"
      className="flex flex-col justify-between rounded-2xl border border-[#1E293B] bg-[#101827] p-5 text-white shadow-[0_6px_24px_rgba(16,24,39,0.14)] sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/20 text-[#06B6D4]">
            <Sparkles className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-white">Key Insights</h2>
            <p className="mt-0.5 text-[11.5px] text-slate-400">Live operational highlights</p>
          </div>
        </div>
        <span className="rounded-full bg-[#1E293B] px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#06B6D4]">
          Live DB
        </span>
      </div>

      <ul className="mt-4 space-y-2.5">
        {insights.map((item) => {
          const Icon = item.icon;
          return (
            <li
              key={item.title}
              className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#1E293B]/70 px-3.5 py-2.5"
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${item.accent}`} aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-[12px] font-semibold text-white">{item.title}</p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-slate-300">{item.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
