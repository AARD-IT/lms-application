import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  GraduationCap,
  Hourglass,
  Info,
  KeyRound,
  Laptop,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  authorizeActivationCategory,
  getAdminCategories,
  getAdminPackages,
  getStudentActivation,
  reauthorizeActivation,
  resetActivation,
  revokeActivation,
  toErrorMessage,
} from '../../api/client';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';
import Input from '../common/Input.jsx';
import { Alert, formatMoney, Panel, Pill } from './ui.jsx';
import { ACTIVATION_STATUS, PACKAGE_CATEGORIES, PACKAGE_CATEGORY_LIST } from '../../constants';

const STATUS_CONFIG = {
  [ACTIVATION_STATUS.PAYMENT_PENDING]: { label: 'Payment Pending', tone: 'amber', icon: Hourglass },
  [ACTIVATION_STATUS.PAYMENT_VERIFIED]: { label: 'Payment Verified (Awaiting Category)', tone: 'amber', icon: CheckCircle2 },
  [ACTIVATION_STATUS.COURSE_AUTHORIZED]: { label: 'Category Authorized (Awaiting Category Activation)', tone: 'blue', icon: KeyRound },
  [ACTIVATION_STATUS.PIN_GENERATED]: { label: 'Legacy Individual PIN Issued (Pending Activation)', tone: 'blue', icon: KeyRound },
  [ACTIVATION_STATUS.NOT_ACTIVATED]: { label: 'Not Activated', tone: 'amber', icon: Clock },
  [ACTIVATION_STATUS.ACTIVATED]: { label: 'Activated (Courses Unlocked & Primary Device Bound)', tone: 'green', icon: Laptop },
  [ACTIVATION_STATUS.EXPIRED]: { label: 'Activation Expired', tone: 'amber', icon: AlertTriangle },
  [ACTIVATION_STATUS.REVOKED]: { label: 'Revoked', tone: 'red', icon: XCircle },
};

function resolveAssignedCategory(data, categoriesList = PACKAGE_CATEGORY_LIST) {
  if (!data) return null;
  if (data.pinCategory) {
    const match = categoriesList.find((c) => c.category === data.pinCategory);
    if (match) return match;
  }
  const id = data.packageIdentifier || data.packageId?.identifier;
  return categoriesList.find((c) => c.packageIdentifier === id) || null;
}

export default function AdminLearnerActivation({ learner, onUpdated }) {
  const [data, setData] = useState(null);
  const [studentMeta, setStudentMeta] = useState(learner || null);
  const [packages, setPackages] = useState([]);
  const [categories, setCategories] = useState(PACKAGE_CATEGORY_LIST);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const [categoryModal, setCategoryModal] = useState({
    open: false,
    category: 'A',
    amount: '',
    reference: '',
    notes: '',
    overrideSheetsAssignment: false,
    modalError: '',
  });

  const [resetModal, setResetModal] = useState({
    open: false,
    reason: '',
  });

  const [revokeModal, setRevokeModal] = useState({
    open: false,
    reason: '',
  });

  const [courseSources, setCourseSources] = useState({});

  const load = useCallback(async () => {
    if (!learner?.id && !learner?._id) return;
    setLoading(true);
    setError('');
    try {
      const [res, pkgs, cats] = await Promise.all([
        getStudentActivation(learner.id || learner._id),
        getAdminPackages().catch(() => []),
        getAdminCategories().catch(() => []),
      ]);
      setData(res.activation);
      if (res.student) setStudentMeta(res.student);
      setCourseSources(res.courseSources || {});
      setPackages(pkgs || []);
      if (Array.isArray(cats) && cats.length > 0) setCategories(cats);
    } catch (err) {
      setError(toErrorMessage(err, 'Failed to load device activation details'));
    } finally {
      setLoading(false);
    }
  }, [learner]);

  useEffect(() => {
    load();
  }, [load]);

  const showSuccess = (msg) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 6000);
  };

  const openCategoryModal = () => {
    const currentCat = resolveAssignedCategory(data, categories)?.category || 'A';
    const catInfo = categories.find((c) => c.category === currentCat) || PACKAGE_CATEGORIES[currentCat];
    const matchedPkg = packages.find(
      (p) => p.identifier === catInfo?.packageIdentifier
    );
    setCategoryModal({
      open: true,
      category: currentCat,
      amount: data?.paymentAmount || matchedPkg?.price || '',
      reference: data?.paymentReference || '',
      notes: data?.paymentNotes || '',
      overrideSheetsAssignment: false,
      modalError: '',
    });
  };

  const handleAuthorizeCategory = async (e) => {
    e.preventDefault();
    if (!categoryModal.category || !PACKAGE_CATEGORIES[categoryModal.category]) {
      setError('Please select Class A (Tier 2), Class B (Tier 1), or Full LMS (Tier 3).');
      return;
    }

    setActionBusy(true);
    setError('');
    setCategoryModal((prev) => ({ ...prev, modalError: '' }));
    try {
      const res = await authorizeActivationCategory({
        studentId: learner.id || learner._id,
        category: categoryModal.category,
        paymentAmount: categoryModal.amount !== '' ? Number(categoryModal.amount) : undefined,
        paymentReference: categoryModal.reference,
        paymentNotes: categoryModal.notes,
        verified: true,
        overrideSheetsAssignment: Boolean(categoryModal.overrideSheetsAssignment),
      });

      setCategoryModal({
        open: false,
        category: 'A',
        amount: '',
        reference: '',
        notes: '',
        overrideSheetsAssignment: false,
        modalError: '',
      });
      showSuccess(
        res.message ||
          `Payment verified and Category ${categoryModal.category} authorized successfully.`
      );
      await load();
      onUpdated?.();
    } catch (err) {
      const msg = toErrorMessage(err, 'Failed to authorize course category');
      if (err?.response?.data?.code === 'SHEETS_OVERRIDE_REQUIRED') {
        setCategoryModal((prev) => ({ ...prev, modalError: msg }));
      } else {
        setError(msg);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleResetActivation = async (e) => {
    e.preventDefault();
    setActionBusy(true);
    setError('');
    try {
      await resetActivation({
        studentId: learner.id || learner._id,
        reason: resetModal.reason,
      });
      setResetModal({ open: false, reason: '' });
      showSuccess(
        'Device activation reset successfully. Old hardware binding cleared. Learner can reactivate on their new device.'
      );
      await load();
      onUpdated?.();
    } catch (err) {
      setError(toErrorMessage(err, 'Failed to reset device activation'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeActivation = async (e) => {
    e.preventDefault();
    setActionBusy(true);
    setError('');
    try {
      await revokeActivation({
        studentId: learner.id || learner._id,
        reason: revokeModal.reason,
      });
      setRevokeModal({ open: false, reason: '' });
      showSuccess('Activation revoked successfully. Course access immediately restricted.');
      await load();
      onUpdated?.();
    } catch (err) {
      setError(toErrorMessage(err, 'Failed to revoke activation'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleReauthorize = async () => {
    setActionBusy(true);
    setError('');
    try {
      await reauthorizeActivation({ studentId: learner.id || learner._id });
      showSuccess('Activation re-authorized. You can now confirm category authorization.');
      await load();
      onUpdated?.();
    } catch (err) {
      setError(toErrorMessage(err, 'Failed to re-authorize activation'));
    } finally {
      setActionBusy(false);
    }
  };

  const assignedCategory = resolveAssignedCategory(data, categories);
  const isPaymentVerified = data?.paymentStatus === 'verified';
  const hasAuthorizedCourses = Boolean(data?.authorizedCourses && data.authorizedCourses.length > 0);
  const isActivated = Boolean(data?.isActivated && data?.status === ACTIVATION_STATUS.ACTIVATED);
  const isRevoked = data?.status === ACTIVATION_STATUS.REVOKED;
  const workflow = data?.activationWorkflow || studentMeta?.activationWorkflow || 'legacy';
  const hasLegacyPinAudit = Boolean(
    data?.pinCreatedAt ||
      data?.pinConsumedAt ||
      data?.pinGeneratedBy ||
      data?.status === ACTIVATION_STATUS.PIN_GENERATED
  );

  let computedStatusKey = data?.status || ACTIVATION_STATUS.PAYMENT_PENDING;
  if (!isActivated && !isRevoked) {
    if (data?.status === ACTIVATION_STATUS.PIN_GENERATED) {
      computedStatusKey = ACTIVATION_STATUS.PIN_GENERATED;
    } else if (isPaymentVerified && (assignedCategory || hasAuthorizedCourses)) {
      computedStatusKey = ACTIVATION_STATUS.COURSE_AUTHORIZED;
    } else if (isPaymentVerified) {
      computedStatusKey = ACTIVATION_STATUS.PAYMENT_VERIFIED;
    } else {
      computedStatusKey = ACTIVATION_STATUS.PAYMENT_PENDING;
    }
  }

  const statusInfo = STATUS_CONFIG[computedStatusKey] || {
    label: 'Pending',
    tone: 'amber',
    icon: Info,
  };

  const StatusIcon = statusInfo.icon;

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <div className="flex items-center gap-3 text-ink-500">
          <RefreshCw className="h-5 w-5 animate-spin text-primary-600" />
          <span>Loading activation details...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <Alert tone="error" onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {successMsg && (
        <Alert tone="success" onClose={() => setSuccessMsg('')}>
          {successMsg}
        </Alert>
      )}

      {/* Main Lifecycle Status Overview */}
      <div className="rounded-2xl border border-ink-100 bg-white p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`p-3 rounded-2xl flex items-center justify-center ${
                statusInfo.tone === 'green'
                  ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                  : statusInfo.tone === 'red'
                  ? 'bg-red-50 text-red-600 border border-red-200'
                  : 'bg-primary-50 text-primary-600 border border-primary-200'
              }`}
            >
              <StatusIcon className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-ink-900">{learner?.name}</h3>
                <Pill tone={statusInfo.tone}>{statusInfo.label}</Pill>
                <Pill tone={workflow === 'category_pin' ? 'blue' : 'neutral'}>
                  {workflow === 'category_pin' ? 'Category PIN + Sheets Workflow' : 'Legacy Record'}
                </Pill>
                {assignedCategory && (
                  <Pill tone="blue">
                    {assignedCategory.className || `Category ${assignedCategory.category}`} (Tier {assignedCategory.tier}) &bull; PIN {assignedCategory.pin}
                  </Pill>
                )}
              </div>
              <p className="text-xs text-ink-500 mt-0.5">
                Registered Email: <span className="font-mono text-ink-700">{learner?.email}</span>
                {data?.packageName && (
                  <span className="ml-2 font-medium text-primary-700 font-sans">
                    &bull; Package: {data.packageName}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRevoked && (
              <Button
                size="sm"
                variant="primary"
                onClick={openCategoryModal}
                disabled={actionBusy}
              >
                <ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
                {assignedCategory && isPaymentVerified
                  ? 'Update Verified Category'
                  : 'Verify Payment & Authorize Category'}
              </Button>
            )}

            {isActivated ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setResetModal({ open: true, reason: '' })}
                  disabled={actionBusy}
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                  Reset Device Activation
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-red-600 hover:text-red-700 hover:bg-red-50"
                  onClick={() => setRevokeModal({ open: true, reason: '' })}
                  disabled={actionBusy}
                >
                  <XCircle className="h-3.5 w-3.5 mr-1.5" />
                  Revoke Activation
                </Button>
              </>
            ) : isRevoked ? (
              <Button size="sm" variant="primary" onClick={handleReauthorize} disabled={actionBusy}>
                <ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
                Re-Authorize Access
              </Button>
            ) : null}
          </div>
        </div>

        {/* Status Pipeline Progress Indicator */}
        <div className="mt-6 pt-5 border-t border-ink-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-ink-50/70 border border-ink-100">
            <span className="text-ink-400 block font-medium">1. Sheets / Payment Verification</span>
            <span className={`font-semibold mt-0.5 block ${isPaymentVerified ? 'text-emerald-600' : data?.sheetsVerificationStatus === 'failed' ? 'text-red-600' : 'text-amber-600'}`}>
              {isPaymentVerified
                ? data?.authorizationSource === 'google_sheets'
                  ? `Verified via Sheets (${data?.sheetsVerifiedTab || 'Auto'})`
                  : 'Verified'
                : data?.sheetsVerificationStatus === 'failed'
                ? 'Sheets Verification Failed'
                : 'Awaiting Verification'}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-ink-50/70 border border-ink-100">
            <span className="text-ink-400 block font-medium">2. Class / Category Authorization</span>
            <span className={`font-semibold mt-0.5 block ${assignedCategory ? 'text-primary-600' : 'text-ink-400'}`}>
              {assignedCategory
                ? `${assignedCategory.className || `Category ${assignedCategory.category}`} (Tier ${assignedCategory.tier})`
                : workflow === 'category_pin'
                ? 'Verified Automatically via Sheets'
                : 'No Category Assigned'}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-ink-50/70 border border-ink-100">
            <span className="text-ink-400 block font-medium">3. PIN Notification Delivery</span>
            <span className={`font-semibold mt-0.5 block ${data?.pinNotificationSentAt ? 'text-emerald-600' : 'text-ink-500'}`}>
              {data?.pinNotificationSentAt
                ? `PIN Sent (Cat ${data?.lastPinNotifiedCategory || assignedCategory?.category || '—'})`
                : 'Not Sent Yet'}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-ink-50/70 border border-ink-100">
            <span className="text-ink-400 block font-medium">4. Student Activation</span>
            <span className={`font-semibold mt-0.5 block ${isActivated ? 'text-emerald-600' : 'text-ink-500'}`}>
              {isActivated
                ? 'Activated (Courses Unlocked)'
                : assignedCategory && isPaymentVerified
                ? `Ready for ${assignedCategory.className || `Category ${assignedCategory.category}`} PIN`
                : workflow === 'category_pin'
                ? 'Awaiting Google Sheets + Category PIN'
                : 'Awaiting Payment & Category'}
            </span>
          </div>
        </div>
        {data?.sheetsVerificationError && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            <strong>Google Sheets Verification Error:</strong> {data.sheetsVerificationError}
          </div>
        )}
      </div>

      {/* Historical Legacy PIN Audit Record (Read-Only for older pre-cutoff accounts only) */}
      {hasLegacyPinAudit && (
        <Panel
          title="Legacy Individual PIN History (Read-Only Audit Record)"
          description="Historical PIN record issued prior to transitioning to the automated Google Sheets + Category PIN workflow. Manual individual PIN generation is disabled."
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-3.5 rounded-xl border border-ink-100 bg-ink-50/50">
              <span className="text-ink-400 block font-medium">Legacy PIN Status</span>
              <span className="font-semibold text-ink-900 mt-1 block">
                {data?.pinConsumedAt
                  ? 'Activated / Consumed'
                  : data?.status === ACTIVATION_STATUS.PIN_GENERATED
                  ? 'Pending Legacy Activation'
                  : 'Historical Record'}
              </span>
            </div>
            <div className="p-3.5 rounded-xl border border-ink-100 bg-ink-50/50">
              <span className="text-ink-400 block font-medium">Issued At</span>
              <span className="font-semibold text-ink-900 mt-1 block">
                {data?.pinCreatedAt ? new Date(data.pinCreatedAt).toLocaleString('en-IN') : '—'}
              </span>
            </div>
            <div className="p-3.5 rounded-xl border border-ink-100 bg-ink-50/50">
              <span className="text-ink-400 block font-medium">Consumed / Issued By</span>
              <span className="font-semibold text-ink-900 mt-1 block">
                {data?.pinConsumedAt
                  ? `Activated ${new Date(data.pinConsumedAt).toLocaleDateString('en-IN')}`
                  : data?.pinGeneratedBy?.name || 'Administrator'}
              </span>
            </div>
          </div>
        </Panel>
      )}

      {/* Learner Onboarding Snapshot Card */}
      <Panel
        title="Learner Onboarding & Personal Details"
        description="Submitted by learner during initial profile completion"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="p-3.5 rounded-xl border border-ink-100 bg-surface-50">
            <span className="text-ink-400 block font-medium">Contact Phone</span>
            <span className="font-semibold text-ink-900 mt-1 block flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5 text-primary-600" />
              <span>{learner?.phone || 'Not provided'}</span>
            </span>
          </div>

          <div className="p-3.5 rounded-xl border border-ink-100 bg-surface-50">
            <span className="text-ink-400 block font-medium">City / Location</span>
            <span className="font-semibold text-ink-900 mt-1 block flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-primary-600" />
              <span>{learner?.city || 'Not provided'}</span>
            </span>
          </div>

          <div className="p-3.5 rounded-xl border border-ink-100 bg-surface-50">
            <span className="text-ink-400 block font-medium">Educational Background</span>
            <span className="font-semibold text-ink-900 mt-1 block flex items-center gap-1.5">
              <GraduationCap className="h-3.5 w-3.5 text-primary-600" />
              <span className="truncate" title={learner?.education}>{learner?.education || 'General'}</span>
            </span>
          </div>

          <div className="p-3.5 rounded-xl border border-ink-100 bg-surface-50">
            <span className="text-ink-400 block font-medium">Onboarding Profile Status</span>
            <div className="mt-1">
              {learner?.profileCompleted ? (
                <Pill tone="green">Details Submitted</Pill>
              ) : (
                <Pill tone="amber">Pending Details</Pill>
              )}
            </div>
          </div>
        </div>
      </Panel>

      {/* Class & Tier Access Assignment Section */}
      <Panel
        title="Class / Tier Access Authorization"
        description="Assign Class A (Tier 2), Class B (Tier 1), or Full LMS (Tier 3) to authorize course access for this learner."
      >
        <div className="space-y-5">
          {data?.packageName || assignedCategory ? (
            <div className="rounded-2xl border border-primary-200 bg-primary-50/40 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-bold text-primary-950">
                      {assignedCategory?.name || data.packageName}
                    </h4>
                    {assignedCategory && (
                      <Pill tone="blue">
                        {assignedCategory.className || `Category ${assignedCategory.category}`} &bull; Tier {assignedCategory.tier} &bull; PIN: {assignedCategory.pin}
                      </Pill>
                    )}
                  </div>
                  <p className="text-xs text-ink-600 mt-1">
                    {assignedCategory?.accessSummary ||
                      data.packageId?.description ||
                      'Courses unlocked upon activation with the fixed category PIN.'}
                  </p>
                </div>

                <div className="text-right">
                  <span className="text-xs text-ink-500 block">Payment Reference</span>
                  <span className="font-mono text-xs font-semibold text-ink-900 block">
                    {data?.paymentReference || 'Direct Verification'}
                  </span>
                </div>
              </div>

              <div>
                <span className="text-xs font-bold text-ink-800 uppercase tracking-wider block mb-2">
                  Courses Included In This Category ({data?.authorizedCourses?.length || 0})
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {(data?.authorizedCourses || []).map((course) => {
                    const cId = course._id || course.id || course;
                    const cTitle = course.title || 'Course';
                    const isRazorpay = courseSources[String(cId)]?.source === 'razorpay';
                    return (
                      <div
                        key={String(cId)}
                        className="flex items-center justify-between p-2.5 rounded-xl border border-ink-100 bg-white text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          <span className="font-medium text-ink-900 truncate">{cTitle}</span>
                        </div>
                        {isRazorpay && (
                          <span className="text-[9.5px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-full shrink-0">
                            Razorpay
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-ink-200 p-8 text-center space-y-3">
              <KeyRound className="h-8 w-8 text-ink-400 mx-auto" />
              <div>
                <h4 className="text-sm font-bold text-ink-900">No Class / Tier Authorized Yet</h4>
                <p className="text-xs text-ink-500 mt-1 max-w-md mx-auto">
                  Review the learner&apos;s payment details and select Class A (Tier 2), Class B (Tier 1), or Full LMS (Tier 3) to authorize their course access.
                </p>
              </div>
              <Button variant="primary" size="sm" onClick={openCategoryModal}>
                Verify Payment &amp; Authorize Category
              </Button>
            </div>
          )}
        </div>
      </Panel>

      {/* MODAL: Verify Payment & Authorize Class / Tier */}
      <Modal
        open={categoryModal.open}
        onClose={() => setCategoryModal({ ...categoryModal, open: false })}
        title="Verify Payment & Authorize Class / Tier"
        description="Confirm payment verification and select Class A (Tier 2), Class B (Tier 1), or Full LMS (Tier 3)."
      >
        <form onSubmit={handleAuthorizeCategory} className="space-y-5">
          <div>
            <label className="text-xs font-bold text-ink-800 uppercase tracking-wider block mb-2">
              Select Category <span className="text-red-500">*</span>
            </label>
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {categories.map((cat) => {
                const pkg = packages.find((p) => p.identifier === cat.packageIdentifier);
                const isSelected = categoryModal.category === cat.category;
                return (
                  <div
                    key={cat.category}
                    onClick={() =>
                      setCategoryModal({
                        ...categoryModal,
                        category: cat.category,
                        amount: pkg?.price || categoryModal.amount || '',
                      })
                    }
                    className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                      isSelected
                        ? 'border-primary-600 bg-primary-50/50 ring-2 ring-primary-500/20'
                        : 'border-ink-200 bg-white hover:border-ink-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                            isSelected ? 'border-primary-600 bg-primary-600 text-white' : 'border-ink-300'
                          }`}
                        >
                          {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                        <span className="font-bold text-sm text-ink-900">{cat.name}</span>
                        <span className="rounded-md bg-ink-100 px-2 py-0.5 font-mono text-xs font-bold text-ink-800">
                          PIN: {cat.pin}
                        </span>
                      </div>
                      <span className="font-semibold text-xs text-ink-900">
                        {pkg?.price ? formatMoney(pkg.price) : ''}
                      </span>
                    </div>

                    <p className="text-xs text-ink-500 mt-1.5 pl-6">{cat.accessSummary}</p>

                    {pkg?.courses?.length > 0 && (
                      <div className="mt-2 pl-6 flex flex-wrap gap-1.5">
                        {pkg.courses.map((c) => (
                          <span
                            key={c._id || c.id}
                            className="inline-block px-2 py-0.5 rounded-md bg-ink-100 text-[10.5px] font-medium text-ink-700"
                          >
                            {c.title}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Payment Amount (₹)"
              type="number"
              placeholder="e.g. 15000"
              value={categoryModal.amount}
              onChange={(e) => setCategoryModal({ ...categoryModal, amount: e.target.value })}
              required
            />

            <Input
              label="Payment Reference / UTR / Transaction ID"
              placeholder="e.g. UPI-9283749281 / Bank Ref"
              value={categoryModal.reference}
              onChange={(e) => setCategoryModal({ ...categoryModal, reference: e.target.value })}
              required
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-ink-800 block mb-1">
              Internal Admin Notes (Optional)
            </label>
            <textarea
              className="w-full text-xs rounded-xl border border-ink-200 p-2.5 focus:border-primary-600 focus:outline-none"
              rows={2}
              placeholder="e.g. Verified via Bank Statement"
              value={categoryModal.notes}
              onChange={(e) => setCategoryModal({ ...categoryModal, notes: e.target.value })}
            />
          </div>

          <div className="p-3 rounded-xl bg-primary-50 border border-primary-200 text-xs text-primary-900 space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-primary-600" />
              <span>Category PIN Enforcement</span>
            </p>
            <p className="text-ink-600 leading-relaxed">
              This learner will only be able to activate and access courses belonging to{' '}
              <strong>
                {categories.find((c) => c.category === categoryModal.category)?.name ||
                  `Category ${categoryModal.category}`}
              </strong>{' '}
              using PIN{' '}
              <strong className="font-mono">
                {categories.find((c) => c.category === categoryModal.category)?.pin || '—'}
              </strong>
              . Class eligibility and PINs are enforced securely on the server.
            </p>
          </div>

          {data?.authorizationSource === 'google_sheets' &&
            data?.sheetsVerificationStatus === 'verified' &&
            data?.pinCategory &&
            data.pinCategory !== categoryModal.category && (
              <label className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                  checked={Boolean(categoryModal.overrideSheetsAssignment)}
                  onChange={(e) =>
                    setCategoryModal({
                      ...categoryModal,
                      overrideSheetsAssignment: e.target.checked,
                      modalError: '',
                    })
                  }
                />
                <span>
                  <strong>Confirm Manual Override:</strong> This learner was already verified via Google Sheets for{' '}
                  <strong>Category {data.pinCategory}</strong>. Check this box to explicitly override the Google Sheets assignment.
                </span>
              </label>
            )}

          {categoryModal.modalError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {categoryModal.modalError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCategoryModal({ ...categoryModal, open: false })}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={actionBusy} className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4" />
              <span>Confirm Payment &amp; Authorize Category</span>
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Reset Activation Confirmation */}
      <Modal
        open={resetModal.open}
        onClose={() => setResetModal({ ...resetModal, open: false })}
        title="Reset Device Activation"
        description="Clears the current hardware lock so the student can activate on a replacement computer."
      >
        <form onSubmit={handleResetActivation} className="space-y-4">
          <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 leading-relaxed">
            <strong>Hardware Binding Reset:</strong> The current primary device (System A) binding will be cleared. The student will be able to reactivate on their replacement computer using their authorized category PIN.
          </div>

          <Input
            label="Reason for Reset"
            placeholder="e.g. Student formatted laptop / Changed primary computer"
            value={resetModal.reason}
            onChange={(e) => setResetModal({ ...resetModal, reason: e.target.value })}
            required
          />

          <div className="flex justify-end gap-2 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setResetModal({ ...resetModal, open: false })}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={actionBusy}>
              Confirm Reset
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Revoke Activation Confirmation */}
      <Modal
        open={revokeModal.open}
        onClose={() => setRevokeModal({ ...revokeModal, open: false })}
        title="Revoke Device Activation"
        description="Immediately revokes course access and blocks all devices."
      >
        <form onSubmit={handleRevokeActivation} className="space-y-4">
          <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-900">
            <strong>Critical:</strong> The learner will be locked out of lessons, videos, and study materials immediately.
          </div>

          <Input
            label="Reason for Revocation"
            placeholder="e.g. Payment chargeback / Policy violation"
            value={revokeModal.reason}
            onChange={(e) => setRevokeModal({ ...revokeModal, reason: e.target.value })}
            required
          />

          <div className="flex justify-end gap-2 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRevokeModal({ ...revokeModal, open: false })}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="bg-red-600 hover:bg-red-700 text-white" loading={actionBusy}>
              Confirm Revocation
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
