import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  IndianRupee,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatMoney } from '../ui.jsx';

function MonthChangeBadge({ thisMonth, lastMonth }) {
  const curr = Number(thisMonth || 0);
  const prev = Number(lastMonth || 0);

  if (prev <= 0) {
    const isNew = curr > 0;
    return (
      <span
        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
          isNew ? 'bg-[#06B6D4]/12 text-[#0E7490]' : 'bg-[#F1F5F9] text-[#475569]'
        }`}
      >
        {isNew ? 'New' : 'No change'}
      </span>
    );
  }

  const pct = Math.round(((curr - prev) / prev) * 1000) / 10;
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
  const verifiedCollectionsTotal = payments.successfulAmount || 0;

  const reg = kpi.registered || { thisMonth: 0, lastMonth: 0 };
  const enr = kpi.enrolled || { thisMonth: 0, lastMonth: 0 };
  const act = kpi.activated || { thisMonth: 0, lastMonth: 0 };
  const pend = kpi.pendingActivation || { fromThisMonth: 0, older: 0 };
  const col = kpi.collections || { thisMonthAmount: 0, lastMonthAmount: 0 };

  const cards = [
    {
      id: 'registered',
      title: 'Registered Learners',
      value: Number(registeredTotal).toLocaleString('en-IN'),
      icon: Users,
      iconBg: 'bg-[#4361EE]/10 text-[#4361EE]',
      accentBorder: 'hover:border-[#4361EE]/40',
      showBadge: true,
      thisMonth: reg.thisMonth ?? 0,
      lastMonth: reg.lastMonth ?? 0,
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
      showBadge: true,
      thisMonth: enr.thisMonth ?? 0,
      lastMonth: enr.lastMonth ?? 0,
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
      showBadge: true,
      thisMonth: act.thisMonth ?? 0,
      lastMonth: act.lastMonth ?? 0,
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
      showBadge: false,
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
      showBadge: true,
      thisMonth: col.thisMonthAmount ?? 0,
      lastMonth: col.lastMonthAmount ?? 0,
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
            className={`group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_2px_10px_rgba(16,24,39,0.04)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_22px_rgba(16,24,39,0.07)] ${card.accentBorder}`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${card.iconBg}`}>
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                {card.showBadge && (
                  <MonthChangeBadge thisMonth={card.thisMonth} lastMonth={card.lastMonth} />
                )}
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
