import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Clock,
  IndianRupee,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatMoney } from '../ui.jsx';

function ComparisonPill({ pct, fallbackText }) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) {
    return fallbackText ? (
      <span className="inline-flex items-center rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-medium text-[#1E293B]">
        {fallbackText}
      </span>
    ) : null;
  }
  const positive = pct >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
        positive ? 'bg-[#06B6D4]/12 text-[#0E7490]' : 'bg-rose-50 text-rose-700'
      }`}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <ArrowDownRight className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      {positive ? '+' : ''}
      {pct}%
    </span>
  );
}

/**
 * Six headline KPI cards arranged in one row on xl desktop screens, strictly using
 * Analytics Avenue's palette (#101827, #1E293B, #4361EE, #7C3AED, #06B6D4, #FFFFFF, #F1F5F9).
 */
export default function KpiCardRow({ data, isSuperAdmin }) {
  const learners = data?.learners || {};
  const enrolments = data?.enrolments || {};
  const payments = data?.payments || {};
  const comparisons = data?.comparisons || {};

  const enrolledCount = enrolments.totalLearners ?? learners.enrolled ?? 0;
  const activatedCount = enrolments.activatedLearners ?? 0;
  const pendingActivationCount = enrolments.pendingActivationLearners ?? 0;

  const activatedShare =
    enrolledCount > 0 ? `${Math.round((activatedCount / enrolledCount) * 100)}% of enrolled` : '0% of enrolled';
  const pendingShare =
    enrolledCount > 0 ? `${Math.round((pendingActivationCount / enrolledCount) * 100)}% of enrolled` : '0% of enrolled';

  const cards = [
    {
      id: 'registered',
      title: 'Registered Learners',
      value: Number(learners.total ?? 0).toLocaleString('en-IN'),
      icon: Users,
      iconBg: 'bg-[#4361EE]/10 text-[#4361EE]',
      accentBorder: 'hover:border-[#4361EE]/40',
      pct: comparisons.registeredPct,
      fallback: `${learners.newThisMonth ?? 0} this mo`,
      desc: `${enrolledCount} enrolled · ${learners.notEnrolled ?? 0} not enrolled`,
      to: '/admin/learners?view=registered',
    },
    {
      id: 'enrolled',
      title: 'Enrolled Learners',
      value: Number(enrolledCount).toLocaleString('en-IN'),
      icon: UserCheck,
      iconBg: 'bg-[#7C3AED]/10 text-[#7C3AED]',
      accentBorder: 'hover:border-[#7C3AED]/40',
      pct: comparisons.enrolledPct,
      fallback: `${enrolments.newLearnersThisMonth ?? 0} this mo`,
      desc: `${enrolments.newLearnersThisMonth ?? 0} new enrolments this month`,
      to: '/admin/learners?enrolment=enrolled',
    },
    {
      id: 'activated',
      title: 'Activated Learners',
      value: Number(activatedCount).toLocaleString('en-IN'),
      icon: ShieldCheck,
      iconBg: 'bg-[#06B6D4]/12 text-[#0891B2]',
      accentBorder: 'hover:border-[#06B6D4]/40',
      pct: comparisons.activatedPct,
      fallback: activatedShare,
      desc: `${activatedShare} with live LMS access`,
      to: '/admin/learners?enrolment=activated',
    },
    {
      id: 'pending-activation',
      title: 'Pending Activation',
      value: Number(pendingActivationCount).toLocaleString('en-IN'),
      icon: Clock,
      iconBg: 'bg-[#1E293B]/10 text-[#1E293B]',
      accentBorder: 'hover:border-[#1E293B]/35',
      pct: null,
      fallback: pendingShare,
      desc: 'Confirmed enrolment awaiting PIN',
      to: '/admin/learners?enrolment=pending_activation',
    },
    {
      id: 'course-enrollments',
      title: 'Course Enrollments',
      value: Number(enrolments.totalCourseEnrolments ?? 0).toLocaleString('en-IN'),
      icon: BookOpen,
      iconBg: 'bg-[#4361EE]/10 text-[#4361EE]',
      accentBorder: 'hover:border-[#4361EE]/40',
      pct: comparisons.courseEnrolmentsPct,
      fallback: `${enrolments.monthCourseEnrolments ?? 0} this mo`,
      desc: `${enrolments.monthCourseEnrolments ?? 0} course seats added this month`,
      to: isSuperAdmin ? '/admin/courses' : '/admin/learners?enrolment=enrolled',
    },
    {
      id: 'collections',
      title: 'Total Verified Collections',
      value: formatMoney(payments.successfulAmount || 0),
      icon: IndianRupee,
      iconBg: 'bg-[#101827] text-white',
      accentBorder: 'hover:border-[#4361EE]/45',
      pct: comparisons.collectionsPct,
      fallback: `${payments.successfulCount ?? 0} verified`,
      desc: `${formatMoney(payments.monthAmount || 0)} collected this month`,
      to: '/admin/payments',
    },
  ];

  return (
    <section
      aria-label="Key performance metrics"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <Link
            key={card.id}
            to={card.to}
            aria-label={`${card.title}: ${card.value}`}
            className={`group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_2px_10px_rgba(16,24,39,0.04)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_22px_rgba(16,24,39,0.07)] ${card.accentBorder}`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${card.iconBg}`}>
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <ComparisonPill pct={card.pct} fallbackText={card.fallback} />
              </div>

              <p className="mt-3 text-[12.5px] font-medium text-[#1E293B]/75">{card.title}</p>
              <p className="mt-1 truncate text-[22px] font-bold tracking-tight text-[#101827] tabular-nums">
                {card.value}
              </p>
            </div>

            <p className="mt-2.5 truncate border-t border-[#F1F5F9] pt-2 text-[11px] font-medium text-slate-500">
              {card.desc}
            </p>
          </Link>
        );
      })}
    </section>
  );
}
