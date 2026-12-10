import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  assignCouponToExternalPayment,
  createExternalPayment,
  getExternalPayments,
  getStudents,
  toErrorMessage,
  verifyExternalPayment,
} from '../../api/client';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';
import {
  EmptyRow,
  FilterBar,
  FilterField,
  LoadingRow,
  Panel,
  Pill,
  StatTile,
  formatDate,
  formatMoney,
} from './ui.jsx';

const PAYMENT_STATUS_META = {
  pending_verification: { label: 'Pending Verification', tone: 'amber' },
  verified: { label: 'Verified', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
};

const ACTIVATION_STATUS_META = {
  unassigned: { label: 'Unassigned', tone: 'neutral' },
  assigned: { label: 'Coupon Assigned', tone: 'blue' },
  redeemed: { label: 'Redeemed', tone: 'green' },
};

const PACKAGE_OPTIONS = [
  { key: 'basic_lms', label: 'Basic LMS (Category B · Ref ₹15,000)', defaultAmount: '15000' },
  { key: 'partial_lms', label: 'Partial LMS (Category A · Ref ₹25,000)', defaultAmount: '25000' },
  { key: 'full_lms', label: 'Full LMS (Admin Approved · Custom ₹)', defaultAmount: '' },
];

export default function ExternalPaymentsPanel({
  coupons = [],
  isSuperAdmin = false,
  flash,
  onCouponChanged,
}) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const [filters, setFilters] = useState({ search: '', status: '', packageTier: '' });

  // Record payment modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createForm, setCreateForm] = useState({
    studentId: '',
    studentEmail: '',
    couponTier: 'basic_lms',
    amountReceived: '15000',
    razorpayPaymentId: '',
    paymentDate: new Date().toISOString().slice(0, 16),
    status: 'pending_verification',
    notes: '',
  });

  // Assign coupon modal
  const [assignModal, setAssignModal] = useState({ open: false, payment: null });
  const [assignMode, setAssignMode] = useState('generate');
  const [selectedCouponId, setSelectedCouponId] = useState('');
  const [fullLmsAmountInput, setFullLmsAmountInput] = useState('');
  const [approveFullLms, setApproveFullLms] = useState(false);
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignError, setAssignError] = useState('');

  const showError = flash?.error;

  const loadPayments = useCallback(() => {
    setLoading(true);
    return getExternalPayments({
      ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.packageTier ? { packageTier: filters.packageTier } : {}),
    })
      .then((data) => {
        setRows(Array.isArray(data?.payments) ? data.payments : []);
        setSummary(data?.summary || null);
      })
      .catch((err) => showError?.(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [filters, showError]);

  useEffect(() => {
    const t = setTimeout(loadPayments, 180);
    return () => clearTimeout(t);
  }, [loadPayments]);

  useEffect(() => {
    getStudents()
      .then((res) => setStudents(Array.isArray(res) ? res : []))
      .catch(() => {});
  }, []);

  const handleOpenCreate = () => {
    setCreateError('');
    setCreateForm({
      studentId: '',
      studentEmail: '',
      couponTier: 'basic_lms',
      amountReceived: '15000',
      razorpayPaymentId: '',
      paymentDate: new Date().toISOString().slice(0, 16),
      status: 'pending_verification',
      notes: '',
    });
    setCreateOpen(true);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setCreateError('');
    if (!createForm.studentId && !createForm.studentEmail.trim()) {
      setCreateError('Select a candidate or enter their registered LMS email.');
      return;
    }
    if (!createForm.razorpayPaymentId.trim()) {
      setCreateError('Razorpay Payment ID / transaction reference is required.');
      return;
    }

    setCreateSaving(true);
    try {
      await createExternalPayment({
        studentId: createForm.studentId || undefined,
        studentEmail: createForm.studentEmail.trim() || undefined,
        couponTier: createForm.couponTier,
        amountReceived: createForm.amountReceived !== '' ? Number(createForm.amountReceived) : null,
        razorpayPaymentId: createForm.razorpayPaymentId.trim(),
        paymentDate: createForm.paymentDate ? new Date(createForm.paymentDate).toISOString() : undefined,
        status: createForm.status,
        notes: createForm.notes.trim(),
      });
      flash?.success('External Razorpay payment record saved.');
      setCreateOpen(false);
      await loadPayments();
      onCouponChanged?.();
    } catch (err) {
      setCreateError(toErrorMessage(err));
    } finally {
      setCreateSaving(false);
    }
  };

  const handleVerifyStatus = async (payment, nextStatus) => {
    let rejectedReason = '';
    if (nextStatus === 'rejected') {
      const input = window.prompt(`Reason for rejecting payment ${payment.razorpayPaymentId} (optional):`, '');
      if (input === null) return;
      rejectedReason = input.trim();
    }
    setBusyId(payment._id);
    try {
      await verifyExternalPayment(payment._id, {
        status: nextStatus,
        ...(nextStatus === 'rejected' ? { rejectedReason } : {}),
      });
      flash?.success(
        `Payment ${payment.razorpayPaymentId} marked as ${nextStatus === 'verified' ? 'Verified' : 'Rejected'}.`
      );
      await loadPayments();
      onCouponChanged?.();
    } catch (err) {
      flash?.error(toErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const openAssignModal = (payment) => {
    setAssignError('');
    setAssignMode('generate');
    setSelectedCouponId('');
    setFullLmsAmountInput(payment.amountReceived != null ? String(payment.amountReceived) : '');
    setApproveFullLms(Boolean(payment.studentId?.fullLmsCouponApproved));
    setAssignModal({ open: true, payment });
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    const p = assignModal.payment;
    if (!p) return;
    setAssignError('');

    if (assignMode === 'assign_existing' && !selectedCouponId) {
      setAssignError('Please select an existing active package coupon to assign.');
      return;
    }

    setAssignSaving(true);
    try {
      const res = await assignCouponToExternalPayment(p._id, {
        mode: assignMode,
        ...(assignMode === 'assign_existing' ? { couponId: selectedCouponId } : {}),
        ...(p.couponTier === 'full_lms' && fullLmsAmountInput !== ''
          ? { externalPaymentAmount: Number(fullLmsAmountInput) }
          : {}),
        approveFullLms: p.couponTier === 'full_lms' ? Boolean(approveFullLms) : false,
      });
      flash?.success(`Coupon ${res?.coupon?.code || ''} assigned to ${p.studentEmail}.`);
      setAssignModal({ open: false, payment: null });
      await loadPayments();
      onCouponChanged?.();
    } catch (err) {
      setAssignError(toErrorMessage(err));
    } finally {
      setAssignSaving(false);
    }
  };

  const eligibleExistingCoupons = coupons.filter((c) => {
    const p = assignModal.payment;
    if (!p) return false;
    if (!c.active || c.computedStatus === 'draft') return false;
    if (c.couponTier && c.couponTier !== p.couponTier) return false;
    return c.maxUses == null || Number(c.usedCount || 0) < Number(c.maxUses);
  });

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatTile label="Recorded Payments" value={summary?.total || 0} />
        <StatTile
          label="Pending Verification"
          value={summary?.pendingVerification || 0}
          tone={(summary?.pendingVerification || 0) > 0 ? 'amber' : undefined}
        />
        <StatTile label="Verified Payments" value={summary?.verified || 0} tone="green" />
        <StatTile label="Coupon Assigned" value={summary?.assigned || 0} />
        <StatTile label="Coupon Redeemed" value={summary?.redeemed || 0} tone="green" />
      </section>

      <Panel
        title="External Company Razorpay Payment Verification"
        description="Verify direct company-Razorpay payments first, then generate or assign a candidate-bound LMS access coupon."
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={loadPayments} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            {isSuperAdmin && (
              <Button size="sm" onClick={handleOpenCreate}>
                <Plus className="h-4 w-4" />
                Record External Payment
              </Button>
            )}
          </div>
        }
        bodyClassName=""
      >
        <FilterBar>
          <FilterField label="Search" className="lg:flex-1">
            <input
              type="search"
              className="admin-field w-full"
              placeholder="Name, email, Razorpay ID or coupon code…"
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
            />
          </FilterField>
          <FilterField label="Payment Status">
            <select
              className="admin-field"
              value={filters.status}
              onChange={(e) => setFilters((prev) => ({ ...prev, status: e.target.value }))}
            >
              <option value="">All Statuses</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
            </select>
          </FilterField>
          <FilterField label="Package">
            <select
              className="admin-field"
              value={filters.packageTier}
              onChange={(e) => setFilters((prev) => ({ ...prev, packageTier: e.target.value }))}
            >
              <option value="">All Packages</option>
              <option value="basic_lms">Basic LMS</option>
              <option value="partial_lms">Partial LMS</option>
              <option value="full_lms">Full LMS</option>
            </select>
          </FilterField>
        </FilterBar>

        {loading && rows.length === 0 ? (
          <LoadingRow label="Loading external payment verification records…" />
        ) : rows.length === 0 ? (
          <EmptyRow
            icon={CreditCard}
            title="No external payment records yet"
            description="Record company Razorpay payments received from candidates to verify and issue their LMS access coupons."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="admin-table min-w-[66rem]">
              <thead>
                <tr>
                  <th>Candidate &amp; LMS User ID</th>
                  <th>Package &amp; External Amount</th>
                  <th>Razorpay Ref &amp; Date</th>
                  <th>Payment Status</th>
                  <th>Assigned Coupon</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const stMeta = PAYMENT_STATUS_META[p.status] || PAYMENT_STATUS_META.pending_verification;
                  const actMeta =
                    ACTIVATION_STATUS_META[p.couponActivationStatus] || ACTIVATION_STATUS_META.unassigned;
                  const busy = busyId === p._id;
                  return (
                    <tr key={p._id}>
                      <td>
                        <div className="font-semibold text-ink-900">{p.studentName}</div>
                        <div className="text-xs text-ink-600">{p.studentEmail}</div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-ink-400">
                          ID: {String(p.studentId?._id || p.studentId || '')}
                        </div>
                      </td>
                      <td>
                        <div className="font-semibold text-ink-900">{p.packageName || p.couponTier}</div>
                        <div className="text-xs font-medium text-ink-600 tabular-nums">
                          {p.amountReceived != null
                            ? `Received ${formatMoney(p.amountReceived)}`
                            : 'Amount to be configured'}
                        </div>
                      </td>
                      <td>
                        <div className="font-mono text-xs font-semibold text-primary-700">
                          {p.razorpayPaymentId}
                        </div>
                        <div className="text-[11px] text-ink-500">{formatDate(p.paymentDate, true)}</div>
                      </td>
                      <td>
                        <Pill tone={stMeta.tone}>{stMeta.label}</Pill>
                        {p.rejectedReason && (
                          <p className="mt-1 max-w-[12rem] truncate text-[10.5px] text-red-600" title={p.rejectedReason}>
                            {p.rejectedReason}
                          </p>
                        )}
                      </td>
                      <td>
                        {p.assignedCouponCode ? (
                          <div className="space-y-1">
                            <span className="inline-block font-mono text-xs font-bold text-[#4361EE]">
                              {p.assignedCouponCode}
                            </span>
                            <div>
                              <Pill tone={actMeta.tone}>{actMeta.label}</Pill>
                            </div>
                          </div>
                        ) : (
                          <Pill tone="neutral">Unassigned</Pill>
                        )}
                      </td>
                      <td>
                        <div className="flex justify-end gap-1.5">
                          {isSuperAdmin && p.status === 'pending_verification' && (
                            <>
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={busy}
                                onClick={() => handleVerifyStatus(p, 'verified')}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Verify
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => handleVerifyStatus(p, 'rejected')}
                              >
                                <XCircle className="h-3.5 w-3.5 text-red-600" />
                                Reject
                              </Button>
                            </>
                          )}
                          {isSuperAdmin &&
                            p.status === 'verified' &&
                            p.couponActivationStatus !== 'redeemed' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => openAssignModal(p)}
                              >
                                <KeyRound className="h-3.5 w-3.5 text-[#4361EE]" />
                                {p.assignedCouponCode ? 'Reassign' : 'Assign Coupon'}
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

      {/* Record External Payment Modal */}
      <Modal
        open={createOpen}
        onClose={() => {
          if (!createSaving) setCreateOpen(false);
        }}
        title="Record External Company Razorpay Payment"
        description="Log a payment received directly through the company Razorpay account for admin verification."
        panelClassName="max-w-lg p-6"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {createError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {createError}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label">Select Candidate (Optional)</label>
              <select
                className="admin-field w-full"
                value={createForm.studentId}
                onChange={(e) => {
                  const chosen = students.find((s) => String(s._id || s.id) === e.target.value);
                  setCreateForm((prev) => ({
                    ...prev,
                    studentId: e.target.value,
                    studentEmail: chosen?.email || prev.studentEmail,
                  }));
                }}
              >
                <option value="">— Match by email below —</option>
                {students.map((s) => (
                  <option key={s._id || s.id} value={s._id || s.id}>
                    {s.name} ({s.email})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Candidate LMS Email *</label>
              <input
                type="email"
                required
                value={createForm.studentEmail}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, studentEmail: e.target.value }))}
                placeholder="student@example.com"
                className="admin-field w-full"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label">Package Selected *</label>
              <select
                className="admin-field w-full"
                value={createForm.couponTier}
                onChange={(e) => {
                  const tier = e.target.value;
                  const meta = PACKAGE_OPTIONS.find((o) => o.key === tier);
                  setCreateForm((prev) => ({
                    ...prev,
                    couponTier: tier,
                    amountReceived: meta ? meta.defaultAmount : prev.amountReceived,
                  }));
                }}
              >
                {PACKAGE_OPTIONS.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">External Amount Received (₹)</label>
              <input
                type="number"
                min={0}
                value={createForm.amountReceived}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, amountReceived: e.target.value }))}
                placeholder={createForm.couponTier === 'full_lms' ? 'Enter when confirmed' : 'e.g. 15000'}
                className="admin-field w-full"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label">Razorpay Payment ID / Ref *</label>
              <input
                type="text"
                required
                value={createForm.razorpayPaymentId}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, razorpayPaymentId: e.target.value }))}
                placeholder="e.g. pay_Qz1X9a2B3c"
                className="admin-field w-full font-mono"
              />
            </div>
            <div>
              <label className="field-label">Payment Date &amp; Time *</label>
              <input
                type="datetime-local"
                required
                value={createForm.paymentDate}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, paymentDate: e.target.value }))}
                className="admin-field w-full"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label">Initial Verification Status</label>
              <select
                className="admin-field w-full"
                value={createForm.status}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, status: e.target.value }))}
              >
                <option value="pending_verification">Pending Verification</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <div>
              <label className="field-label">Admin Notes</label>
              <input
                type="text"
                value={createForm.notes}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="Optional reconciliation note"
                className="admin-field w-full"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-ink-100 pt-4">
            <Button type="button" variant="secondary" disabled={createSaving} onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createSaving} disabled={createSaving}>
              <CheckCircle2 className="h-4 w-4" />
              Save Payment Record
            </Button>
          </div>
        </form>
      </Modal>

      {/* Assign or Generate Coupon Modal */}
      <Modal
        open={assignModal.open}
        onClose={() => {
          if (!assignSaving) setAssignModal({ open: false, payment: null });
        }}
        title="Assign Coupon to Verified Candidate"
        description={
          assignModal.payment
            ? `${assignModal.payment.studentName} (${assignModal.payment.studentEmail}) · Ref ${assignModal.payment.razorpayPaymentId}`
            : ''
        }
        panelClassName="max-w-lg p-6"
      >
        {assignModal.payment && (
          <form onSubmit={handleAssignSubmit} className="space-y-4">
            {assignError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {assignError}
              </div>
            )}

            <div className="rounded-xl border border-ink-200 bg-ink-50/70 p-3 text-xs space-y-1">
              <p className="font-bold text-ink-900">
                Package: {assignModal.payment.packageName || assignModal.payment.couponTier}
              </p>
              <p className="text-ink-600">
                Verified External Amount:{' '}
                {assignModal.payment.amountReceived != null
                  ? formatMoney(assignModal.payment.amountReceived)
                  : 'Unconfigured'}
              </p>
            </div>

            <div className="space-y-2">
              <label className="field-label">Assignment Mode</label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAssignMode('generate')}
                  className={`rounded-xl border px-3 py-2 font-semibold transition ${
                    assignMode === 'generate'
                      ? 'border-[#4361EE] bg-[#4361EE]/10 text-[#4361EE]'
                      : 'border-ink-200 bg-white text-ink-700'
                  }`}
                >
                  Generate Unique Single-Use Coupon
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode('assign_existing')}
                  className={`rounded-xl border px-3 py-2 font-semibold transition ${
                    assignMode === 'assign_existing'
                      ? 'border-[#4361EE] bg-[#4361EE]/10 text-[#4361EE]'
                      : 'border-ink-200 bg-white text-ink-700'
                  }`}
                >
                  Assign Existing Package Coupon
                </button>
              </div>
            </div>

            {assignMode === 'assign_existing' ? (
              <div>
                <label className="field-label">Select Existing Active Package Coupon *</label>
                <select
                  className="admin-field w-full font-mono"
                  value={selectedCouponId}
                  onChange={(e) => setSelectedCouponId(e.target.value)}
                >
                  <option value="">Choose matching active coupon…</option>
                  {eligibleExistingCoupons.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.code} ({c.programName || c.couponTier})
                    </option>
                  ))}
                </select>
                {eligibleExistingCoupons.length === 0 && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    No active pre-configured coupons match this tier. Use Generate Unique Coupon instead.
                  </p>
                )}
              </div>
            ) : (
              assignModal.payment.couponTier === 'full_lms' && (
                <div>
                  <label className="field-label">Full LMS External Payment Amount (₹) *</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={fullLmsAmountInput}
                    onChange={(e) => setFullLmsAmountInput(e.target.value)}
                    placeholder="Enter external payment amount received"
                    className="admin-field w-full"
                  />
                </div>
              )
            )}

            {assignModal.payment.couponTier === 'full_lms' && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white p-3 text-xs font-semibold text-ink-800">
                <input
                  type="checkbox"
                  checked={approveFullLms}
                  onChange={(e) => setApproveFullLms(e.target.checked)}
                  className="h-4 w-4 rounded text-[#4361EE]"
                />
                <span>Approve candidate for Full LMS coupon eligibility</span>
              </label>
            )}

            <div className="flex justify-end gap-2 border-t border-ink-100 pt-4">
              <Button type="button" variant="secondary" disabled={assignSaving} onClick={() => setAssignModal({ open: false, payment: null })}>
                Cancel
              </Button>
              <Button type="submit" loading={assignSaving} disabled={assignSaving}>
                <ShieldCheck className="h-4 w-4" />
                {assignMode === 'generate' ? 'Generate & Assign Code' : 'Assign Coupon'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
