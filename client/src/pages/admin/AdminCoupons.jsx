import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  Lock,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import {
  createAdminCoupon,
  deleteAdminCoupon,
  exportAdminCouponReportsCsv,
  getAdminCoupon,
  getAdminCouponReports,
  getAdminCoupons,
  getCourses,
  getPackages,
  toggleAdminCoupon,
  toErrorMessage,
  updateAdminCoupon,
} from '../../api/client';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Button from '../../components/common/Button.jsx';
import Modal from '../../components/common/Modal.jsx';
import ExternalPaymentsPanel from '../../components/admin/ExternalPaymentsPanel.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  EmptyRow,
  FilterBar,
  FilterField,
  LoadingRow,
  PageHeader,
  Panel,
  Pill,
  ReadOnlyNotice,
  StatTile,
  formatDate,
  formatMoney,
  useFlash,
} from '../../components/admin/ui.jsx';

const STATUS_META = {
  active: { label: 'Active', tone: 'green' },
  draft: { label: 'Draft (Price Unset)', tone: 'amber' },
  upcoming: { label: 'Upcoming', tone: 'blue' },
  expired: { label: 'Expired', tone: 'red' },
  exhausted: { label: 'Limit Reached', tone: 'amber' },
  inactive: { label: 'Inactive', tone: 'neutral' },
};

const CATEGORY_LABELS = {
  category_a: 'Category A',
  category_b: 'Category B',
  admin_approved: 'Admin Approved',
  all: 'All Learners',
};

const TIER_CODE_PREFIX = {
  basic_lms: 'BASIC',
  partial_lms: 'PARTIAL',
  full_lms: 'FULL',
};

function generateDynamicCouponCode(tier = '') {
  const prefix = TIER_CODE_PREFIX[tier] || 'AA';
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = new Uint8Array(6);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const suffix = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `${prefix}${suffix}`;
}

const SCOPE_LABELS = {
  all: 'All Courses & Packages',
  full_lms: 'Full LMS Package Only',
  package: 'Programme Packages',
  course: 'Individual Courses',
};

function toDateTimeLocal(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDateTimeLocal(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const AI_JOB_PORTAL_BENEFIT = 'AI Job Portal Access';
const PROJECT_PORTAL_BENEFIT = 'Project Portal Access';

function syncPortalBenefitsText(currentText = '', { jobPortal = false, projectPortal = false } = {}) {
  const lines = String(currentText || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const filtered = lines.filter((line) => {
    const lower = line.toLowerCase();
    if (!jobPortal && lower === AI_JOB_PORTAL_BENEFIT.toLowerCase()) return false;
    if (!projectPortal && lower === PROJECT_PORTAL_BENEFIT.toLowerCase()) return false;
    return true;
  });
  const lowerSet = new Set(filtered.map((s) => s.toLowerCase()));
  if (jobPortal && !lowerSet.has(AI_JOB_PORTAL_BENEFIT.toLowerCase())) {
    filtered.push(AI_JOB_PORTAL_BENEFIT);
    lowerSet.add(AI_JOB_PORTAL_BENEFIT.toLowerCase());
  }
  if (projectPortal && !lowerSet.has(PROJECT_PORTAL_BENEFIT.toLowerCase())) {
    filtered.push(PROJECT_PORTAL_BENEFIT);
  }
  return filtered.join('\n');
}

const EMPTY_FORM = {
  code: '',
  description: '',
  pricingMode: 'discount',
  discountType: 'percent',
  discountValue: '',
  externalPaymentAmount: '',
  fixedFinalPrice: '',
  programOriginalPrice: '',
  assignedToEmail: '',
  maxDiscountAmount: '',
  minPurchaseAmount: '',
  programName: '',
  programDomainsText: '',
  programBenefitsText: '',
  grantCourseIds: [],
  grantsFullAccess: false,
  couponTier: '',
  eligibleCategory: 'all',
  requiresProgramEnrollment: false,
  accessDurationDays: '',
  hasInternship: false,
  internshipDurationDays: '',
  hasPlacementSupport: false,
  hasCertificates: true,
  hasDoubtSupport: true,
  hasAiJobPortal: false,
  hasProjectPortal: false,
  applicableTo: 'all',
  packageIdentifiers: [],
  courseIds: [],
  eligibleEmailsText: '',
  activationDurationHours: '',
  firstActivatedAt: null,
  startsAt: '',
  expiresAt: '',
  maxUses: '',
  perUserLimit: '',
  active: true,
};

export default function AdminCoupons() {
  const { isSuperAdmin } = useAuth();
  const flash = useFlash();
  const showError = flash.error;

  const [coupons, setCoupons] = useState([]);
  const [packages, setPackages] = useState([]);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [scopeFilter, setScopeFilter] = useState('');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [expiresAtCustom, setExpiresAtCustom] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [activeTab, setActiveTab] = useState('coupons');
  const [reportsData, setReportsData] = useState(null);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportFilters, setReportFilters] = useState({
    search: '',
    category: '',
    packageTier: '',
    status: '',
    conflictOnly: false,
  });
  const [exportingCsv, setExportingCsv] = useState(false);

  const [detailModal, setDetailModal] = useState({ open: false, loading: false, coupon: null });
  const [busyId, setBusyId] = useState(null);

  usePageMeta('Coupon Management', 'Create, edit, monitor and manage discount coupons across packages and courses.');

  const loadCoupons = useCallback(() => {
    setLoading(true);
    return getAdminCoupons({
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(scopeFilter ? { applicableTo: scopeFilter } : {}),
    })
      .then((data) => setCoupons(Array.isArray(data) ? data : []))
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [search, statusFilter, scopeFilter, showError]);

  useEffect(() => {
    const t = setTimeout(loadCoupons, 200);
    return () => clearTimeout(t);
  }, [loadCoupons]);

  useEffect(() => {
    Promise.all([getPackages().catch(() => []), getCourses().catch(() => [])]).then(([pkgs, crs]) => {
      setPackages(Array.isArray(pkgs) ? pkgs : []);
      setCourses(Array.isArray(crs) ? crs : []);
    });
  }, []);

  const loadReports = useCallback(() => {
    setReportsLoading(true);
    return getAdminCouponReports({
      ...(reportFilters.search.trim() ? { search: reportFilters.search.trim() } : {}),
      ...(reportFilters.category ? { category: reportFilters.category } : {}),
      ...(reportFilters.packageTier ? { packageTier: reportFilters.packageTier } : {}),
      ...(reportFilters.status ? { status: reportFilters.status } : {}),
      ...(reportFilters.conflictOnly ? { conflictOnly: 'true' } : {}),
    })
      .then((res) => setReportsData(res))
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setReportsLoading(false));
  }, [reportFilters, showError]);

  useEffect(() => {
    const t = setTimeout(loadReports, 200);
    return () => clearTimeout(t);
  }, [loadReports]);

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const blob = await exportAdminCouponReportsCsv({
        ...(reportFilters.search.trim() ? { search: reportFilters.search.trim() } : {}),
        ...(reportFilters.category ? { category: reportFilters.category } : {}),
        ...(reportFilters.packageTier ? { packageTier: reportFilters.packageTier } : {}),
        ...(reportFilters.status ? { status: reportFilters.status } : {}),
        ...(reportFilters.conflictOnly ? { conflictOnly: 'true' } : {}),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'coupon-redemption-report.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      flash.error(toErrorMessage(err, 'Failed to export report.'));
    } finally {
      setExportingCsv(false);
    }
  };

  const stats = useMemo(() => {
    let active = 0;
    let upcoming = 0;
    let expired = 0;
    let redemptions = 0;
    for (const c of coupons) {
      if (c.computedStatus === 'active') active += 1;
      else if (c.computedStatus === 'upcoming') upcoming += 1;
      else if (c.computedStatus === 'expired' || c.computedStatus === 'exhausted') expired += 1;
      redemptions += Number(c.usedCount || 0);
    }
    return { total: coupons.length, active, upcoming, expired, redemptions };
  }, [coupons]);

  const openCreateModal = () => {
    setEditingCoupon(null);
    setForm(EMPTY_FORM);
    setExpiresAtCustom(false);
    setFormError('');
    setEditorOpen(true);
  };

  const openEditModal = (coupon) => {
    setEditingCoupon(coupon);
    setForm({
      code: coupon.code || '',
      description: coupon.description || '',
      pricingMode: coupon.pricingMode || 'discount',
      discountType: coupon.discountType || 'percent',
      discountValue: coupon.discountValue ?? '',
      externalPaymentAmount: coupon.externalPaymentAmount ?? '',
      fixedFinalPrice: coupon.fixedFinalPrice ?? '',
      programOriginalPrice: coupon.programOriginalPrice ?? '',
      assignedToEmail: coupon.assignedToEmail || '',
      maxDiscountAmount: coupon.maxDiscountAmount ?? '',
      minPurchaseAmount: coupon.minPurchaseAmount ?? '',
      programName: coupon.programName || '',
      programDomainsText: Array.isArray(coupon.programDomains) ? coupon.programDomains.join(', ') : '',
      programBenefitsText: Array.isArray(coupon.programBenefits) ? coupon.programBenefits.join('\n') : '',
      grantCourseIds: Array.isArray(coupon.grantCourseIds)
        ? coupon.grantCourseIds.map((c) => (typeof c === 'object' ? c._id : c))
        : [],
      grantsFullAccess: Boolean(coupon.grantsFullAccess),
      couponTier: coupon.couponTier || '',
      eligibleCategory: coupon.eligibleCategory || 'all',
      requiresProgramEnrollment: Boolean(coupon.requiresProgramEnrollment),
      accessDurationDays: coupon.accessDurationDays ?? '',
      hasInternship: Boolean(coupon.hasInternship),
      internshipDurationDays: coupon.internshipDurationDays ?? '',
      hasPlacementSupport: Boolean(coupon.hasPlacementSupport),
      hasCertificates: coupon.hasCertificates !== false,
      hasDoubtSupport: coupon.hasDoubtSupport !== false,
      hasAiJobPortal:
        coupon.couponTier === 'full_lms' || Boolean(coupon.grantsFullAccess)
          ? true
          : Boolean(coupon.hasAiJobPortal || coupon.portalAccess?.jobPortal),
      hasProjectPortal:
        coupon.couponTier === 'full_lms' || Boolean(coupon.grantsFullAccess)
          ? true
          : Boolean(coupon.hasProjectPortal || coupon.portalAccess?.projectPortal),
      applicableTo: coupon.applicableTo || 'all',
      packageIdentifiers: Array.isArray(coupon.packageIdentifiers) ? coupon.packageIdentifiers : [],
      courseIds: Array.isArray(coupon.courseIds)
        ? coupon.courseIds.map((c) => (typeof c === 'object' ? c._id : c))
        : [],
      eligibleEmailsText: Array.isArray(coupon.eligibleEmails) ? coupon.eligibleEmails.join(', ') : '',
      activationDurationHours: coupon.activationDurationHours ?? '',
      firstActivatedAt: coupon.firstActivatedAt || null,
      startsAt: toDateTimeLocal(coupon.startsAt),
      expiresAt: toDateTimeLocal(coupon.expiresAt),
      maxUses: coupon.maxUses ?? '',
      perUserLimit: coupon.perUserLimit ?? '',
      active: coupon.active !== false,
    });
    setExpiresAtCustom(false);
    setFormError('');
    setEditorOpen(true);
  };

  const handleSaveCoupon = async (e) => {
    e.preventDefault();
    setFormError('');

    const cleanCode = form.code.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanCode) {
      setFormError('Coupon code is required.');
      return;
    }

    const isAccessCoupon = form.pricingMode === 'access_grant';
    const isFixedProgram = form.pricingMode === 'fixed_price';
    if (isAccessCoupon) {
      const hasExtAmt =
        form.externalPaymentAmount !== '' &&
        form.externalPaymentAmount !== null &&
        form.externalPaymentAmount !== undefined;
      if (hasExtAmt) {
        const extVal = Number(form.externalPaymentAmount);
        if (!Number.isFinite(extVal) || extVal < 0) {
          setFormError('External Razorpay payment amount must be 0 or greater.');
          return;
        }
      } else if (form.couponTier === 'full_lms' && form.active) {
        setFormError(
          'Enter the Full LMS external payment amount before activating, or uncheck Coupon Active to save as Draft.'
        );
        return;
      }
    } else if (isFixedProgram) {
      const hasFixedPrice = form.fixedFinalPrice !== '' && form.fixedFinalPrice !== null && form.fixedFinalPrice !== undefined;
      if (hasFixedPrice) {
        const fixedVal = Number(form.fixedFinalPrice);
        if (!Number.isFinite(fixedVal) || fixedVal < 0) {
          setFormError('Final payable program price must be 0 or greater.');
          return;
        }
      } else if (form.active) {
        setFormError('Enter a final package amount before activating, or uncheck Coupon Active to keep it as Draft.');
        return;
      }
      if (form.hasInternship && form.internshipDurationDays !== '' && Number(form.internshipDurationDays) < 1) {
        setFormError('Internship duration (days) must be 1 or greater.');
        return;
      }
    } else {
      const val = Number(form.discountValue);
      if (!Number.isFinite(val) || val <= 0) {
        setFormError('Discount value must be greater than 0.');
        return;
      }
      if (form.discountType === 'percent' && val > 100) {
        setFormError('Percentage discount cannot exceed 100%.');
        return;
      }
    }
    if (form.startsAt && form.expiresAt && new Date(form.expiresAt) <= new Date(form.startsAt)) {
      setFormError('End date/time must be after start date/time.');
      return;
    }

    const payload = {
      code: cleanCode,
      description: form.description.trim(),
      pricingMode: form.pricingMode,
      isAccessCoupon,
      discountType: form.discountType,
      discountValue: isAccessCoupon || isFixedProgram ? 0 : Number(form.discountValue),
      externalPaymentAmount:
        form.externalPaymentAmount !== '' && form.externalPaymentAmount !== null
          ? Number(form.externalPaymentAmount)
          : null,
      fixedFinalPrice:
        isFixedProgram && form.fixedFinalPrice !== '' && form.fixedFinalPrice !== null
          ? Number(form.fixedFinalPrice)
          : null,
      programOriginalPrice:
        !isAccessCoupon && form.programOriginalPrice !== '' ? Number(form.programOriginalPrice) : null,
      assignedToEmail: form.assignedToEmail.trim().toLowerCase(),
      maxDiscountAmount:
        !isAccessCoupon && !isFixedProgram && form.discountType === 'percent' && form.maxDiscountAmount !== ''
          ? Number(form.maxDiscountAmount)
          : null,
      minPurchaseAmount: form.minPurchaseAmount !== '' ? Number(form.minPurchaseAmount) : 0,
      programName: form.programName.trim(),
      programDomains: form.programDomainsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      programBenefits: form.programBenefitsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      grantCourseIds: form.grantCourseIds,
      grantsFullAccess: Boolean(form.grantsFullAccess),
      couponTier: form.couponTier || '',
      eligibleCategory: form.eligibleCategory || 'all',
      requiresProgramEnrollment: Boolean(form.requiresProgramEnrollment),
      accessDurationDays:
        form.accessDurationDays !== '' && form.accessDurationDays != null
          ? Number(form.accessDurationDays)
          : null,
      hasInternship: Boolean(form.hasInternship),
      internshipDurationDays:
        form.hasInternship && form.internshipDurationDays !== '' ? Number(form.internshipDurationDays) : null,
      hasPlacementSupport: Boolean(form.hasPlacementSupport),
      hasCertificates: Boolean(form.hasCertificates),
      hasDoubtSupport: Boolean(form.hasDoubtSupport),
      hasAiJobPortal:
        form.couponTier === 'full_lms' || Boolean(form.grantsFullAccess)
          ? true
          : Boolean(form.hasAiJobPortal),
      hasProjectPortal:
        form.couponTier === 'full_lms' || Boolean(form.grantsFullAccess)
          ? true
          : Boolean(form.hasProjectPortal),
      applicableTo: form.applicableTo,
      packageIdentifiers: form.applicableTo === 'package' ? form.packageIdentifiers : [],
      courseIds: form.applicableTo === 'course' ? form.courseIds : [],
      eligibleEmails: form.eligibleEmailsText
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      activationDurationHours:
        form.activationDurationHours !== '' && form.activationDurationHours !== null
          ? Number(form.activationDurationHours)
          : null,
      startsAt: fromDateTimeLocal(form.startsAt),
      expiresAt: fromDateTimeLocal(form.expiresAt),
      maxUses: form.maxUses !== '' ? Number(form.maxUses) : null,
      perUserLimit: form.perUserLimit !== '' ? Number(form.perUserLimit) : null,
      active: Boolean(form.active),
    };

    setSaving(true);
    try {
      if (editingCoupon) {
        await updateAdminCoupon(editingCoupon._id, payload);
        flash.success(`Coupon ${cleanCode} updated.`);
      } else {
        await createAdminCoupon(payload);
        flash.success(`Coupon ${cleanCode} created.`);
      }
      setEditorOpen(false);
      await loadCoupons();
    } catch (err) {
      setFormError(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (coupon) => {
    setBusyId(coupon._id);
    try {
      await toggleAdminCoupon(coupon._id, { active: !coupon.active });
      flash.success(`Coupon ${coupon.code} ${!coupon.active ? 'activated' : 'deactivated'}.`);
      await loadCoupons();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (coupon) => {
    if (!window.confirm(`Delete unused coupon "${coupon.code}"? This cannot be undone.`)) return;
    setBusyId(coupon._id);
    try {
      await deleteAdminCoupon(coupon._id);
      flash.success(`Coupon ${coupon.code} deleted.`);
      await loadCoupons();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const openDetails = async (coupon) => {
    setDetailModal({ open: true, loading: true, coupon });
    try {
      const full = await getAdminCoupon(coupon._id);
      setDetailModal({ open: true, loading: false, coupon: full });
    } catch (err) {
      flash.error(toErrorMessage(err));
      setDetailModal({ open: false, loading: false, coupon: null });
    }
  };

  const togglePackageInForm = (identifier) => {
    setForm((prev) => {
      const exists = prev.packageIdentifiers.includes(identifier);
      return {
        ...prev,
        packageIdentifiers: exists
          ? prev.packageIdentifiers.filter((id) => id !== identifier)
          : [...prev.packageIdentifiers, identifier],
      };
    });
  };

  const toggleCourseInForm = (courseId) => {
    setForm((prev) => {
      const exists = prev.courseIds.includes(courseId);
      return {
        ...prev,
        courseIds: exists ? prev.courseIds.filter((id) => id !== courseId) : [...prev.courseIds, courseId],
      };
    });
  };

  const toggleGrantCourseInForm = (courseId) => {
    setForm((prev) => {
      const exists = prev.grantCourseIds.includes(courseId);
      return {
        ...prev,
        grantCourseIds: exists
          ? prev.grantCourseIds.filter((id) => id !== courseId)
          : [...prev.grantCourseIds, courseId],
      };
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Tag}
        title="Coupon management"
        description="Create, configure, activate/deactivate and monitor promotional coupons linked directly to package and course checkouts."
        actions={
          isSuperAdmin && (
            <Button size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create coupon
            </Button>
          )
        }
      />

      {!isSuperAdmin && <ReadOnlyNotice />}
      {flash.node}

      {/* Tabs: Manage Coupons vs External Payment Verification vs Admin Reports & Analytics */}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('coupons')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'coupons'
              ? 'bg-[#4361EE] text-white shadow-xs'
              : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
          }`}
        >
          <Tag className="h-3.5 w-3.5" />
          Manage Coupons ({coupons.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('payments')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'payments'
              ? 'bg-[#4361EE] text-white shadow-xs'
              : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
          }`}
        >
          <CreditCard className="h-3.5 w-3.5" />
          External Payment Verification
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('reports');
            loadReports();
          }}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
            activeTab === 'reports'
              ? 'bg-[#4361EE] text-white shadow-xs'
              : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          Reports &amp; Redemption Analytics
        </button>
      </div>

      {activeTab === 'payments' ? (
        <ExternalPaymentsPanel
          coupons={coupons}
          isSuperAdmin={isSuperAdmin}
          flash={flash}
          onCouponChanged={() => {
            loadCoupons();
            loadReports();
          }}
        />
      ) : activeTab === 'reports' ? (
        <div className="space-y-6">
          {reportsLoading && !reportsData ? (
            <div className="admin-card">
              <LoadingRow label="Generating enrollment & redemption analytics…" />
            </div>
          ) : reportsData ? (
            <>
              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <StatTile label="Total Coupons" value={reportsData.metrics.totalCoupons ?? coupons.length} />
                <StatTile label="Active Coupons" value={reportsData.metrics.activeCoupons ?? 0} tone="green" />
                <StatTile label="Assigned Coupons" value={reportsData.metrics.assignedCoupons ?? 0} />
                <StatTile label="Redeemed Coupons" value={reportsData.metrics.redeemedCoupons ?? 0} tone="green" />
                <StatTile label="Available Coupons" value={reportsData.metrics.availableCoupons ?? 0} />
              </section>

              <section className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
                <StatTile
                  label="Payment Pending"
                  value={reportsData.metrics.paymentVerificationPending ?? 0}
                  hint="External Razorpay"
                  tone={(reportsData.metrics.paymentVerificationPending || 0) > 0 ? 'amber' : undefined}
                />
                <StatTile
                  label="Verified Payments"
                  value={reportsData.metrics.verifiedPayments ?? 0}
                  hint="External Razorpay"
                  tone="green"
                />
                <StatTile
                  label="Category A Candidates"
                  value={reportsData.metrics.totalCategoryACandidates}
                  hint="External Class A"
                />
                <StatTile
                  label="Category B Candidates"
                  value={reportsData.metrics.totalCategoryBCandidates}
                  hint="External Class B"
                />
                <StatTile
                  label="Coupon-Enrolled"
                  value={reportsData.metrics.totalCouponEnrolledCandidates}
                  hint={`${reportsData.metrics.totalSuccessfulRedemptions} redeemed`}
                />
                <StatTile
                  label="Active LMS Access"
                  value={reportsData.metrics.activeLmsAccessCandidates}
                  hint="PIN, Coupon & Manual"
                />
              </section>

              <section className="grid gap-4 sm:grid-cols-3">
                <StatTile
                  label="Pending / Failed Attempts"
                  value={`${reportsData.metrics.pendingRedemptionsCount} / ${reportsData.metrics.failedRedemptionsCount}`}
                  hint="Incomplete or declined checkouts"
                  tone={reportsData.metrics.failedRedemptionsCount > 0 ? 'amber' : undefined}
                />
                <StatTile
                  label="Category / Package Conflicts"
                  value={reportsData.metrics.conflictingCategoryCount}
                  hint="Incompatible category attempts logged"
                  tone={reportsData.metrics.conflictingCategoryCount > 0 ? 'amber' : undefined}
                />
                <div className="admin-card p-4 flex flex-col justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-ink-500">
                    Package-Wise Active Enrollments
                  </span>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-[#F1F5F9] p-2">
                      <span className="block text-[10px] font-bold text-[#64748B]">Basic LMS</span>
                      <span className="text-base font-extrabold text-[#101827]">
                        {reportsData.metrics.packageWiseEnrollments?.basic_lms || 0}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#F1F5F9] p-2">
                      <span className="block text-[10px] font-bold text-[#64748B]">Partial LMS</span>
                      <span className="text-base font-extrabold text-[#101827]">
                        {reportsData.metrics.packageWiseEnrollments?.partial_lms || 0}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#F1F5F9] p-2">
                      <span className="block text-[10px] font-bold text-[#64748B]">Full LMS</span>
                      <span className="text-base font-extrabold text-[#101827]">
                        {reportsData.metrics.packageWiseEnrollments?.full_lms || 0}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Coupon-Wise Counts & Package Permissions Matrix */}
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Coupon-Wise Redemption Summary" bodyClassName="p-0">
                  <div className="overflow-x-auto">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Coupon</th>
                          <th>Rule</th>
                          <th className="text-right">Redeemed</th>
                          <th className="text-right">Pending / Failed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(reportsData.couponWiseCounts || []).map((row) => (
                          <tr key={row._id}>
                            <td className="font-mono font-bold text-primary-700">{row.code}</td>
                            <td className="text-xs text-ink-600">{row.eligibleCategory}</td>
                            <td className="text-right font-semibold text-emerald-700">{row.redeemedCount}</td>
                            <td className="text-right text-xs text-ink-600">
                              {row.pendingCount} / {row.failedCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>

                <Panel title="Package Course Permissions & Portal Restrictions" bodyClassName="p-4 space-y-3">
                  {['basic_lms', 'partial_lms', 'full_lms'].map((key) => {
                    const item = reportsData.packageMatrix?.[key];
                    if (!item) return null;
                    return (
                      <div key={key} className="rounded-xl border border-ink-100 bg-ink-50/50 p-3 text-xs space-y-1.5">
                        <p className="font-bold text-[#101827]">{item.label}</p>
                        <p className="text-emerald-800">
                          <span className="font-semibold">Eligible:</span>{' '}
                          {item.eligibleCourses.map((c) => c.title).join(', ') || 'None'}
                        </p>
                        <p className="text-amber-800">
                          <span className="font-semibold">Restricted:</span>{' '}
                          {item.restrictedCourses.map((c) => c.title).join(', ')}
                        </p>
                      </div>
                    );
                  })}
                </Panel>
              </div>

              {/* Filterable Redemption Audit Log + CSV Export */}
              <Panel
                title="Coupon Redemption & Audit Log"
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={exportingCsv}
                    disabled={exportingCsv}
                    onClick={handleExportCsv}
                  >
                    <Download className="h-4 w-4" />
                    Export CSV
                  </Button>
                }
                bodyClassName=""
              >
                <FilterBar>
                  <FilterField label="Search" className="lg:flex-1">
                    <input
                      type="search"
                      className="admin-field w-full"
                      placeholder="Email, coupon code, reference…"
                      value={reportFilters.search}
                      onChange={(e) => setReportFilters((p) => ({ ...p, search: e.target.value }))}
                    />
                  </FilterField>
                  <FilterField label="Category">
                    <select
                      className="admin-field"
                      value={reportFilters.category}
                      onChange={(e) => setReportFilters((p) => ({ ...p, category: e.target.value }))}
                    >
                      <option value="">All Categories</option>
                      <option value="Category A">Category A</option>
                      <option value="Category B">Category B</option>
                      <option value="Admin Approved">Admin Approved</option>
                      <option value="Not Enrolled">Not Enrolled</option>
                    </select>
                  </FilterField>
                  <FilterField label="Package">
                    <select
                      className="admin-field"
                      value={reportFilters.packageTier}
                      onChange={(e) => setReportFilters((p) => ({ ...p, packageTier: e.target.value }))}
                    >
                      <option value="">All Packages</option>
                      <option value="basic_lms">Basic LMS</option>
                      <option value="partial_lms">Partial LMS</option>
                      <option value="full_lms">Full LMS</option>
                    </select>
                  </FilterField>
                  <FilterField label="Status">
                    <select
                      className="admin-field"
                      value={reportFilters.status}
                      onChange={(e) => setReportFilters((p) => ({ ...p, status: e.target.value }))}
                    >
                      <option value="">All Statuses</option>
                      <option value="redeemed">Redeemed</option>
                      <option value="pending">Pending</option>
                      <option value="failed">Failed</option>
                      <option value="not_eligible">Not Eligible</option>
                      <option value="invalid">Invalid</option>
                    </select>
                  </FilterField>
                  <FilterField label="Conflicts">
                    <label className="inline-flex h-10 cursor-pointer items-center gap-2 text-xs font-medium text-ink-800">
                      <input
                        type="checkbox"
                        checked={reportFilters.conflictOnly}
                        onChange={(e) => setReportFilters((p) => ({ ...p, conflictOnly: e.target.checked }))}
                        className="h-4 w-4 rounded text-primary-600"
                      />
                      Conflicts only
                    </label>
                  </FilterField>
                </FilterBar>

                <div className="overflow-x-auto">
                  <table className="admin-table min-w-[64rem]">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Candidate</th>
                        <th>Coupon / Package</th>
                        <th>Category</th>
                        <th>Status</th>
                        <th className="text-right">Discount</th>
                        <th>Reference / Resulting Access</th>
                      </tr>
                    </thead>
                    <tbody>
                      {!reportsData.redemptions?.length ? (
                        <EmptyRow icon={Tag} title="No matching redemption records" description="Adjust filters to view records." />
                      ) : (
                        reportsData.redemptions.map((r) => (
                          <tr key={r._id}>
                            <td className="text-xs whitespace-nowrap text-ink-600">
                              {formatDate(r.redeemedAt || r.createdAt, true)}
                            </td>
                            <td className="text-xs">
                              <span className="font-semibold text-ink-900 block">{r.studentEmail}</span>
                              <span className="font-mono text-[10px] text-ink-500">{r.studentId}</span>
                            </td>
                            <td className="text-xs">
                              <span className="font-mono font-bold text-primary-700">{r.couponCode}</span>
                              {r.couponPackageLabel && (
                                <span className="block text-[11px] text-ink-600">{r.couponPackageLabel}</span>
                              )}
                            </td>
                            <td className="text-xs">
                              <span>{r.enrollmentCategory || 'Not Enrolled'}</span>
                              {r.isCategoryConflict && (
                                <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                  <AlertTriangle className="h-3 w-3" /> Conflict
                                </span>
                              )}
                            </td>
                            <td>
                              <Pill
                                tone={
                                  r.status === 'redeemed'
                                    ? 'green'
                                    : r.status === 'pending'
                                    ? 'amber'
                                    : 'red'
                                }
                              >
                                {r.status}
                              </Pill>
                            </td>
                            <td className="text-right text-xs font-semibold text-emerald-700">
                              {r.discountApplied > 0 ? `−${formatMoney(r.discountApplied)}` : '—'}
                            </td>
                            <td className="text-xs text-ink-700">
                              <span className="font-mono text-[11px] block">{r.paymentReference || '—'}</span>
                              {r.resultingAccessPackage && (
                                <span className="text-[11px] text-emerald-700 font-medium">{r.resultingAccessPackage}</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </>
          ) : null}
        </div>
      ) : (
      <>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Total coupons" value={stats.total} hint="Across all scopes" />
        <StatTile label="Currently active" value={stats.active} hint="Valid & usable right now" />
        <StatTile label="Upcoming" value={stats.upcoming} hint="Scheduled start date" />
        <StatTile
          label="Total redemptions"
          value={stats.redemptions}
          hint={`${stats.expired} expired / limit reached`}
          tone={stats.expired > 0 ? 'amber' : undefined}
        />
      </section>

      <Panel title="Coupons & promotions" bodyClassName="">
        <FilterBar>
          <FilterField label="Search" className="lg:min-w-[18rem] lg:flex-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary-400" />
              <input
                type="search"
                className="admin-field w-full pl-9"
                placeholder="Search by code or description"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </FilterField>

          <FilterField label="Status" className="lg:w-44">
            <select className="admin-field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="upcoming">Upcoming</option>
              <option value="expired">Expired</option>
              <option value="exhausted">Limit Reached</option>
              <option value="inactive">Inactive</option>
            </select>
          </FilterField>

          <FilterField label="Applies To" className="lg:w-48">
            <select className="admin-field" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
              <option value="">All scopes</option>
              <option value="all">All Courses &amp; Packages</option>
              <option value="full_lms">Full LMS Package</option>
              <option value="package">Programme Packages</option>
              <option value="course">Individual Courses</option>
            </select>
          </FilterField>
        </FilterBar>

        {loading && !coupons.length ? (
          <LoadingRow label="Loading coupons…" />
        ) : coupons.length === 0 ? (
          <EmptyRow
            icon={Tag}
            title="No coupons found"
            description="Create a discount coupon to offer promotional savings on packages or courses."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="admin-table min-w-[60rem]">
              <thead>
                <tr>
                  <th>Coupon Code</th>
                  <th>Discount</th>
                  <th>Applicability</th>
                  <th>Validity Window</th>
                  <th>Usage</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((c) => {
                  const meta = STATUS_META[c.computedStatus] || STATUS_META.inactive;
                  const busy = busyId === c._id;
                  const hasRedemptions = Number(c.usedCount || 0) > 0;
                  return (
                    <tr key={c._id}>
                      <td>
                        <div className="font-mono text-sm font-bold text-primary-700">{c.code}</div>
                        {c.programName && (
                          <div className="mt-0.5 text-xs font-semibold text-ink-900">{c.programName}</div>
                        )}
                        {c.description && (
                          <p className="mt-0.5 max-w-[14rem] truncate text-xs text-ink-500" title={c.description}>
                            {c.description}
                          </p>
                        )}
                      </td>

                      <td>
                        <div className="text-sm font-semibold text-ink-900">
                          {c.pricingMode === 'access_grant' ? (
                            c.externalPaymentAmount != null ? (
                              `Access Code (Ext ${formatMoney(c.externalPaymentAmount)})`
                            ) : (
                              <span className="text-amber-700">Access Code (Amount Unset)</span>
                            )
                          ) : c.pricingMode === 'fixed_price' ? (
                            c.fixedFinalPrice != null ? (
                              `Package ${formatMoney(c.fixedFinalPrice)}`
                            ) : (
                              <span className="text-amber-700">Price Not Configured</span>
                            )
                          ) : c.discountType === 'percent' ? (
                            `${c.discountValue}% OFF`
                          ) : (
                            `${formatMoney(c.discountValue)} OFF`
                          )}
                        </div>
                        <div className="mt-0.5 space-y-0.5 text-[11px] text-ink-500">
                          {c.pricingMode === 'access_grant' && (
                            <span className="block text-[#4361EE]">External Razorpay ref (hidden from candidate)</span>
                          )}
                          {c.pricingMode === 'fixed_price' && c.fixedFinalPrice == null && (
                            <span className="block text-amber-700">Edit to set amount &amp; activate</span>
                          )}
                          {c.pricingMode === 'fixed_price' && c.programOriginalPrice > 0 && (
                            <span className="block">Ref. original: {formatMoney(c.programOriginalPrice)}</span>
                          )}
                          {c.assignedToEmail && (
                            <span className="block font-medium text-ink-700">Assigned: {c.assignedToEmail}</span>
                          )}
                          {c.discountType === 'percent' && c.maxDiscountAmount > 0 && (
                            <span className="block">Max cap: {formatMoney(c.maxDiscountAmount)}</span>
                          )}
                          {c.minPurchaseAmount > 0 && (
                            <span className="block">Min order: {formatMoney(c.minPurchaseAmount)}</span>
                          )}
                        </div>
                      </td>

                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-ink-800">{SCOPE_LABELS[c.applicableTo] || c.applicableTo}</span>
                          {c.eligibleCategory && c.eligibleCategory !== 'all' && (
                            <span className="inline-flex rounded bg-primary-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-primary-800">
                              {CATEGORY_LABELS[c.eligibleCategory] || c.eligibleCategory}
                            </span>
                          )}
                        </div>
                        {c.programDomains?.length > 0 && (
                          <p className="mt-0.5 text-[11px] font-medium text-primary-700">
                            {c.programDomains.join(' + ')}
                          </p>
                        )}
                        {c.grantCourseIds?.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-ink-600">
                            Unlocks {c.grantCourseIds.length} configured course(s)
                          </p>
                        )}
                        {(c.hasInternship || c.hasPlacementSupport || c.hasAiJobPortal || c.hasProjectPortal || c.couponTier === 'full_lms' || c.grantsFullAccess) && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {(c.hasAiJobPortal || c.portalAccess?.jobPortal || c.couponTier === 'full_lms' || c.grantsFullAccess) && (
                              <span className="inline-flex rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-indigo-800">
                                AI Job Portal
                              </span>
                            )}
                            {(c.hasProjectPortal || c.portalAccess?.projectPortal || c.couponTier === 'full_lms' || c.grantsFullAccess) && (
                              <span className="inline-flex rounded bg-teal-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-teal-800">
                                Project Portal
                              </span>
                            )}
                            {c.hasInternship && (
                              <span className="inline-flex rounded bg-cyan-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-cyan-800">
                                {c.internshipDurationDays ? `${c.internshipDurationDays}-Day Internship` : 'Internship'}
                              </span>
                            )}
                            {c.hasPlacementSupport && (
                              <span className="inline-flex rounded bg-violet-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-violet-800">
                                Placement Opportunity
                              </span>
                            )}
                          </div>
                        )}
                        {c.applicableTo === 'package' && c.packageIdentifiers?.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-ink-500">{c.packageIdentifiers.join(', ')}</p>
                        )}
                        {c.applicableTo === 'course' && c.courseIds?.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-ink-500">{c.courseIds.length} course(s) selected</p>
                        )}
                        {c.eligibleEmails?.length > 0 && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded bg-ink-100 px-1.5 py-0.5 text-[10.5px] font-medium text-ink-700">
                            <Users className="h-3 w-3" />
                            {c.eligibleEmails.length} restricted user(s)
                          </span>
                        )}
                      </td>

                      <td className="text-xs text-ink-600">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-3 w-3 text-ink-400" />
                          <span>Start: {c.startsAt ? formatDate(c.startsAt, true) : 'Immediate'}</span>
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-ink-500">
                          End: {c.expiresAt ? formatDate(c.expiresAt, true) : 'No expiry'}
                        </div>
                        {c.activationDurationHours ? (
                          <div className="mt-0.5 text-[11px] font-medium text-primary-700">
                            Validity:{' '}
                            {Number(c.activationDurationHours) % 24 === 0
                              ? `${Number(c.activationDurationHours) / 24}d (${c.activationDurationHours}h)`
                              : `${c.activationDurationHours}h`}
                          </div>
                        ) : null}
                      </td>

                      <td>
                        <div className="text-sm font-semibold tabular-nums text-ink-900">
                          {c.usedCount || 0} {c.maxUses ? `/ ${c.maxUses}` : '/ ∞'}
                        </div>
                        {c.perUserLimit && (
                          <p className="text-[11px] text-ink-500">Max {c.perUserLimit} / learner</p>
                        )}
                      </td>

                      <td>
                        <Pill tone={meta.tone}>{meta.label}</Pill>
                      </td>

                      <td>
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openDetails(c)}
                            title="View details & redemption history"
                            className="rounded-lg p-2 text-ink-600 transition hover:bg-primary-50 hover:text-primary-700"
                          >
                            <Eye className="h-4 w-4" />
                          </button>

                          {isSuperAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(c)}
                                title="Edit coupon"
                                className="rounded-lg p-2 text-ink-600 transition hover:bg-primary-50 hover:text-primary-700"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggle(c)}
                                title={c.active ? 'Deactivate coupon' : 'Activate coupon'}
                                className={`rounded-lg p-2 transition disabled:opacity-40 ${
                                  c.active
                                    ? 'text-emerald-600 hover:bg-emerald-50'
                                    : 'text-ink-400 hover:bg-ink-100 hover:text-ink-700'
                                }`}
                              >
                                <Power className="h-4 w-4" />
                              </button>
                              {!hasRedemptions && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleDelete(c)}
                                  title="Delete unused coupon"
                                  className="rounded-lg p-2 text-red-500 transition hover:bg-red-50 disabled:opacity-40"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </>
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
      </>
      )}

      {/* CREATE / EDIT COUPON MODAL */}
      <Modal
        open={editorOpen}
        onClose={() => {
          if (!saving) setEditorOpen(false);
        }}
        title={editingCoupon ? `Edit Coupon (${editingCoupon.code})` : 'Create Discount Coupon'}
        description="Configure discount rules, validity window, usage limits and eligibility. Changes never affect already completed payments."
        panelClassName="max-w-2xl p-6"
      >
        <form onSubmit={handleSaveCoupon} className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {formError}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label">Coupon Code *</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  required
                  disabled={Boolean(editingCoupon?.usedCount > 0)}
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                  placeholder="e.g. AA2026SAVE"
                  className="admin-field w-full font-mono uppercase disabled:bg-ink-100 disabled:text-ink-500"
                />
                {!editingCoupon?.usedCount && (
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, code: generateDynamicCouponCode(form.couponTier) })}
                    title="Generate unique code"
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-ink-200 bg-white px-2.5 text-xs font-semibold text-ink-700 hover:bg-ink-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Generate
                  </button>
                )}
              </div>
              {editingCoupon?.usedCount > 0 && (
                <p className="mt-1 text-[11px] text-amber-700">Locked because this code appears in completed payments.</p>
              )}
            </div>

            <div>
              <label className="field-label">Internal Note / Description</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="e.g. Early bird discount for Tier 2 batch"
                className="admin-field w-full"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="field-label">Coupon Mode *</label>
              <select
                className="admin-field w-full"
                value={form.pricingMode}
                onChange={(e) => setForm({ ...form, pricingMode: e.target.value })}
              >
                <option value="access_grant">Access Authorization (External Razorpay)</option>
                <option value="fixed_price">Fixed Program Price (₹)</option>
                <option value="discount">Discount (% or ₹ Off)</option>
              </select>
            </div>

            {form.pricingMode === 'access_grant' ? (
              <>
                <div>
                  <label className="field-label">External Payment Ref Amount (₹, Admin Only)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.externalPaymentAmount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm({
                        ...form,
                        externalPaymentAmount: val,
                        ...(val === '' && form.couponTier === 'full_lms' ? { active: false } : {}),
                      });
                    }}
                    placeholder="e.g. 15000 (blank for Draft Full LMS)"
                    className="admin-field w-full"
                  />
                  <p className="mt-1 text-[10.5px] text-ink-500">
                    Internal reference only — never shown to candidates.
                  </p>
                </div>
                <div>
                  <label className="field-label">Assigned Candidate Email (Optional)</label>
                  <input
                    type="email"
                    value={form.assignedToEmail}
                    onChange={(e) => setForm({ ...form, assignedToEmail: e.target.value })}
                    placeholder="Bind code to single email"
                    className="admin-field w-full"
                  />
                </div>
              </>
            ) : form.pricingMode === 'fixed_price' ? (
              <>
                <div>
                  <label className="field-label">Final Package Price (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.fixedFinalPrice}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm({
                        ...form,
                        fixedFinalPrice: val,
                        ...(val === '' ? { active: false } : {}),
                      });
                    }}
                    placeholder="Enter price or leave blank for Draft"
                    className="admin-field w-full"
                  />
                  <p className="mt-1 text-[10.5px] text-ink-500">
                    Leave blank to save as Draft until final price is decided.
                  </p>
                </div>
                <div>
                  <label className="field-label">Original Reference Price (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.programOriginalPrice}
                    onChange={(e) => setForm({ ...form, programOriginalPrice: e.target.value })}
                    placeholder="Optional e.g. 60000"
                    className="admin-field w-full"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="field-label">Discount Type *</label>
                  <select
                    className="admin-field w-full"
                    value={form.discountType}
                    onChange={(e) => setForm({ ...form, discountType: e.target.value })}
                  >
                    <option value="percent">Percentage (%)</option>
                    <option value="flat">Fixed Amount (₹)</option>
                  </select>
                </div>

                <div>
                  <label className="field-label">
                    {form.discountType === 'percent' ? 'Discount % *' : 'Discount Amount (₹) *'}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={form.discountType === 'percent' ? 100 : undefined}
                    value={form.discountValue}
                    onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
                    placeholder={form.discountType === 'percent' ? 'e.g. 20' : 'e.g. 5000'}
                    className="admin-field w-full"
                  />
                </div>
              </>
            )}
          </div>

          {form.pricingMode === 'discount' && (
            <div className="grid gap-4 sm:grid-cols-2">
              {form.discountType === 'percent' && (
                <div>
                  <label className="field-label">Max Discount Cap (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.maxDiscountAmount}
                    onChange={(e) => setForm({ ...form, maxDiscountAmount: e.target.value })}
                    placeholder="Optional cap e.g. 5000"
                    className="admin-field w-full"
                  />
                </div>
              )}
              <div>
                <label className="field-label">Min Purchase Amount (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={form.minPurchaseAmount}
                  onChange={(e) => setForm({ ...form, minPurchaseAmount: e.target.value })}
                  placeholder="0 for no minimum"
                  className="admin-field w-full"
                />
              </div>
            </div>
          )}

          {/* Program Mapping & Benefits Configuration */}
          <div className="rounded-xl border border-ink-200 bg-ink-50/50 p-4 space-y-3.5">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-ink-800">
                Program &amp; Benefits Configuration (Optional / Program Coupons)
              </h4>
              <p className="text-[11px] text-ink-500 mt-0.5">
                Configure custom program name, included domains, unlocked courses, and benefits dynamically.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="field-label">Coupon Package</label>
                <select
                  value={form.couponTier}
                  onChange={(e) => {
                    const tier = e.target.value;
                    const defaultCat =
                      tier === 'partial_lms'
                        ? 'category_a'
                        : tier === 'basic_lms'
                        ? 'category_b'
                        : tier === 'full_lms'
                        ? 'admin_approved'
                        : 'all';
                    const isFullTier = tier === 'full_lms';
                    const nextJobPortal = isFullTier ? true : form.hasAiJobPortal;
                    const nextProjectPortal = isFullTier ? true : form.hasProjectPortal;
                    setForm({
                      ...form,
                      couponTier: tier,
                      eligibleCategory: defaultCat,
                      grantsFullAccess: isFullTier ? true : tier ? false : form.grantsFullAccess,
                      hasAiJobPortal: nextJobPortal,
                      hasProjectPortal: nextProjectPortal,
                      programBenefitsText: syncPortalBenefitsText(form.programBenefitsText, {
                        jobPortal: nextJobPortal,
                        projectPortal: nextProjectPortal,
                      }),
                    });
                  }}
                  className="admin-field w-full"
                >
                  <option value="">Custom / None</option>
                  <option value="basic_lms">Basic LMS (Python, Power BI, SQL)</option>
                  <option value="partial_lms">Partial LMS (5 Core + Intermediate)</option>
                  <option value="full_lms">Full LMS (Tier 3 – All Courses + AI Job &amp; Project Portals)</option>
                </select>
              </div>
              <div>
                <label className="field-label">Eligible Category</label>
                <select
                  value={form.eligibleCategory}
                  onChange={(e) => setForm({ ...form, eligibleCategory: e.target.value })}
                  className="admin-field w-full"
                >
                  <option value="category_a">Category A (Class A Enrolled)</option>
                  <option value="category_b">Category B (Class B Enrolled)</option>
                  <option value="admin_approved">Admin Approved Only</option>
                  <option value="all">All Eligible Learners</option>
                </select>
              </div>
              <div>
                <label className="field-label">Access Validity (Days, optional)</label>
                <input
                  type="number"
                  min="1"
                  value={form.accessDurationDays}
                  onChange={(e) => setForm({ ...form, accessDurationDays: e.target.value })}
                  placeholder="Blank = lifetime"
                  className="admin-field w-full"
                />
              </div>
            </div>

            {form.couponTier && reportsData?.packageMatrix?.[form.couponTier] && (
              <div className="grid gap-2.5 rounded-xl border border-ink-200 bg-white p-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-bold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Eligible Courses
                  </p>
                  <ul className="mt-1 space-y-0.5 text-ink-700">
                    {reportsData.packageMatrix[form.couponTier].eligibleCourses.map((c) => (
                      <li key={c._id}>• {c.title}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-bold text-amber-800 flex items-center gap-1">
                    <Lock className="h-3.5 w-3.5" /> Restricted Courses / Portals
                  </p>
                  <ul className="mt-1 space-y-0.5 text-ink-500">
                    {reportsData.packageMatrix[form.couponTier].restrictedCourses.map((c) => (
                      <li key={c._id}>• {c.title}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Program / Coupon Title</label>
                <input
                  type="text"
                  value={form.programName}
                  onChange={(e) => setForm({ ...form, programName: e.target.value })}
                  placeholder="e.g. DA + DE Learning Program"
                  className="admin-field w-full"
                />
              </div>
              <div>
                <label className="field-label">Included Domains (comma-separated)</label>
                <input
                  type="text"
                  value={form.programDomainsText}
                  onChange={(e) => setForm({ ...form, programDomainsText: e.target.value })}
                  placeholder="e.g. Data Analytics (DA), Data Engineering (DE)"
                  className="admin-field w-full"
                />
              </div>
            </div>

            <div>
              <label className="field-label">Included Benefits (one per line)</label>
              <textarea
                rows={3}
                value={form.programBenefitsText}
                onChange={(e) => setForm({ ...form, programBenefitsText: e.target.value })}
                placeholder={'Data Analytics learning program\nData Engineering learning program\nAll learning videos & resources\nDoubt clarification support\nCertificates'}
                className="admin-field w-full text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-ink-800">
                Courses Unlocked on Enrollment ({form.grantCourseIds.length} selected)
              </p>
              <div className="grid max-h-36 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {courses.map((course) => {
                  const checked = form.grantCourseIds.includes(course._id);
                  return (
                    <label
                      key={`grant-${course._id}`}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        checked
                          ? 'border-primary-500 bg-primary-50 text-primary-800'
                          : 'border-ink-200 bg-white text-ink-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleGrantCourseInForm(course._id)}
                        className="h-3.5 w-3.5 rounded text-primary-600"
                      />
                      <span className="truncate">{course.title}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800">
                <input
                  type="checkbox"
                  checked={form.hasCertificates}
                  onChange={(e) => setForm({ ...form, hasCertificates: e.target.checked })}
                  className="h-3.5 w-3.5 rounded text-primary-600"
                />
                Certificate Eligibility
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800">
                <input
                  type="checkbox"
                  checked={form.hasDoubtSupport}
                  onChange={(e) => setForm({ ...form, hasDoubtSupport: e.target.checked })}
                  className="h-3.5 w-3.5 rounded text-primary-600"
                />
                Doubt Clarification Support
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800">
                <input
                  type="checkbox"
                  checked={form.hasInternship}
                  onChange={(e) => setForm({ ...form, hasInternship: e.target.checked })}
                  className="h-3.5 w-3.5 rounded text-primary-600"
                />
                Internship Opportunity
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800">
                <input
                  type="checkbox"
                  checked={form.hasPlacementSupport}
                  onChange={(e) => setForm({ ...form, hasPlacementSupport: e.target.checked })}
                  className="h-3.5 w-3.5 rounded text-primary-600"
                />
                Placement Opportunity (per LMS policy)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800">
                <input
                  type="checkbox"
                  checked={Boolean(form.hasAiJobPortal || form.couponTier === 'full_lms' || form.grantsFullAccess)}
                  disabled={form.couponTier === 'full_lms' || Boolean(form.grantsFullAccess)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm({
                      ...form,
                      hasAiJobPortal: checked,
                      programBenefitsText: syncPortalBenefitsText(form.programBenefitsText, {
                        jobPortal: checked,
                        projectPortal: form.hasProjectPortal,
                      }),
                    });
                  }}
                  className="h-3.5 w-3.5 rounded text-primary-600 disabled:opacity-70"
                />
                <span>
                  AI Job Portal Access
                  {(form.couponTier === 'full_lms' || form.grantsFullAccess) && (
                    <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                      Included with Full LMS
                    </span>
                  )}
                </span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800">
                <input
                  type="checkbox"
                  checked={Boolean(form.hasProjectPortal || form.couponTier === 'full_lms' || form.grantsFullAccess)}
                  disabled={form.couponTier === 'full_lms' || Boolean(form.grantsFullAccess)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm({
                      ...form,
                      hasProjectPortal: checked,
                      programBenefitsText: syncPortalBenefitsText(form.programBenefitsText, {
                        jobPortal: form.hasAiJobPortal,
                        projectPortal: checked,
                      }),
                    });
                  }}
                  className="h-3.5 w-3.5 rounded text-primary-600 disabled:opacity-70"
                />
                <span>
                  Project Portal Access
                  {(form.couponTier === 'full_lms' || form.grantsFullAccess) && (
                    <span className="ml-1.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700">
                      Included with Full LMS
                    </span>
                  )}
                </span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink-800 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={Boolean(form.grantsFullAccess || form.couponTier === 'full_lms')}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const nextJob = checked ? true : form.hasAiJobPortal;
                    const nextProject = checked ? true : form.hasProjectPortal;
                    setForm({
                      ...form,
                      grantsFullAccess: checked,
                      hasAiJobPortal: nextJob,
                      hasProjectPortal: nextProject,
                      programBenefitsText: syncPortalBenefitsText(form.programBenefitsText, {
                        jobPortal: nextJob,
                        projectPortal: nextProject,
                      }),
                    });
                  }}
                  className="h-3.5 w-3.5 rounded text-primary-600"
                />
                Grants Full LMS Access (automatically includes AI Job Portal &amp; Project Portal)
              </label>
            </div>

            {form.hasInternship && (
              <div className="max-w-xs">
                <label className="field-label">Internship Duration (Days)</label>
                <input
                  type="number"
                  min={1}
                  value={form.internshipDurationDays}
                  onChange={(e) => setForm({ ...form, internshipDurationDays: e.target.value })}
                  placeholder="e.g. 40 (leave blank if flexible)"
                  className="admin-field w-full"
                />
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label">Total Usage Limit</label>
              <input
                type="number"
                min={1}
                value={form.maxUses}
                onChange={(e) => setForm({ ...form, maxUses: e.target.value })}
                placeholder="Unlimited"
                className="admin-field w-full"
              />
            </div>

            <div>
              <label className="field-label">Per-User Limit</label>
              <input
                type="number"
                min={1}
                value={form.perUserLimit}
                onChange={(e) => setForm({ ...form, perUserLimit: e.target.value })}
                placeholder="Unlimited (e.g. 1)"
                className="admin-field w-full"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-ink-200 bg-ink-50/40 p-3.5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="field-label">Validity Duration (Hours from Activation)</label>
                <input
                  type="number"
                  min={1}
                  value={form.activationDurationHours}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const durNum = Number(nextVal);
                    let nextExpiresAt = form.expiresAt;
                    const anchor = form.firstActivatedAt || fromDateTimeLocal(form.startsAt);
                    if (!expiresAtCustom && anchor && nextVal !== '' && Number.isFinite(durNum) && durNum >= 1) {
                      nextExpiresAt = toDateTimeLocal(
                        new Date(new Date(anchor).getTime() + Math.round(durNum) * 60 * 60 * 1000)
                      );
                    }
                    setForm({
                      ...form,
                      activationDurationHours: nextVal,
                      expiresAt: nextExpiresAt,
                    });
                  }}
                  placeholder="Optional e.g. 72 (3 days)"
                  className="admin-field w-full"
                />
                <p className="mt-1 text-[10.5px] text-ink-500">
                  {form.activationDurationHours && Number(form.activationDurationHours) >= 1
                    ? Number(form.activationDurationHours) % 24 === 0
                      ? `${Number(form.activationDurationHours) / 24} day(s) (${form.activationDurationHours} hours) from first activation.`
                      : `${form.activationDurationHours} hours from first activation.`
                    : 'Optional fixed window started on first activation (e.g. 72h = 3 days).'}
                </p>
              </div>

              {form.firstActivatedAt && (
                <div className="flex flex-col justify-center rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs">
                  <span className="font-semibold text-ink-600">First Activated At</span>
                  <span className="mt-0.5 font-mono font-bold text-ink-900">
                    {formatDate(form.firstActivatedAt, true)}
                  </span>
                  <span className="mt-0.5 text-[10.5px] text-ink-500">
                    Re-toggling Active preserves this anchor unless End Date is edited.
                  </span>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="field-label">Start Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={form.startsAt}
                  onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
                  className="admin-field w-full"
                />
              </div>

              <div>
                <label className="field-label">End Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(e) => {
                    setExpiresAtCustom(true);
                    setForm({ ...form, expiresAt: e.target.value });
                  }}
                  className="admin-field w-full"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="field-label">Applicable Scope</label>
            <select
              className="admin-field w-full"
              value={form.applicableTo}
              onChange={(e) => setForm({ ...form, applicableTo: e.target.value })}
            >
              <option value="all">All Courses &amp; Programme Packages</option>
              <option value="full_lms">Full LMS Package Only (Tier 3)</option>
              <option value="package">Specific Programme Packages</option>
              <option value="course">Individual Courses</option>
            </select>
          </div>

          {form.applicableTo === 'package' && (
            <div className="rounded-xl border border-ink-200 bg-ink-50/50 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-ink-800">
                Select Eligible Packages (leave unchecked to allow any Tier package)
              </p>
              <div className="flex flex-wrap gap-2">
                {packages.map((pkg) => {
                  const checked = form.packageIdentifiers.includes(pkg.identifier);
                  return (
                    <label
                      key={pkg.identifier}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        checked
                          ? 'border-primary-500 bg-primary-50 text-primary-800'
                          : 'border-ink-200 bg-white text-ink-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePackageInForm(pkg.identifier)}
                        className="h-3.5 w-3.5 rounded text-primary-600"
                      />
                      <span>
                        {pkg.name} ({formatMoney(pkg.price)})
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {form.applicableTo === 'course' && (
            <div className="rounded-xl border border-ink-200 bg-ink-50/50 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-ink-800">
                Select Eligible Courses (leave unchecked to allow any individual course)
              </p>
              <div className="grid max-h-40 gap-2 overflow-y-auto sm:grid-cols-2">
                {courses.map((course) => {
                  const checked = form.courseIds.includes(course._id);
                  return (
                    <label
                      key={course._id}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        checked
                          ? 'border-primary-500 bg-primary-50 text-primary-800'
                          : 'border-ink-200 bg-white text-ink-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCourseInForm(course._id)}
                        className="h-3.5 w-3.5 rounded text-primary-600"
                      />
                      <span className="truncate">{course.title}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="field-label">Restricted Eligible Learner Emails (Optional)</label>
            <textarea
              rows={2}
              value={form.eligibleEmailsText}
              onChange={(e) => setForm({ ...form, eligibleEmailsText: e.target.value })}
              placeholder="Leave blank for everyone, or enter comma-separated emails e.g. alice@example.com, bob@example.com"
              className="admin-field w-full text-xs"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-800">
            <input
              type="checkbox"
              checked={form.active}
              disabled={
                (form.pricingMode === 'fixed_price' && form.fixedFinalPrice === '') ||
                (form.pricingMode === 'access_grant' &&
                  form.couponTier === 'full_lms' &&
                  form.externalPaymentAmount === '')
              }
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
              className="h-4 w-4 rounded border-ink-300 text-primary-600 disabled:opacity-50"
            />
            Coupon Active
            {((form.pricingMode === 'fixed_price' && form.fixedFinalPrice === '') ||
              (form.pricingMode === 'access_grant' &&
                form.couponTier === 'full_lms' &&
                form.externalPaymentAmount === '')) && (
              <span className="text-xs font-normal text-amber-700">
                (Set external/package amount before activating)
              </span>
            )}
          </label>

          <div className="flex justify-end gap-2 border-t border-ink-100 pt-4">
            <Button type="button" variant="secondary" disabled={saving} onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={saving}>
              <CheckCircle2 className="h-4 w-4" />
              {editingCoupon ? 'Save changes' : 'Create coupon'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* COUPON DETAILS & REDEMPTION HISTORY MODAL */}
      <Modal
        open={detailModal.open}
        onClose={() => setDetailModal({ open: false, loading: false, coupon: null })}
        title={detailModal.coupon ? `Coupon ${detailModal.coupon.code}` : 'Coupon Details'}
        description={detailModal.coupon?.description || 'Configuration and redemption history.'}
        panelClassName="max-w-3xl p-6"
      >
        {detailModal.loading ? (
          <LoadingRow label="Loading coupon details…" />
        ) : detailModal.coupon ? (
          <div className="space-y-5">
            <div className="grid gap-3 rounded-xl border border-ink-100 bg-ink-50/60 p-4 text-xs sm:grid-cols-3">
              <div>
                <span className="text-ink-500 block">Status</span>
                <span className="font-semibold text-ink-900 capitalize">
                  {detailModal.coupon.computedStatus || 'active'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">Mode / Reference Amount</span>
                <span className="font-semibold text-ink-900">
                  {detailModal.coupon.pricingMode === 'access_grant'
                    ? detailModal.coupon.externalPaymentAmount != null
                      ? `Access Code (Ext Ref ${formatMoney(detailModal.coupon.externalPaymentAmount)})`
                      : 'Access Code (Amount Unconfigured Draft)'
                    : detailModal.coupon.pricingMode === 'fixed_price'
                    ? detailModal.coupon.fixedFinalPrice != null
                      ? `Package ${formatMoney(detailModal.coupon.fixedFinalPrice)}`
                      : 'Price Not Configured (Draft)'
                    : detailModal.coupon.discountType === 'percent'
                    ? `${detailModal.coupon.discountValue}%${detailModal.coupon.maxDiscountAmount ? ` (max ${formatMoney(detailModal.coupon.maxDiscountAmount)})` : ''}`
                    : formatMoney(detailModal.coupon.discountValue)}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">Eligible Category</span>
                <span className="font-semibold text-ink-900">
                  {CATEGORY_LABELS[detailModal.coupon.eligibleCategory] || 'All Learners'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">Usage Count</span>
                <span className="font-semibold text-ink-900">
                  {detailModal.coupon.usedCount || 0} {detailModal.coupon.maxUses ? `/ ${detailModal.coupon.maxUses}` : '(unlimited)'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">Start Time</span>
                <span className="text-ink-800">
                  {detailModal.coupon.startsAt ? formatDate(detailModal.coupon.startsAt, true) : 'Immediate'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">End Time</span>
                <span className="text-ink-800">
                  {detailModal.coupon.expiresAt ? formatDate(detailModal.coupon.expiresAt, true) : 'No expiry'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">Validity Duration</span>
                <span className="text-ink-800">
                  {detailModal.coupon.activationDurationHours
                    ? Number(detailModal.coupon.activationDurationHours) % 24 === 0
                      ? `${Number(detailModal.coupon.activationDurationHours) / 24} days (${detailModal.coupon.activationDurationHours}h)`
                      : `${detailModal.coupon.activationDurationHours} hours`
                    : 'Not fixed'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">First Activated</span>
                <span className="text-ink-800">
                  {detailModal.coupon.firstActivatedAt
                    ? formatDate(detailModal.coupon.firstActivatedAt, true)
                    : 'Not yet activated'}
                </span>
              </div>
              <div>
                <span className="text-ink-500 block">Per-User Limit</span>
                <span className="text-ink-800">{detailModal.coupon.perUserLimit || 'Unlimited'}</span>
              </div>
              {detailModal.coupon.couponTier && (
                <div>
                  <span className="text-ink-500 block">Course Package Tier</span>
                  <span className="font-semibold text-ink-900">
                    {detailModal.coupon.programName || detailModal.coupon.couponTier}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 rounded-xl border border-ink-200 bg-white p-3 text-xs">
              <span className="font-bold text-ink-700">Included Portals:</span>
              {detailModal.coupon.hasAiJobPortal || detailModal.coupon.portalAccess?.jobPortal ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-800">
                  <CheckCircle2 className="h-3 w-3" /> AI Job Portal Access
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-ink-100 px-2 py-0.5 font-medium text-ink-500">
                  <Lock className="h-3 w-3" /> AI Job Portal Locked
                </span>
              )}
              {detailModal.coupon.hasProjectPortal || detailModal.coupon.portalAccess?.projectPortal ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 px-2 py-0.5 font-semibold text-teal-800">
                  <CheckCircle2 className="h-3 w-3" /> Project Portal Access
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-ink-100 px-2 py-0.5 font-medium text-ink-500">
                  <Lock className="h-3 w-3" /> Project Portal Locked
                </span>
              )}
            </div>

            {detailModal.coupon.couponTier && reportsData?.packageMatrix?.[detailModal.coupon.couponTier] && (
              <div className="grid gap-3 rounded-xl border border-ink-200 bg-white p-3.5 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-bold text-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Allowed Courses &amp; Portals
                  </p>
                  <ul className="mt-1 space-y-0.5 text-ink-700">
                    {reportsData.packageMatrix[detailModal.coupon.couponTier].eligibleCourses.map((c) => (
                      <li key={c._id}>• {c.title}</li>
                    ))}
                    {(reportsData.packageMatrix[detailModal.coupon.couponTier].eligiblePortals || []).map((p) => (
                      <li key={p._id} className="font-semibold text-indigo-700">• {p.title}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-bold text-amber-800 flex items-center gap-1">
                    <Lock className="h-3.5 w-3.5" /> Restricted Courses / Portals
                  </p>
                  <ul className="mt-1 space-y-0.5 text-ink-500">
                    {reportsData.packageMatrix[detailModal.coupon.couponTier].restrictedCourses.map((c) => (
                      <li key={c._id}>• {c.title}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-600">
                Redemption History ({(detailModal.coupon.redemptionRecords || detailModal.coupon.redemptions || []).length})
              </h4>
              {!(detailModal.coupon.redemptionRecords?.length || detailModal.coupon.redemptions?.length) ? (
                <p className="rounded-xl border border-dashed border-ink-200 p-6 text-center text-xs text-ink-500">
                  No verified redemptions recorded for this coupon yet.
                </p>
              ) : (
                <div className="max-h-72 overflow-x-auto overflow-y-auto rounded-xl border border-ink-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-ink-50 text-ink-600">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Learner ID &amp; Email</th>
                        <th className="px-3 py-2">Package / Category</th>
                        <th className="px-3 py-2">Reference</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Discount / Access</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-100">
                      {(detailModal.coupon.redemptionRecords?.length
                        ? detailModal.coupon.redemptionRecords
                        : detailModal.coupon.redemptions
                      ).map((r, i) => (
                        <tr key={r._id || r.transactionId || i}>
                          <td className="px-3 py-2 whitespace-nowrap text-ink-600">
                            {formatDate(r.redeemedAt || r.createdAt, true)}
                          </td>
                          <td className="px-3 py-2">
                            <span className="font-medium text-ink-900 block">
                              {r.studentEmail || r.studentId?.email || ''}
                            </span>
                            <span className="font-mono text-[10px] text-ink-500">
                              {String(r.studentId?._id || r.studentId || '')}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <span className="font-medium text-ink-900 block">
                              {r.couponPackageLabel || detailModal.coupon.programName || '—'}
                            </span>
                            <span className="text-[10.5px] text-ink-500">{r.enrollmentCategory || '—'}</span>
                          </td>
                          <td className="px-3 py-2 font-mono text-primary-700">
                            {r.paymentReference || r.transactionId || '—'}
                          </td>
                          <td className="px-3 py-2 capitalize font-semibold">
                            {r.status || 'redeemed'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span className="block font-semibold text-emerald-700">
                              −{formatMoney(r.discountApplied ?? r.discountAmount ?? 0)}
                            </span>
                            <span className="block text-[10.5px] text-ink-600">
                              {r.resultingAccessPackage || formatMoney(r.finalAmount)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
