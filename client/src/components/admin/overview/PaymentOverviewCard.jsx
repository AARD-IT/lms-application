import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, CheckCircle2, Clock3, CreditCard, XCircle } from 'lucide-react';
import { formatMoney } from '../ui.jsx';

/**
 * Compact payment overview card showing verified collections, pending payments,
 * failed payments, and month-over-month comparison.
 */
export default function PaymentOverviewCard({ payments = {}, comparisons = {} }) {
  const pct = comparisons.collectionsPct;
  const hasHistorical = pct !== null && pct !== undefined && !Number.isNaN(pct);
  const positive = hasHistorical && pct >= 0;

  return (
    <section className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
            <CreditCard className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Payment Overview</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">LMS Razorpay checkout collections &amp; status</p>
          </div>
        </div>
        <Link to="/admin/payments" className="text-[12.5px] font-semibold text-[#4361EE] hover:text-[#3451D1]">
          All payments
        </Link>
      </div>

      {/* Primary Total Verified Collections */}
      <div className="mt-4 rounded-xl bg-[#F1F5F9]/90 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1E293B]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#06B6D4]" aria-hidden="true" />
            Total Verified Collections
          </span>
          {hasHistorical ? (
            <span
              className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                positive ? 'bg-[#06B6D4]/15 text-[#0E7490]' : 'bg-rose-100 text-rose-700'
              }`}
            >
              {positive ? (
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
              )}
              {positive ? '+' : ''}
              {pct}% vs last mo
            </span>
          ) : (
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#1E293B]">
              {payments.successfulCount || 0} verified
            </span>
          )}
        </div>
        <p className="mt-1.5 text-2xl font-bold tracking-tight text-[#101827] tabular-nums">
          {formatMoney(payments.successfulAmount || 0)}
        </p>
        <p className="mt-1 text-[11.5px] text-slate-500">
          {formatMoney(payments.monthAmount || 0)} this month
          {comparisons.prevMonthCollections > 0
            ? ` · ${formatMoney(comparisons.prevMonthCollections)} last month`
            : ''}
        </p>
      </div>

      {/* Pending & Failed rows */}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Link
          to="/admin/payments?status=pending"
          className="rounded-xl border border-slate-200/80 bg-white p-3 transition hover:border-[#4361EE]/40"
        >
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500">
            <Clock3 className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
            Pending
          </div>
          <p className="mt-1 text-lg font-bold text-[#101827] tabular-nums">{payments.pendingCount ?? 0}</p>
          <p className="text-[11px] text-slate-500 tabular-nums">{formatMoney(payments.pendingAmount || 0)}</p>
        </Link>

        <Link
          to="/admin/payments?status=failed"
          className="rounded-xl border border-slate-200/80 bg-white p-3 transition hover:border-[#4361EE]/40"
        >
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500">
            <XCircle className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
            Failed
          </div>
          <p className="mt-1 text-lg font-bold text-[#101827] tabular-nums">{payments.failedCount ?? 0}</p>
          <p className="text-[11px] text-slate-500 tabular-nums">{formatMoney(payments.failedAmount || 0)}</p>
        </Link>
      </div>

      {/* Compact Checkout Scope Note */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2.5 text-[11px] text-slate-500 tabular-nums">
        <span>LMS Razorpay Verified: {formatMoney(payments.lmsRazorpayRevenue ?? payments.successfulAmount ?? 0)}</span>
        <span>{payments.lmsRazorpayCount ?? payments.successfulCount ?? 0} verified checkout(s)</span>
      </div>
    </section>
  );
}
