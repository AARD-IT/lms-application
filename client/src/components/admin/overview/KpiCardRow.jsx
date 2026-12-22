import { Link } from 'react-router-dom';
import {
  Clock,
  IndianRupee,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatMoney } from '../ui.jsx';

/**
 * Five headline KPI cards arranged in one equal-width row on xl desktop screens,
 * using Asia/Kolkata calendar-month counts and wrapping cleanly on smaller viewports.
 */
export default function KpiCardRow({ data }) {
  const learners = data?.learners || {};
  const enrolments = data?.enrolments || {};
  const payments = data?.payments || {};
  const kpi = data?.kpiMonthly || {};

  const registeredTotal = learners.total ?? 0;
  const enrolledTotal = enrolments.totalLearners ?? learners.enrolled ?? 0;
  const activatedTotal = enrolments.activatedLearners ?? 0;
  const pendingActivationTotal = enrolments.pendingActivationLearners ?? 0;
  const col = kpi.collections || { thisMonthAmount: 0, lastMonthAmount: 0 };
  const verifiedCollectionsTotal = col.totalAmount ?? payments.successfulAmount ?? 0;

  const reg = kpi.registered || { thisMonth: 0, lastMonth: 0 };
  const enr = kpi.enrolled || { thisMonth: 0, lastMonth: 0 };
  const act = kpi.activated || { thisMonth: 0, lastMonth: 0 };
  const pend = kpi.pendingActivation || { fromThisMonth: 0, older: 0 };

  const cards = [
    {
      id: 'registered',
      title: 'Registered Learners',
      value: Number(registeredTotal).toLocaleString('en-IN'),
      icon: Users,
      iconBg: 'bg-[#4361EE]/10 text-[#4361EE]',
      accentBorder: 'hover:border-[#4361EE]/40',
      desc: `This month: ${Number(reg.thisMonth ?? 0).toLocaleString('en-IN')} | Last month: ${Number(reg.lastMonth ?? 0).toLocaleString('en-IN')}`,
      to: '/admin/learners?view=registered',
    },
    {
      id: 'enrolled',
      title: 'Enrolled Learners',
      value: Number(enrolledTotal).toLocaleString('en-IN'),
      icon: UserCheck,
      iconBg: 'bg-[#7C3AED]/10 text-[#7C3AED]',
      accentBorder: 'hover:border-[#7C3AED]/40',
      desc: `This month: ${Number(enr.thisMonth ?? 0).toLocaleString('en-IN')} | Last month: ${Number(enr.lastMonth ?? 0).toLocaleString('en-IN')}`,
      to: '/admin/learners?enrolment=enrolled',
    },
    {
      id: 'activated',
      title: 'Activated Learners',
      value: Number(activatedTotal).toLocaleString('en-IN'),
      icon: ShieldCheck,
      iconBg: 'bg-[#06B6D4]/12 text-[#0891B2]',
      accentBorder: 'hover:border-[#06B6D4]/40',
      desc: `This month: ${Number(act.thisMonth ?? 0).toLocaleString('en-IN')} | Last month: ${Number(act.lastMonth ?? 0).toLocaleString('en-IN')}`,
      to: '/admin/learners?enrolment=activated',
    },
    {
      id: 'pending-activation',
      title: 'Pending Activation',
      value: Number(pendingActivationTotal).toLocaleString('en-IN'),
      icon: Clock,
      iconBg: 'bg-[#1E293B]/10 text-[#1E293B]',
      accentBorder: 'hover:border-[#1E293B]/35',
      desc: `From this month: ${Number(pend.fromThisMonth ?? 0).toLocaleString('en-IN')} | Older: ${Number(pend.older ?? 0).toLocaleString('en-IN')}`,
      to: '/admin/learners?enrolment=pending_activation',
    },
    {
      id: 'collections',
      title: 'Total Verified Collections',
      value: formatMoney(verifiedCollectionsTotal),
      icon: IndianRupee,
      iconBg: 'bg-[#101827] text-white',
      accentBorder: 'hover:border-[#4361EE]/45',
      desc: `This month: ${formatMoney(col.thisMonthAmount || 0)} | Last month: ${formatMoney(col.lastMonthAmount || 0)}`,
      to: '/admin/payments',
    },
  ];

  return (
    <section
      aria-label="Key performance metrics"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <Link
            key={card.id}
            to={card.to}
            aria-label={`${card.title}: ${card.value}`}
            className={`group flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_2px_10px_rgba(16,24,39,0.04)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_22px_rgba(16,24,39,0.07)] ${card.accentBorder}`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${card.iconBg}`}>
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
              </div>

              <p className="mt-3 text-[12.5px] font-medium text-[#1E293B]/75">{card.title}</p>
              <p className="mt-1 truncate text-[22px] font-bold tracking-tight text-[#101827] tabular-nums">
                {card.value}
              </p>
            </div>

            <p className="mt-2.5 border-t border-[#F1F5F9] pt-2 text-[11px] font-medium leading-snug text-slate-500 whitespace-normal break-words">
              {card.desc}
            </p>
          </Link>
        );
      })}
    </section>
  );
}
