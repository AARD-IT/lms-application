import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Layers,
  PauseCircle,
  Play,
  PlayCircle,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  createPaymentInstallmentPlan,
  getPaymentReminderOverview,
  pauseLearnerPaymentReminders,
  recordPaymentInstallmentPayment,
  resumeLearnerPaymentReminders,
  runPaymentReminderSweep,
  sendManualPaymentReminder,
  toErrorMessage,
  updatePaymentReminderDueDate,
} from '../../api/client';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  AdminTabs,
  EmptyRow,
  LoadingRow,
  Panel,
  PaymentStatus,
  Pill,
  StatTile,
  formatDate,
  formatMoney,
  useFlash,
} from './ui.jsx';

const ALERT_FILTERS = [
  { value: 'all', label: 'All payments' },
  { value: 'due_soon', label: 'Due soon' },
  { value: 'due_today', label: 'Due today' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
  { value: 'paused', label: 'Reminders paused' },
];

const REMINDER_STATUS_META = {
  due_now: { label: 'Reminder due', tone: 'blue' },
  due_soon: { label: 'Due soon', tone: 'blue' },
  due_today: { label: 'Due today', tone: 'amber' },
  overdue: { label: 'Overdue', tone: 'red' },
  scheduled: { label: 'Scheduled', tone: 'blue' },
  paused: { label: 'Paused', tone: 'amber' },
  completed: { label: 'Stopped (Paid)', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'gray' },
  max_reached: { label: 'Limit reached', tone: 'gray' },
  disabled: { label: 'Automation off', tone: 'gray' },
  unscheduled: { label: 'No due date', tone: 'gray' },
};

export default function PaymentDueAlertsPanel({ onInspectHistory }) {
  const { isSuperAdmin } = useAuth();
  const flash = useFlash();
  const showError = flash.error;

  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [runningSweep, setRunningSweep] = useState(false);
  const [busyKey, setBusyKey] = useState('');

  // Modal states
  const [sendModal, setSendModal] = useState({ open: false, item: null, title: '', message: '' });
  const [dueModal, setDueModal] = useState({ open: false, item: null, dueDate: '' });
  const [payModal, setPayModal] = useState({ open: false, item: null, amount: '', reference: '' });
  const [planModal, setPlanModal] = useState({
    open: false,
    item: null,
    rows: [{ label: 'Installment 1', amount: '', dueDate: '' }],
  });

  const load = useCallback(() => {
    setLoading(true);
    return getPaymentReminderOverview({ filter, search: search.trim() || undefined })
      .then(setData)
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [filter, search, showError]);

  useEffect(() => {
    const id = setTimeout(() => {
      load();
    }, 200);
    return () => clearTimeout(id);
  }, [load]);

  const handleRunNow = async () => {
    setRunningSweep(true);
    try {
      const res = await runPaymentReminderSweep();
      flash.success(
        `Due check finished: checked ${res.checked}, sent ${res.sent}, failed ${res.failed}, skipped ${res.skipped}.`
      );
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setRunningSweep(false);
    }
  };

  const handlePauseToggle = async (item) => {
    setBusyKey(item.targetKey);
    try {
      if (item.student.remindersPaused) {
        await resumeLearnerPaymentReminders(item.student.id);
        flash.success(`Resumed payment reminders for ${item.student.name}.`);
      } else {
        await pauseLearnerPaymentReminders(item.student.id, 'Paused by admin');
        flash.success(`Paused payment reminders for ${item.student.name}.`);
      }
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyKey('');
    }
  };

  const submitManualReminder = async (e) => {
    e.preventDefault();
    const { item, title, message } = sendModal;
    if (!item) return;
    setBusyKey(`send:${item.targetKey}`);
    try {
      await sendManualPaymentReminder(item.targetType, item.targetId, {
        title: title.trim() || undefined,
        message: message.trim() || undefined,
      });
      flash.success(`Payment reminder sent to ${item.student.name}.`);
      setSendModal({ open: false, item: null, title: '', message: '' });
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyKey('');
    }
  };

  const submitDueDate = async (e) => {
    e.preventDefault();
    const { item, dueDate } = dueModal;
    if (!item) return;
    setBusyKey(`due:${item.targetKey}`);
    try {
      await updatePaymentReminderDueDate(item.targetType, item.targetId, dueDate || null);
      flash.success(dueDate ? `Updated due date for ${item.student.name}.` : 'Cleared due date.');
      setDueModal({ open: false, item: null, dueDate: '' });
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyKey('');
    }
  };

  const submitRecordPayment = async (e) => {
    e.preventDefault();
    const { item, amount, reference } = payModal;
    if (!item) return;
    setBusyKey(`pay:${item.targetKey}`);
    try {
      await recordPaymentInstallmentPayment(item.installmentId, {
        amount: amount ? Number(amount) : undefined,
        reference: reference.trim(),
      });
      flash.success(`Recorded verified payment for ${item.student.name}.`);
      setPayModal({ open: false, item: null, amount: '', reference: '' });
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyKey('');
    }
  };

  const submitInstallmentPlan = async (e) => {
    e.preventDefault();
    const { item, rows } = planModal;
    if (!item) return;
    setBusyKey(`plan:${item.targetKey}`);
    try {
      await createPaymentInstallmentPlan(
        item.enrollmentId,
        rows.map((r, i) => ({
          label: r.label.trim() || `Installment ${i + 1}`,
          amount: Number(r.amount),
          dueDate: r.dueDate,
        }))
      );
      flash.success(`Created ${rows.length} installment(s) for ${item.student.name}.`);
      setPlanModal({ open: false, item: null, rows: [{ label: 'Installment 1', amount: '', dueDate: '' }] });
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyKey('');
    }
  };

  const analytics = data?.analytics || {};
  const counts = data?.counts || {};
  const alerts = data?.alerts || [];
  const scheduler = data?.scheduler || {};

  return (
    <div className="space-y-6">
      {flash.node}

      {/* Top Reporting Metrics (only shown when real backend data loaded) */}
      {data && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <StatTile label="Pending payments" value={analytics.totalPendingPayments} hint="Active due obligations" />
          <StatTile label="Due within 7 days" value={analytics.dueWithin7Days} hint="Upcoming schedule" />
          <StatTile
            label="Due today"
            value={analytics.dueToday}
            tone={analytics.dueToday ? 'amber' : undefined}
            hint="Needs payment today"
          />
          <StatTile
            label="Overdue payments"
            value={analytics.overdueCount}
            tone={analytics.overdueCount ? 'red' : undefined}
            hint="Past scheduled due date"
          />
          <StatTile
            label="Reminders sent"
            value={analytics.remindersSent}
            hint={`${analytics.deliveryFailedCount} failed`}
          />
          <StatTile label="Paid after reminder" value={analytics.paymentsCompletedAfterReminder} hint={`${analytics.completedPayments ?? counts.paid ?? 0} total paid`} />
        </section>
      )}

      <Panel
        icon={CreditCard}
        title="Payment due alerts"
        description="Automated payment due schedule across pending enrollments and installments. Stops automatically once payment is verified."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {scheduler.lastRunAt && (
              <span className="text-[12px] text-ink-500">
                Last run: {formatDate(scheduler.lastRunAt, true)} ({scheduler.dailyRunTime} {scheduler.timezone})
              </span>
            )}
            <Button size="sm" variant="secondary" onClick={load} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </Button>
            {isSuperAdmin && (
              <Button
                size="sm"
                onClick={handleRunNow}
                loading={runningSweep}
                className="bg-[#4361EE] hover:bg-[#3451D1]"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Run due check now
              </Button>
            )}
          </div>
        }
        bodyClassName=""
      >
        <div className="flex flex-col gap-3 border-b border-ink-100 bg-[#F1F5F9]/70 px-5 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <AdminTabs
            value={filter}
            onChange={setFilter}
            tabs={ALERT_FILTERS.map((f) => ({ ...f, count: counts[f.value] }))}
          />

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search learner, email or course…"
              className="w-full rounded-lg border border-ink-200 bg-white py-2 pl-9 pr-3 text-sm text-[#101827] placeholder:text-ink-400 focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20"
            />
          </div>
        </div>

        {loading && !data ? (
          <LoadingRow label="Loading payment due alerts…" />
        ) : alerts.length === 0 ? (
          <EmptyRow
            icon={BellRing}
            title="No payment records match this filter"
            description="Pending enrollments, scheduled installments, or overdue balances will appear here automatically."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-ink-100 bg-[#101827] text-[11px] font-semibold uppercase tracking-wider text-white">
                  <th className="px-4 py-3 sm:pl-6">Learner</th>
                  <th className="px-4 py-3">Course / Package</th>
                  <th className="px-4 py-3">Amount & Balance</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3">Last Reminder Sent</th>
                  <th className="px-4 py-3">Next Reminder</th>
                  <th className="px-4 py-3">Reminder Status</th>
                  <th className="px-4 py-3 text-right sm:pr-6">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {alerts.map((item) => {
                  const isPaid = item.paymentStatus === 'completed' || item.paymentStatus === 'cancelled';
                  const remMeta = REMINDER_STATUS_META[item.reminderStatus] || { label: item.reminderStatus, tone: 'gray' };
                  const busy = busyKey.includes(item.targetKey);

                  return (
                    <tr key={item.targetKey} className="align-top transition hover:bg-[#F1F5F9]/50">
                      <td className="px-4 py-3.5 sm:pl-6">
                        <p className="font-semibold text-[#101827]">{item.student.name}</p>
                        <p className="text-[12px] text-[#1E293B]/75">{item.student.email}</p>
                        {item.student.remindersPaused && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            <PauseCircle className="h-3 w-3" />
                            Learner Paused
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <p className="font-medium text-[#1E293B]">{item.courseOrPackageName}</p>
                        {item.targetType === 'installment' && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#7C3AED]/10 px-2 py-0.5 text-[10.5px] font-semibold text-[#7C3AED]">
                            <Layers className="h-3 w-3" />
                            Installment {item.installmentNumber} of {item.totalInstallments}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 tabular-nums">
                        <p className="font-semibold text-[#101827]">{formatMoney(item.amount)}</p>
                        {item.paidAmount > 0 && item.outstandingAmount > 0 && (
                          <p className="text-[11.5px] text-emerald-700">Paid: {formatMoney(item.paidAmount)}</p>
                        )}
                        {!isPaid && (
                          <p className="text-[11.5px] font-medium text-[#4361EE]">
                            Due: {formatMoney(item.outstandingAmount)}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-[#1E293B]">
                            {item.dueDate ? formatDate(item.dueDate) : '—'}
                          </span>
                          {isSuperAdmin && !isPaid && (
                            <button
                              type="button"
                              onClick={() =>
                                setDueModal({
                                  open: true,
                                  item,
                                  dueDate: item.dueDate ? new Date(item.dueDate).toISOString().slice(0, 10) : '',
                                })
                              }
                              title="Edit due date"
                              className="rounded p-1 text-ink-400 transition hover:bg-ink-100 hover:text-[#4361EE]"
                            >
                              <Calendar className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        {item.diffDays !== null && !isPaid && (
                          <p
                            className={`mt-0.5 text-[11px] font-medium ${
                              item.diffDays < 0
                                ? 'text-red-600'
                                : item.diffDays === 0
                                ? 'text-amber-700'
                                : 'text-[#06B6D4]'
                            }`}
                          >
                            {item.diffDays < 0
                              ? `${Math.abs(item.diffDays)}d overdue`
                              : item.diffDays === 0
                              ? 'Due today'
                              : `In ${item.diffDays}d`}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {item.paymentStatus === 'partial' ? (
                          <Pill tone="blue">Partial</Pill>
                        ) : (
                          <PaymentStatus status={item.paymentStatus} />
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {item.lastReminderSent ? (
                          <>
                            <p className="font-medium text-[#1E293B]">{formatDate(item.lastReminderSent, true)}</p>
                            <p className="text-[11px] text-ink-500">{item.lastReminderStage}</p>
                          </>
                        ) : (
                          <span className="text-ink-400">Never</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {item.nextReminderDate ? (
                          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1E293B]">
                            <Clock className="h-3.5 w-3.5 text-[#06B6D4]" />
                            {formatDate(item.nextReminderDate, true)}
                          </span>
                        ) : (
                          <span className="text-ink-400">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <Pill tone={remMeta.tone}>{remMeta.label}</Pill>
                      </td>

                      <td className="px-4 py-3.5 text-right sm:pr-6">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {!isPaid && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => setSendModal({ open: true, item, title: '', message: '' })}
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                              Send
                            </Button>
                          )}

                          {isSuperAdmin && !isPaid && (
                            <Button
                              size="sm"
                              variant="soft"
                              disabled={busy}
                              onClick={() => handlePauseToggle(item)}
                            >
                              {item.student.remindersPaused ? (
                                <>
                                  <PlayCircle className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                                  Resume
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                                  Pause
                                </>
                              )}
                            </Button>
                          )}

                          {isSuperAdmin && item.targetType === 'installment' && !isPaid && (
                            <Button
                              size="sm"
                              variant="soft"
                              disabled={busy}
                              onClick={() =>
                                setPayModal({
                                  open: true,
                                  item,
                                  amount: String(item.outstandingAmount),
                                  reference: '',
                                })
                              }
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              Pay
                            </Button>
                          )}

                          {isSuperAdmin && item.targetType === 'enrollment' && !isPaid && (
                            <Button
                              size="sm"
                              variant="soft"
                              disabled={busy}
                              onClick={() =>
                                setPlanModal({
                                  open: true,
                                  item,
                                  rows: [
                                    {
                                      label: 'Installment 1',
                                      amount: String(Math.ceil((item.outstandingAmount || 0) / 2)),
                                      dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
                                    },
                                    {
                                      label: 'Installment 2',
                                      amount: String(Math.floor((item.outstandingAmount || 0) / 2)),
                                      dueDate: new Date(Date.now() + 37 * 86400000).toISOString().slice(0, 10),
                                    },
                                  ],
                                })
                              }
                            >
                              <Layers className="h-3.5 w-3.5 text-[#7C3AED]" aria-hidden="true" />
                              Split
                            </Button>
                          )}

                          {onInspectHistory && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onInspectHistory(item.student)}
                              title="Inspect reminder history"
                            >
                              <History className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Send Manual Reminder Modal */}
      <Modal
        open={sendModal.open}
        onClose={() => setSendModal({ open: false, item: null, title: '', message: '' })}
        title="Send Payment Reminder"
      >
        {sendModal.item && (
          <form onSubmit={submitManualReminder} className="space-y-4">
            <div className="rounded-xl border border-ink-100 bg-[#F1F5F9] p-3.5 text-[13px]">
              <p className="font-semibold text-[#101827]">{sendModal.item.student.name}</p>
              <p className="text-[#1E293B]/75">
                {sendModal.item.courseOrPackageName} · Outstanding:{' '}
                <span className="font-semibold text-[#4361EE]">{formatMoney(sendModal.item.outstandingAmount)}</span>
              </p>
            </div>
            <div>
              <label className="field-label">Custom Title (optional)</label>
              <input
                type="text"
                className="field-input"
                value={sendModal.title}
                onChange={(e) => setSendModal((s) => ({ ...s, title: e.target.value }))}
                placeholder="Leave blank to use configured template title"
              />
            </div>
            <div>
              <label className="field-label">Custom Message (optional)</label>
              <textarea
                className="field-input min-h-[90px]"
                value={sendModal.message}
                onChange={(e) => setSendModal((s) => ({ ...s, message: e.target.value }))}
                placeholder="Leave blank to generate message dynamically with actual amount, course and due date"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setSendModal({ open: false, item: null, title: '', message: '' })}
              >
                Cancel
              </Button>
              <Button type="submit" loading={busyKey === `send:${sendModal.item.targetKey}`}>
                <Send className="h-4 w-4" aria-hidden="true" />
                Send Reminder
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Due Date Modal */}
      <Modal
        open={dueModal.open}
        onClose={() => setDueModal({ open: false, item: null, dueDate: '' })}
        title="Update Payment Due Date"
      >
        {dueModal.item && (
          <form onSubmit={submitDueDate} className="space-y-4">
            <p className="text-sm text-[#1E293B]">
              Set the scheduled due date for <strong>{dueModal.item.student.name}</strong> ({dueModal.item.courseOrPackageName}).
            </p>
            <div>
              <label className="field-label">Due Date</label>
              <input
                type="date"
                className="field-input"
                value={dueModal.dueDate}
                onChange={(e) => setDueModal((s) => ({ ...s, dueDate: e.target.value }))}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setDueModal({ open: false, item: null, dueDate: '' })}>
                Cancel
              </Button>
              <Button type="submit" loading={busyKey === `due:${dueModal.item.targetKey}`}>
                Save Due Date
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Record Verified Installment / Partial Payment Modal */}
      <Modal
        open={payModal.open}
        onClose={() => setPayModal({ open: false, item: null, amount: '', reference: '' })}
        title="Record Verified Installment Payment"
      >
        {payModal.item && (
          <form onSubmit={submitRecordPayment} className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-900">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Records a verified partial or full installment payment and stops future reminders automatically once settled.
                </span>
              </div>
            </div>
            <div>
              <label className="field-label">Verified Amount Received (₹)</label>
              <input
                type="number"
                min="1"
                max={payModal.item.outstandingAmount}
                required
                className="field-input"
                value={payModal.amount}
                onChange={(e) => setPayModal((s) => ({ ...s, amount: e.target.value }))}
              />
            </div>
            <div>
              <label className="field-label">Payment Reference / Razorpay ID</label>
              <input
                type="text"
                className="field-input"
                value={payModal.reference}
                onChange={(e) => setPayModal((s) => ({ ...s, reference: e.target.value }))}
                placeholder="e.g. pay_... or UTR reference"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPayModal({ open: false, item: null, amount: '', reference: '' })}
              >
                Cancel
              </Button>
              <Button type="submit" loading={busyKey === `pay:${payModal.item.targetKey}`}>
                Confirm Payment
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Create Installment Schedule Modal */}
      <Modal
        open={planModal.open}
        onClose={() => setPlanModal({ open: false, item: null, rows: [] })}
        title="Schedule Installments"
      >
        {planModal.item && (
          <form onSubmit={submitInstallmentPlan} className="space-y-4">
            <p className="text-sm text-[#1E293B]">
              Split <strong>{planModal.item.courseOrPackageName}</strong> for {planModal.item.student.name} into independently tracked due installments.
            </p>
            <div className="space-y-3">
              {planModal.rows.map((row, idx) => (
                <div key={idx} className="grid gap-2 rounded-xl border border-ink-100 bg-[#F1F5F9]/60 p-3 sm:grid-cols-3">
                  <input
                    type="text"
                    required
                    placeholder="Label"
                    className="field-input"
                    value={row.label}
                    onChange={(e) =>
                      setPlanModal((p) => ({
                        ...p,
                        rows: p.rows.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)),
                      }))
                    }
                  />
                  <input
                    type="number"
                    required
                    min="1"
                    placeholder="Amount (₹)"
                    className="field-input"
                    value={row.amount}
                    onChange={(e) =>
                      setPlanModal((p) => ({
                        ...p,
                        rows: p.rows.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)),
                      }))
                    }
                  />
                  <input
                    type="date"
                    required
                    className="field-input"
                    value={row.dueDate}
                    onChange={(e) =>
                      setPlanModal((p) => ({
                        ...p,
                        rows: p.rows.map((r, i) => (i === idx ? { ...r, dueDate: e.target.value } : r)),
                      }))
                    }
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <Button
                type="button"
                size="sm"
                variant="soft"
                onClick={() =>
                  setPlanModal((p) => ({
                    ...p,
                    rows: [
                      ...p.rows,
                      { label: `Installment ${p.rows.length + 1}`, amount: '', dueDate: '' },
                    ],
                  }))
                }
              >
                + Add installment
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setPlanModal({ open: false, item: null, rows: [] })}>
                  Cancel
                </Button>
                <Button type="submit" loading={busyKey === `plan:${planModal.item.targetKey}`}>
                  Save Schedule
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
