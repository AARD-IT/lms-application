import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  createExternalPayment,
  getPackagePaymentManagement,
  pauseLearnerPaymentReminders,
  resumeLearnerPaymentReminders,
  toErrorMessage,
  upgradeLearnerPackage,
  verifyExternalPayment,
} from '../../api/client';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  AdminTabs,
  EmptyRow,
  LoadingRow,
  Panel,
  Pill,
  formatDate,
  formatMoney,
  useFlash,
} from './ui.jsx';

const PACKAGE_FILTERS = [
  { value: 'all', label: 'All Packages' },
  { value: 'basic_lms', label: 'Basic LMS' },
  { value: 'partial_lms', label: 'Partial LMS' },
  { value: 'full_lms', label: 'Full LMS' },
  { value: 'upgrade_eligible', label: 'Upgrade Eligible' },
];

const PAYMENT_STATUS_META = {
  completed: { label: 'Paid', tone: 'green' },
  partial: { label: 'Partial', tone: 'blue' },
  pending: { label: 'Pending', tone: 'amber' },
  pending_verification: { label: 'Awaiting Verification', tone: 'amber' },
  overdue: { label: 'Overdue', tone: 'red' },
  failed: { label: 'Failed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'gray' },
  unscheduled: { label: 'Not configured', tone: 'gray' },
};

const SOURCE_TONE = {
  lms_razorpay: 'blue',
  external_razorpay: 'green',
  manual_admin: 'amber',
  free_or_coupon: 'gray',
  other: 'gray',
};

export default function AdminPackagePaymentsPanel({ onRevenueSync }) {
  const { isSuperAdmin } = useAuth();
  const flash = useFlash();
  const showError = flash.error;

  const [packageFilter, setPackageFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');

  // External payment modal
  const [extModal, setExtModal] = useState({
    open: false,
    learner: null,
    couponTier: 'basic_lms',
    amountReceived: '',
    razorpayPaymentId: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    dueDate: '',
    outstandingAmount: '',
    status: 'verified',
    notes: '',
  });

  // Upgrade modal
  const [upgradeModal, setUpgradeModal] = useState({
    open: false,
    learner: null,
    paymentSource: 'external_razorpay',
    verifiedAmount: '',
    paymentReference: '',
    externalPaymentId: '',
    allowAdminManualGrant: false,
    note: '',
  });

  const load = useCallback(() => {
    setLoading(true);
    return getPackagePaymentManagement({
      packageFilter,
      paymentFilter,
      sourceFilter,
      search: search.trim() || undefined,
    })
      .then((res) => {
        setData(res);
        if (onRevenueSync && res.revenue) onRevenueSync(res.revenue);
      })
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [packageFilter, paymentFilter, sourceFilter, search, showError, onRevenueSync]);

  useEffect(() => {
    const id = setTimeout(() => load(), 180);
    return () => clearTimeout(id);
  }, [load]);

  const handleTogglePause = async (row) => {
    setBusyId(row.studentId);
    try {
      if (row.reminderPaused) {
        await resumeLearnerPaymentReminders(row.studentId);
        flash.success(`Resumed payment reminders for ${row.name}.`);
      } else {
        await pauseLearnerPaymentReminders(row.studentId, 'Paused by admin');
        flash.success(`Paused payment reminders for ${row.name}.`);
      }
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const handleVerifyPendingExt = async (ext) => {
    setBusyId(`ext:${ext._id}`);
    try {
      await verifyExternalPayment(ext._id, { status: 'verified' });
      flash.success(`Verified external payment ${ext.razorpayPaymentId}.`);
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const submitExternalPayment = async (e) => {
    e.preventDefault();
    const { learner } = extModal;
    if (!learner) return;
    setBusyId(`ext_create:${learner.studentId}`);
    try {
      await createExternalPayment({
        studentId: learner.studentId,
        couponTier: extModal.couponTier,
        amountReceived: extModal.amountReceived === '' ? null : Number(extModal.amountReceived),
        razorpayPaymentId: extModal.razorpayPaymentId.trim(),
        paymentDate: extModal.paymentDate,
        dueDate: extModal.dueDate || null,
        outstandingAmount: extModal.outstandingAmount === '' ? 0 : Number(extModal.outstandingAmount),
        status: extModal.status,
        notes: extModal.notes.trim(),
      });
      flash.success(`Recorded External Company Razorpay payment for ${learner.name}.`);
      setExtModal((s) => ({ ...s, open: false, learner: null }));
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const submitUpgrade = async (e) => {
    e.preventDefault();
    const { learner } = upgradeModal;
    if (!learner) return;
    setBusyId(`upgrade:${learner.studentId}`);
    try {
      await upgradeLearnerPackage({
        studentId: learner.studentId,
        paymentSource: upgradeModal.paymentSource,
        verifiedAmount: upgradeModal.verifiedAmount === '' ? null : Number(upgradeModal.verifiedAmount),
        paymentReference: upgradeModal.paymentReference.trim(),
        externalPaymentId: upgradeModal.externalPaymentId || undefined,
        allowAdminManualGrant: upgradeModal.allowAdminManualGrant,
        note: upgradeModal.note.trim(),
      });
      flash.success(`Upgraded ${learner.name} to Full LMS cleanly while preserving historical records.`);
      setUpgradeModal((s) => ({ ...s, open: false, learner: null }));
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const pkgCounts = data?.packageCounts || {};
  const learners = data?.learners || [];

  return (
    <div className="space-y-4">
      {flash.node}

      <Panel
        icon={ShieldCheck}
        title="Package Entitlements, Payment Sources & Upgrade Eligibility"
        description="Tracks Basic LMS, Partial LMS, and Full LMS learners with independent verified payment totals, balances, and source separation."
        bodyClassName=""
      >
        <div className="space-y-3 border-b border-ink-100 bg-[#F1F5F9]/70 px-5 py-4 sm:px-6">
          <AdminTabs
            value={packageFilter}
            onChange={setPackageFilter}
            tabs={PACKAGE_FILTERS.map((t) => ({
              ...t,
              count:
                t.value === 'upgrade_eligible'
                  ? (pkgCounts.basic_lms || 0) + (pkgCounts.partial_lms || 0)
                  : pkgCounts[t.value],
            }))}
          />

          <div className="grid gap-3 md:grid-cols-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search learner name or email…"
                className="w-full rounded-lg border border-ink-200 bg-white py-2 pl-9 pr-3 text-sm text-[#101827] placeholder:text-ink-400 focus:border-[#4361EE] focus:outline-none"
              />
            </div>

            <select
              className="admin-field"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              aria-label="Filter by payment status"
            >
              <option value="all">All payment statuses</option>
              <option value="pending">Pending payments</option>
              <option value="overdue">Overdue payments</option>
              <option value="completed">Completed payments</option>
            </select>

            <select
              className="admin-field"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              aria-label="Filter by payment source"
            >
              <option value="all">All payment sources</option>
              <option value="external_razorpay">External Company Razorpay</option>
              <option value="lms_razorpay">LMS Razorpay</option>
              <option value="manual_admin">Manual Admin Verified</option>
              <option value="free_or_coupon">Free / Coupon</option>
            </select>
          </div>
        </div>

        {loading && !data ? (
          <LoadingRow label="Loading package payment ledger…" />
        ) : learners.length === 0 ? (
          <EmptyRow
            icon={ShieldCheck}
            title="No learners match these filters"
            description="Adjust package, payment status, or payment source filters."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-ink-100 bg-[#101827] text-[11px] font-semibold uppercase tracking-wider text-white">
                  <th className="px-4 py-3 sm:pl-6">Learner</th>
                  <th className="px-4 py-3">Current Package</th>
                  <th className="px-4 py-3">Obligation / Paid / Due</th>
                  <th className="px-4 py-3">Payment Source</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Upgrade &amp; Reminders</th>
                  <th className="px-4 py-3 text-right sm:pr-6">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {learners.map((row) => {
                  const stMeta = PAYMENT_STATUS_META[row.paymentStatus] || { label: row.paymentStatus, tone: 'gray' };
                  const srcTone = SOURCE_TONE[row.paymentSource] || 'gray';
                  const pendingExt = (row.externalPayments || []).find((e) => e.status === 'pending_verification');

                  return (
                    <tr key={row.studentId} className="align-top transition hover:bg-[#F1F5F9]/50">
                      <td className="px-4 py-3.5 sm:pl-6">
                        <Link
                          to={`/admin/learners/${row.studentId}`}
                          className="font-semibold text-[#101827] hover:text-[#4361EE]"
                        >
                          {row.name}
                        </Link>
                        <p className="text-[12px] text-[#1E293B]/75">{row.email}</p>
                        <p className="mt-0.5 text-[11px] text-ink-400">
                          {row.unlockedCoursesCount} courses · Access: {row.activeSources.join(', ') || 'None'}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <Pill
                          tone={
                            row.currentPackageTier === 'full_lms'
                              ? 'green'
                              : row.currentPackageTier === 'partial_lms'
                              ? 'blue'
                              : row.currentPackageTier === 'basic_lms'
                              ? 'amber'
                              : 'gray'
                          }
                        >
                          {row.currentPackageLabel}
                        </Pill>
                        {row.configuredPackagePrice !== null && (
                          <p className="mt-1 text-[11.5px] text-ink-500">
                            Pkg Price: {formatMoney(row.configuredPackagePrice)}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3.5 tabular-nums">
                        <p className="text-[12px] text-ink-500">
                          Oblig: {row.obligationAmount !== null ? formatMoney(row.obligationAmount) : 'Not configured'}
                        </p>
                        <p className="font-semibold text-emerald-700">Paid: {formatMoney(row.verifiedPaidAmount)}</p>
                        <p className={`text-[12px] font-semibold ${row.outstandingAmount > 0 ? 'text-[#4361EE]' : 'text-ink-400'}`}>
                          Bal: {formatMoney(row.outstandingAmount)}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <Pill tone={srcTone}>{row.paymentSourceLabel}</Pill>
                        {row.externalPaymentsCount > 0 && (
                          <p className="mt-1 text-[11px] text-ink-500">
                            {row.externalPaymentsCount} ext record(s)
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <Pill tone={stMeta.tone}>{stMeta.label}</Pill>
                      </td>

                      <td className="px-4 py-3.5">
                        <span className="font-medium text-[#1E293B]">
                          {row.dueDate ? formatDate(row.dueDate) : 'Not configured'}
                        </span>
                        {row.installmentsCount > 0 && (
                          <p className="mt-0.5 text-[11px] text-[#7C3AED] font-medium">
                            {row.installmentsCount} installment(s)
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3.5 space-y-1">
                        <div>
                          {row.upgradeEligible ? (
                            <Pill tone="blue">Upgrade Eligible</Pill>
                          ) : row.currentPackageTier === 'full_lms' ? (
                            <Pill tone="green">Full LMS Active</Pill>
                          ) : (
                            <Pill tone="gray">N/A</Pill>
                          )}
                        </div>
                        <p className="text-[11px] text-ink-500">
                          Reminder: <span className="capitalize font-medium">{row.reminderStatus.replace(/_/g, ' ')}</span>
                        </p>
                      </td>

                      <td className="px-4 py-3.5 text-right sm:pr-6">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {isSuperAdmin && pendingExt && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busyId === `ext:${pendingExt._id}`}
                              onClick={() => handleVerifyPendingExt(pendingExt)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              Verify Ext
                            </Button>
                          )}

                          {isSuperAdmin && (
                            <Button
                              size="sm"
                              variant="soft"
                              onClick={() =>
                                setExtModal({
                                  open: true,
                                  learner: row,
                                  couponTier: row.currentPackageTier === 'partial_lms' ? 'partial_lms' : row.currentPackageTier === 'full_lms' ? 'full_lms' : 'basic_lms',
                                  amountReceived: '',
                                  razorpayPaymentId: '',
                                  paymentDate: new Date().toISOString().slice(0, 10),
                                  dueDate: '',
                                  outstandingAmount: '',
                                  status: 'verified',
                                  notes: '',
                                })
                              }
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Ext Payment
                            </Button>
                          )}

                          {isSuperAdmin && row.upgradeEligible && (
                            <Button
                              size="sm"
                              className="bg-[#7C3AED] hover:bg-[#6D28D9]"
                              onClick={() =>
                                setUpgradeModal({
                                  open: true,
                                  learner: row,
                                  paymentSource: 'external_razorpay',
                                  verifiedAmount: row.upgradeEstimatedDifference ? String(row.upgradeEstimatedDifference) : '',
                                  paymentReference: '',
                                  externalPaymentId:
                                    (row.externalPayments || []).find((e) => e.status === 'verified')?._id || '',
                                  allowAdminManualGrant: false,
                                  note: '',
                                })
                              }
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              Upgrade Full
                            </Button>
                          )}

                          {isSuperAdmin && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyId === row.studentId}
                              onClick={() => handleTogglePause(row)}
                              title={row.reminderPaused ? 'Resume payment reminders' : 'Pause payment reminders'}
                            >
                              {row.reminderPaused ? (
                                <PlayCircle className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <PauseCircle className="h-4 w-4 text-amber-600" />
                              )}
                            </Button>
                          )}

                          <Link
                            to={`/admin/learners/${row.studentId}?tab=activation`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-[#4361EE]"
                            title="Open learner profile"
                          >
                            <KeyRound className="h-4 w-4" />
                          </Link>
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

      {/* Record External Company Razorpay Payment Modal */}
      <Modal
        open={extModal.open}
        onClose={() => setExtModal((s) => ({ ...s, open: false, learner: null }))}
        title="Record External Company Razorpay Payment"
      >
        {extModal.learner && (
          <form onSubmit={submitExternalPayment} className="space-y-4">
            <div className="rounded-xl border border-ink-100 bg-[#F1F5F9] p-3 text-xs text-[#1E293B]">
              <strong>{extModal.learner.name}</strong> ({extModal.learner.email}) — recorded strictly as{' '}
              <span className="font-semibold text-emerald-700">External Company Razorpay</span> (never LMS Razorpay).
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Package Tier</label>
                <select
                  className="field-input"
                  value={extModal.couponTier}
                  onChange={(e) => setExtModal((s) => ({ ...s, couponTier: e.target.value }))}
                >
                  <option value="basic_lms">Basic LMS</option>
                  <option value="partial_lms">Partial LMS</option>
                  <option value="full_lms">Full LMS</option>
                </select>
              </div>
              <div>
                <label className="field-label">Verification Status</label>
                <select
                  className="field-input"
                  value={extModal.status}
                  onChange={(e) => setExtModal((s) => ({ ...s, status: e.target.value }))}
                >
                  <option value="verified">Verified</option>
                  <option value="pending_verification">Awaiting Verification</option>
                </select>
              </div>
              <div>
                <label className="field-label">Razorpay / External Payment ID</label>
                <input
                  type="text"
                  required
                  className="field-input"
                  value={extModal.razorpayPaymentId}
                  onChange={(e) => setExtModal((s) => ({ ...s, razorpayPaymentId: e.target.value }))}
                  placeholder="pay_ext_..."
                />
              </div>
              <div>
                <label className="field-label">Verified Amount Received (₹)</label>
                <input
                  type="number"
                  min="0"
                  required
                  className="field-input"
                  value={extModal.amountReceived}
                  onChange={(e) => setExtModal((s) => ({ ...s, amountReceived: e.target.value }))}
                />
              </div>
              <div>
                <label className="field-label">Payment Date</label>
                <input
                  type="date"
                  required
                  className="field-input"
                  value={extModal.paymentDate}
                  onChange={(e) => setExtModal((s) => ({ ...s, paymentDate: e.target.value }))}
                />
              </div>
              <div>
                <label className="field-label">Remaining Balance (₹, optional)</label>
                <input
                  type="number"
                  min="0"
                  className="field-input"
                  value={extModal.outstandingAmount}
                  onChange={(e) => setExtModal((s) => ({ ...s, outstandingAmount: e.target.value }))}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="field-label">Next Payment Due Date (optional)</label>
                <input
                  type="date"
                  className="field-input"
                  value={extModal.dueDate}
                  onChange={(e) => setExtModal((s) => ({ ...s, dueDate: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <label className="field-label">Verification Notes</label>
              <input
                type="text"
                className="field-input"
                value={extModal.notes}
                onChange={(e) => setExtModal((s) => ({ ...s, notes: e.target.value }))}
                placeholder="Verified in company Razorpay dashboard"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setExtModal((s) => ({ ...s, open: false, learner: null }))}>
                Cancel
              </Button>
              <Button type="submit" loading={busyId === `ext_create:${extModal.learner.studentId}`}>
                Save External Payment
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Upgrade to Full LMS Modal */}
      <Modal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((s) => ({ ...s, open: false, learner: null }))}
        title="Upgrade Learner to Full LMS"
      >
        {upgradeModal.learner && (
          <form onSubmit={submitUpgrade} className="space-y-4">
            <div className="rounded-xl border border-ink-100 bg-[#F1F5F9] p-3 text-xs text-[#1E293B]">
              Upgrading <strong>{upgradeModal.learner.name}</strong> from{' '}
              <strong>{upgradeModal.learner.currentPackageLabel}</strong> to <strong>Full LMS</strong>. All earlier payments, PINs and coupon redemptions are preserved intact.
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Upgrade Payment Channel</label>
                <select
                  className="field-input"
                  value={upgradeModal.paymentSource}
                  onChange={(e) => setUpgradeModal((s) => ({ ...s, paymentSource: e.target.value }))}
                >
                  <option value="external_razorpay">External Company Razorpay</option>
                  <option value="manual_admin">Manual Admin Verified</option>
                </select>
              </div>
              <div>
                <label className="field-label">Verified Upgrade Amount (₹)</label>
                <input
                  type="number"
                  min="0"
                  className="field-input"
                  value={upgradeModal.verifiedAmount}
                  onChange={(e) => setUpgradeModal((s) => ({ ...s, verifiedAmount: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <label className="field-label">Payment Reference</label>
              <input
                type="text"
                className="field-input"
                value={upgradeModal.paymentReference}
                onChange={(e) => setUpgradeModal((s) => ({ ...s, paymentReference: e.target.value }))}
                placeholder="Verified Razorpay payment ID or bank ref"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-[#1E293B]">
              <input
                type="checkbox"
                checked={upgradeModal.allowAdminManualGrant}
                onChange={(e) => setUpgradeModal((s) => ({ ...s, allowAdminManualGrant: e.target.checked }))}
                className="h-4 w-4 rounded border-ink-300 text-[#7C3AED]"
              />
              Explicit Super Admin upgrade authorization (required if linking without an external payment verification ID)
            </label>

            <div>
              <label className="field-label">Audit Note</label>
              <input
                type="text"
                className="field-input"
                value={upgradeModal.note}
                onChange={(e) => setUpgradeModal((s) => ({ ...s, note: e.target.value }))}
                placeholder="Reason / approval note"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setUpgradeModal((s) => ({ ...s, open: false, learner: null }))}>
                Cancel
              </Button>
              <Button type="submit" loading={busyId === `upgrade:${upgradeModal.learner.studentId}`} className="bg-[#7C3AED] hover:bg-[#6D28D9]">
                Activate Full LMS Upgrade
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
