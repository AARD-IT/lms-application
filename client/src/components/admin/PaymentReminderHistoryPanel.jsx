import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, History, RefreshCw, RotateCcw, Search, X } from 'lucide-react';
import { getPaymentReminderHistory, retryPaymentReminderLog, toErrorMessage } from '../../api/client';
import Button from '../common/Button.jsx';
import { AdminTabs, EmptyRow, LoadingRow, Panel, Pill, formatDate, formatMoney, useFlash } from './ui.jsx';

const STATUS_TABS = [
  { value: '', label: 'All' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
  { value: 'skipped', label: 'Skipped' },
];

const DELIVERY_META = {
  sent: { label: 'Sent', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' },
  skipped: { label: 'Skipped', tone: 'gray' },
  processing: { label: 'Processing', tone: 'blue' },
};

export default function PaymentReminderHistoryPanel({ learnerFilter, onClearLearnerFilter }) {
  const flash = useFlash();
  const showError = flash.error;

  const [deliveryStatus, setDeliveryStatus] = useState('');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1, hasMore: false });
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    return getPaymentReminderHistory({
      deliveryStatus: deliveryStatus || undefined,
      studentId: learnerFilter?.id || undefined,
      search: search.trim() || undefined,
      from: fromDate || undefined,
      to: toDate || undefined,
      page,
      limit: 25,
    })
      .then((res) => {
        setLogs(res.logs || []);
        if (res.pagination) setPagination(res.pagination);
      })
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [deliveryStatus, learnerFilter?.id, search, fromDate, toDate, page, showError]);

  useEffect(() => {
    setPage(1);
  }, [deliveryStatus, learnerFilter?.id, search, fromDate, toDate]);

  useEffect(() => {
    const id = setTimeout(() => load(), 180);
    return () => clearTimeout(id);
  }, [load]);

  const handleRetry = async (log) => {
    setRetryingId(log.id);
    try {
      const res = await retryPaymentReminderLog(log.id);
      flash.success(res.message || `Retried reminder for ${log.student?.name || 'learner'}.`);
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setRetryingId('');
    }
  };

  return (
    <div className="space-y-4">
      {flash.node}

      <Panel
        icon={History}
        title="Reminder delivery history"
        description="Complete idempotent audit ledger across automated schedules, manual sends, retries, and post-reminder completions."
        actions={
          <Button size="sm" variant="secondary" onClick={load} loading={loading}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        }
        bodyClassName=""
      >
        <div className="flex flex-col gap-3 border-b border-ink-100 bg-[#F1F5F9]/70 px-5 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <AdminTabs value={deliveryStatus} onChange={setDeliveryStatus} tabs={STATUS_TABS} />
            {learnerFilter && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#4361EE]/10 px-3 py-1 text-xs font-semibold text-[#4361EE]">
                Learner: {learnerFilter.name}
                <button
                  type="button"
                  onClick={onClearLearnerFilter}
                  aria-label="Clear learner filter"
                  className="rounded-full p-0.5 hover:bg-[#4361EE]/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-ink-200 bg-white px-2.5 py-2 text-xs text-[#101827] focus:border-[#4361EE] focus:outline-none"
            />
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-ink-200 bg-white px-2.5 py-2 text-xs text-[#101827] focus:border-[#4361EE] focus:outline-none"
            />
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search learner, stage, ref…"
                className="w-full rounded-lg border border-ink-200 bg-white py-2 pl-9 pr-3 text-sm text-[#101827] placeholder:text-ink-400 focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20"
              />
            </div>
          </div>
        </div>

        {loading && logs.length === 0 ? (
          <LoadingRow label="Loading reminder history…" />
        ) : logs.length === 0 ? (
          <EmptyRow
            icon={History}
            title="No reminder history recorded yet"
            description="Every scheduled, manual, or retried payment reminder will be tracked here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-ink-100 bg-[#101827] text-[11px] font-semibold uppercase tracking-wider text-white">
                  <th className="px-4 py-3 sm:pl-6">Learner</th>
                  <th className="px-4 py-3">Course / Package</th>
                  <th className="px-4 py-3">Stage & Type</th>
                  <th className="px-4 py-3">Due & Amount</th>
                  <th className="px-4 py-3">Scheduled / Sent</th>
                  <th className="px-4 py-3">Delivery</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3 text-right sm:pr-6">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {logs.map((log) => {
                  const statusMeta = DELIVERY_META[log.deliveryStatus] || { label: log.deliveryStatus, tone: 'gray' };
                  return (
                    <tr key={log.id} className="align-top transition hover:bg-[#F1F5F9]/50">
                      <td className="px-4 py-3.5 sm:pl-6">
                        <p className="font-semibold text-[#101827]">{log.student?.name || 'Deleted learner'}</p>
                        <p className="text-[12px] text-[#1E293B]/75">{log.student?.email || '—'}</p>
                      </td>

                      <td className="px-4 py-3.5">
                        <p className="font-medium text-[#1E293B]">{log.courseOrPackageName || '—'}</p>
                        {log.paymentReference && (
                          <p className="mt-0.5 text-[11px] font-mono text-ink-500">Ref: {log.paymentReference}</p>
                        )}
                        <p className="mt-0.5 line-clamp-1 text-[11.5px] text-ink-500" title={log.title}>
                          {log.title}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-[#101827]">{log.stageLabel || log.stageKey}</span>
                          <Pill tone={log.isManual ? 'blue' : 'gray'}>{log.isManual ? 'Manual' : 'Auto'}</Pill>
                        </div>
                        <p className="mt-0.5 text-[11px] text-ink-400">
                          Source: {log.triggerSource}
                          {log.retryCount > 0 ? ` · Retries: ${log.retryCount}` : ''}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 tabular-nums">
                        <p className="font-semibold text-[#101827]">{formatMoney(log.outstandingAmount ?? log.amount)}</p>
                        <p className="text-[11.5px] text-ink-500">
                          Due: {log.dueDate ? formatDate(log.dueDate) : '—'}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 text-[12px]">
                        <p className="text-ink-500">Sched: {formatDate(log.scheduledFor, true)}</p>
                        <p className="font-medium text-[#1E293B]">
                          Sent: {log.sentAt ? formatDate(log.sentAt, true) : '—'}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <Pill tone={statusMeta.tone}>{statusMeta.label}</Pill>
                        {log.emailStatus && log.emailStatus !== 'not_requested' && (
                          <p className="mt-1 text-[11px] text-ink-500">Email: {log.emailStatus}</p>
                        )}
                        {log.failureReason && (
                          <p className="mt-1 max-w-[220px] text-[11.5px] text-red-600">{log.failureReason}</p>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {log.paymentCompletedAfterReminder ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-600/15">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Paid {log.paymentCompletedAt ? formatDate(log.paymentCompletedAt) : ''}
                          </span>
                        ) : (
                          <span className="text-[12px] text-ink-400">Awaiting payment</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right sm:pr-6">
                        {log.deliveryStatus === 'failed' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={retryingId === log.id}
                            onClick={() => handleRetry(log)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            Retry
                          </Button>
                        ) : (
                          <span className="text-[11px] text-ink-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-ink-100 px-5 py-3 text-xs text-ink-500 sm:px-6">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={pagination.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button size="sm" variant="secondary" disabled={!pagination.hasMore} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
