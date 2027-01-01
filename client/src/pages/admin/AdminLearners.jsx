import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  GraduationCap,
  Mail,
  MoreVertical,
  Phone,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  UserX,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteLearner,
  getAdminOverview,
  getCourses,
  getLearners,
  getLearnersSheetsFailures,
  reconcileLearnersSheets,
  setLearnerStatus,
  syncLearnerToSheets,
  syncAllLearnersToSheets,
  testLearnersSheets,
  toErrorMessage,
} from '../../api/client';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Modal from '../../components/common/Modal.jsx';
import {
  Alert,
  EmptyRow,
  Initials,
  LoadingRow,
  Pill,
  formatDate,
  formatMoney,
  timeAgo,
  useFlash,
} from '../../components/admin/ui.jsx';

const PROGRESS_OPTIONS = [
  ['not_enrolled', 'No course yet'],
  ['not_started', 'Not started'],
  ['in_progress', 'In progress'],
  ['completed', 'Completed all courses'],
];

const WORK_STATUS_FILTER_OPTIONS = [
  'Student',
  'Working',
  'Professional',
  'Unemployed',
  'Career Gap',
];

const TASK_OPTIONS = [
  ['pending', 'Has tasks to submit'],
  ['overdue', 'Has overdue tasks'],
  ['all_done', 'Submitted every task'],
  ['awaiting_review', 'Waiting for review'],
  ['needs_revision', 'Needs changes'],
  ['none_submitted', 'Never submitted'],
];

const ACCESS_OPTIONS = [
  ['full', 'Full Access'],
  ['courses', 'Selected courses'],
  ['materials', 'Shared materials'],
  ['none', 'No access yet'],
];

const ENROLMENT_OPTIONS = [
  ['enrolled', 'Program Enrolled'],
  ['activated', 'Program Enrolled + Active Access'],
  ['pending_activation', 'Program Enrolled + Pending Activation'],
  ['not_enrolled', 'Not Enrolled in Any Program'],
];

const ENROLMENT_LABELS = {
  enrolled: {
    title: 'Program Enrolled Learners',
    description: 'Learners with confirmed program enrolment (active, pending activation, or suspended).',
  },
  activated: {
    title: 'Activated Learners (Program Enrolled + Active Access)',
    description: 'Learners with confirmed program enrolment and active LMS account access.',
  },
  pending_activation: {
    title: 'Pending Activation (Program Enrolled + Awaiting Activation)',
    description: 'Learners with confirmed program enrolment whose LMS access is not yet activated.',
  },
  not_enrolled: {
    title: 'Not Enrolled in Any Program',
    description: 'Registered LMS learners without confirmed program enrolment.',
  },
};

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export default function AdminLearners() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const flash = useFlash();

  const [learners, setLearners] = useState([]);
  const [overviewSummary, setOverviewSummary] = useState(null);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState(params.get('search') || '');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [copiedId, setCopiedId] = useState(null);

  // Active dropdown menu for row actions
  const [openActionId, setOpenActionId] = useState(null);
  const actionMenuRef = useRef(null);

  // Status toggle (Suspend / Reactivate) modal state
  const [statusModal, setStatusModal] = useState({
    open: false,
    learner: null,
    targetStatus: 'suspended',
    reason: '',
    loading: false,
  });

  // Delete account confirmation modal state
  const [deleteModal, setDeleteModal] = useState({
    open: false,
    learner: null,
    confirmationInput: '',
    loading: false,
  });

  // Google Sheets sync modal state
  const [syncModal, setSyncModal] = useState({
    open: false,
    loading: false,
    reconciling: false,
    testingConnection: false,
    connectionInfo: null,
    scope: 'all',
    result: null,
    failures: [],
    error: '',
  });
  const [rowSyncingId, setRowSyncingId] = useState(null);

  const loadSyncFailures = async () => {
    try {
      const res = await getLearnersSheetsFailures(10);
      setSyncModal((prev) => ({ ...prev, failures: res?.failures || [] }));
    } catch {
      /* non-fatal */
    }
  };

  const handleTestConnection = async () => {
    setSyncModal((prev) => ({ ...prev, testingConnection: true, error: '' }));
    try {
      const res = await testLearnersSheets();
      setSyncModal((prev) => ({ ...prev, testingConnection: false, connectionInfo: res }));
    } catch (err) {
      setSyncModal((prev) => ({
        ...prev,
        testingConnection: false,
        error: toErrorMessage(err) || 'Failed to connect to Google Sheets.',
      }));
    }
  };

  const handleFullReconcile = async () => {
    setSyncModal((prev) => ({ ...prev, reconciling: true, loading: true, error: '', result: null }));
    try {
      const res = await reconcileLearnersSheets();
      setSyncModal((prev) => ({
        ...prev,
        reconciling: false,
        loading: false,
        result: res?.onboarding || res,
      }));
      loadSyncFailures();
      if (res?.success) {
        flash.success(
          `Full reconciliation complete: Onboarding (${res.onboarding?.updated || 0} updated, ${res.onboarding?.inserted || 0} inserted), Signup (${res.signups?.updated || 0} updated, ${res.signups?.inserted || 0} inserted).`
        );
        loadLearners();
      } else {
        setSyncModal((prev) => ({
          ...prev,
          error: res?.onboarding?.error || res?.signups?.error || 'Reconciliation completed with warnings.',
        }));
      }
    } catch (err) {
      setSyncModal((prev) => ({
        ...prev,
        reconciling: false,
        loading: false,
        error: toErrorMessage(err) || 'Failed to reconcile Google Sheets & LMS records.',
      }));
    }
  };

  const handleStartHistoricalSync = async () => {
    setSyncModal((prev) => ({ ...prev, loading: true, error: '', result: null }));
    try {
      const options = {
        onlyPending: syncModal.scope === 'pending',
        onlyCompleted: syncModal.scope === 'completed',
      };
      const res = await syncAllLearnersToSheets(options);
      setSyncModal((prev) => ({ ...prev, loading: false, result: res }));
      if (res.success) {
        flash.success(
          `Google Sheets migration complete: ${res.inserted || 0} inserted, ${res.updated || 0} updated in "${res.sheet}".`
        );
        loadLearners();
      } else {
        setSyncModal((prev) => ({ ...prev, error: res.error || 'Failed to complete migration.' }));
      }
    } catch (err) {
      setSyncModal((prev) => ({
        ...prev,
        loading: false,
        error: toErrorMessage(err) || 'Failed to execute Google Sheets synchronization.',
      }));
    }
  };

  const handleSingleLearnerSync = async (learner) => {
    const learnerId = learner.id || learner._id;
    setRowSyncingId(learnerId);
    try {
      const res = await syncLearnerToSheets(learnerId);
      if (res.success) {
        flash.success(`Learner ${learner.email} synced to Google Sheets (${res.result?.action || 'updated'}).`);
        loadLearners();
      } else {
        flash.error(res.result?.error || 'Failed to sync learner to Google Sheets.');
      }
    } catch (err) {
      flash.error(toErrorMessage(err) || 'Failed to sync learner to Google Sheets.');
    } finally {
      setRowSyncingId(null);
    }
  };

  const handleDeleteLearner = async () => {
    if (!deleteModal.learner) return;
    if (deleteModal.confirmationInput.trim() !== 'DELETE') {
      flash.error('Please type DELETE to confirm account deletion.');
      return;
    }

    setDeleteModal((prev) => ({ ...prev, loading: true }));
    try {
      const res = await deleteLearner(deleteModal.learner.id || deleteModal.learner._id);
      flash.success(res.message || `Learner ${deleteModal.learner.name} was successfully deleted.`);
      setDeleteModal({ open: false, learner: null, confirmationInput: '', loading: false });
      loadLearners();
    } catch (err) {
      flash.error(toErrorMessage(err));
      setDeleteModal((prev) => ({ ...prev, loading: false }));
    }
  };

  usePageMeta('Learners', 'Registered learners, course access, and learning progress.');

  const viewMode = params.get('view') || '';

  const filters = useMemo(
    () => ({
      search: params.get('search') || '',
      courseId: params.get('courseId') || '',
      status: params.get('status') || '',
      workStatus: params.get('workStatus') || '',
      enrolment: params.get('enrolment') || '',
      payment: params.get('payment') || '',
      access: params.get('access') || '',
      progress: params.get('progress') || '',
      tasks: params.get('tasks') || '',
    }),
    [params]
  );

  const selectRegisteredCategory = (cat) => {
    const next = new URLSearchParams(params);
    next.set('view', 'registered');
    next.delete('enrolment');
    next.delete('status');
    if (cat === 'enrolled') next.set('enrolment', 'enrolled');
    else if (cat === 'not_enrolled') next.set('enrolment', 'not_enrolled');
    else if (cat === 'suspended') next.set('status', 'suspended');
    setParams(next, { replace: true });
    setPage(1);
  };

  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };

  const clearAllFilters = () => {
    setQuery('');
    setParams({}, { replace: true });
    setPage(1);
  };

  // Close row action dropdown when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target)) {
        setOpenActionId(null);
      }
    };
    if (openActionId) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [openActionId]);

  // Load courses once for filter dropdown
  useEffect(() => {
    getCourses().then(setCourses).catch(() => {});
  }, []);

  // Debounce search query input
  useEffect(() => {
    const id = setTimeout(() => {
      if (query !== filters.search) {
        setFilter('search', query.trim());
      }
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // Fetch learners list & authoritative summary counts
  const loadLearners = useCallback(() => {
    setLoading(true);
    const active = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    Promise.all([getLearners(active), getAdminOverview().catch(() => null)])
      .then(([rows, overview]) => {
        setLearners(rows);
        if (overview) setOverviewSummary(overview);
        setError('');
      })
      .catch((err) => setError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [filters]);

  useEffect(() => {
    loadLearners();
  }, [loadLearners]);

  // Dynamic statistics calculated from backend data (no hardcoded metrics)
  const totals = useMemo(() => {
    const total = learners.length;
    const active = learners.filter((l) => l.status !== 'suspended').length;
    const suspended = learners.filter((l) => l.status === 'suspended').length;
    const enrolled = learners.filter(
      (l) => l.isProgramEnrolled ?? l.programEnrolment?.isProgramEnrolled ?? (l.fullAccess || (l.courseCount || 0) > 0)
    ).length;
    const paymentPending = learners.filter((l) => (l.pendingPayments || 0) > 0).length;
    const overdueTasks = learners.filter((l) => (l.tasksOverdue || 0) > 0).length;
    const completedAll = learners.filter((l) => l.progressState === 'completed').length;

    return {
      total,
      active,
      suspended,
      enrolled,
      paymentPending,
      overdueTasks,
      completedAll,
    };
  }, [learners]);

  // Count active filter parameters (excluding search)
  const activeFilterCount = useMemo(() => {
    return Object.entries(filters).filter(([k, v]) => k !== 'search' && Boolean(v)).length;
  }, [filters]);

  const hasAnyFilter = Boolean(filters.search || activeFilterCount > 0);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(learners.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedLearners = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return learners.slice(start, start + pageSize);
  }, [learners, currentPage, pageSize]);

  // Copy email helper
  const handleCopy = (text, id) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  // Status toggle handler (Suspend / Reactivate)
  const handleStatusToggle = async () => {
    const { learner, targetStatus, reason } = statusModal;
    if (!learner) return;

    setStatusModal((prev) => ({ ...prev, loading: true }));
    try {
      await setLearnerStatus(learner.id || learner._id, targetStatus, reason);
      flash.success(
        targetStatus === 'suspended'
          ? `${learner.name} has been suspended.`
          : `${learner.name}'s account has been reactivated.`
      );
      setStatusModal({ open: false, learner: null, targetStatus: 'suspended', reason: '', loading: false });
      loadLearners();
    } catch (err) {
      flash.error(toErrorMessage(err) || 'Failed to update account status.');
      setStatusModal((prev) => ({ ...prev, loading: false }));
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Page Header with Title and Professional Description */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Learners</h1>
          <p className="mt-1 text-[13.5px] text-ink-500">
            Monitor registered learner profiles, course access authorizations, progress, assignments, and payments.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSyncModal((prev) => ({
                ...prev,
                open: true,
                error: '',
                result: null,
              }));
              if (!syncModal.connectionInfo) {
                handleTestConnection();
              }
              loadSyncFailures();
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 shadow-sm transition hover:bg-emerald-100 hover:border-emerald-400"
            title="Synchronize learner onboarding profiles to Google Sheets"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
            Sync to Google Sheets
          </button>
          <button
            type="button"
            onClick={loadLearners}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-sm transition hover:bg-ink-50 hover:text-ink-900 disabled:opacity-50"
            title="Refresh learner list"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-primary-600' : 'text-ink-500'}`} />
            Refresh
          </button>
        </div>
      </div>

      {flash.node}
      <Alert tone="error">{error}</Alert>

      {/* Registered Learners Detailed Breakdown Categories */}
      {viewMode === 'registered' && (
        <section className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-ink-900">Registered Learners Breakdown</h2>
              <p className="text-xs text-ink-500">
                Inspect all registered LMS accounts by confirmed program enrolment and suspension state.
              </p>
            </div>
            <span className="text-xs font-medium text-ink-500 tabular-nums">
              Total Registered: <strong className="text-ink-900">{overviewSummary?.learners?.total ?? totals.total}</strong>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => selectRegisteredCategory('all')}
              className={`rounded-xl border p-3 text-left transition ${
                !filters.enrolment && !filters.status
                  ? 'border-primary-500 bg-primary-50/70 ring-1 ring-primary-500/20'
                  : 'border-ink-200 bg-white hover:border-ink-300'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">All Registered</span>
              <p className="mt-1 text-xl font-bold tabular-nums text-ink-900">
                {overviewSummary?.learners?.total ?? totals.total}
              </p>
              <p className="text-[11px] text-ink-500">All non-deleted LMS accounts</p>
            </button>

            <button
              type="button"
              onClick={() => selectRegisteredCategory('enrolled')}
              className={`rounded-xl border p-3 text-left transition ${
                filters.enrolment === 'enrolled'
                  ? 'border-primary-500 bg-primary-50/70 ring-1 ring-primary-500/20'
                  : 'border-ink-200 bg-white hover:border-ink-300'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-primary-700">
                A. Program Enrolled
              </span>
              <p className="mt-1 text-xl font-bold tabular-nums text-primary-700">
                {overviewSummary?.learners?.enrolled ?? overviewSummary?.enrolments?.totalLearners ?? totals.enrolled}
              </p>
              <p className="text-[11px] text-ink-500">Confirmed program enrolment</p>
            </button>

            <button
              type="button"
              onClick={() => selectRegisteredCategory('not_enrolled')}
              className={`rounded-xl border p-3 text-left transition ${
                filters.enrolment === 'not_enrolled'
                  ? 'border-primary-500 bg-primary-50/70 ring-1 ring-primary-500/20'
                  : 'border-ink-200 bg-white hover:border-ink-300'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-600">
                B. Not Enrolled in Any Program
              </span>
              <p className="mt-1 text-xl font-bold tabular-nums text-ink-900">
                {overviewSummary?.learners?.notEnrolled ?? 0}
              </p>
              <p className="text-[11px] text-ink-500">Registered only, no program yet</p>
            </button>

            <button
              type="button"
              onClick={() => selectRegisteredCategory('suspended')}
              className={`rounded-xl border p-3 text-left transition ${
                filters.status === 'suspended'
                  ? 'border-red-500 bg-red-50/60 ring-1 ring-red-500/20'
                  : 'border-ink-200 bg-white hover:border-ink-300'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-red-700">
                C. Suspended Learners
              </span>
              <p className="mt-1 text-xl font-bold tabular-nums text-red-600">
                {overviewSummary?.learners?.suspended ?? totals.suspended}
              </p>
              <p className="text-[11px] text-ink-500">Enrolment status kept separately</p>
            </button>
          </div>
        </section>
      )}

      {/* Active Dashboard Card Filter Context Banner */}
      {viewMode !== 'registered' && filters.enrolment && ENROLMENT_LABELS[filters.enrolment] && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-200 bg-primary-50/60 px-4 py-3 text-xs">
          <div>
            <p className="font-semibold text-primary-900">
              {ENROLMENT_LABELS[filters.enrolment].title}
            </p>
            <p className="mt-0.5 text-primary-800/80">
              {ENROLMENT_LABELS[filters.enrolment].description}
            </p>
          </div>
          <Link
            to="/admin/learners?view=registered"
            className="shrink-0 rounded-lg border border-primary-200 bg-white px-3 py-1.5 font-semibold text-primary-700 transition hover:bg-primary-50"
          >
            View Registered Breakdown
          </Link>
        </div>
      )}

      {/* 2. Dynamic Real-Data Statistics Header */}
      <section className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        {/* Total Learners */}
        <div className="rounded-xl border border-ink-100 bg-white p-4 shadow-sm transition hover:border-primary-200">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-500">Total Learners</span>
            <span className="rounded-lg bg-primary-50 p-1.5 text-primary-600">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-ink-900">{totals.total}</p>
          <p className="mt-1 text-[11px] text-ink-400">
            {hasAnyFilter ? 'Matching current filters' : 'Registered on LMS'}
          </p>
        </div>

        {/* Active Learners */}
        <div className="rounded-xl border border-ink-100 bg-white p-4 shadow-sm transition hover:border-emerald-200">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-500">Active Accounts</span>
            <span className="rounded-lg bg-emerald-50 p-1.5 text-emerald-600">
              <UserCheck className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-600">{totals.active}</p>
          <p className="mt-1 text-[11px] text-emerald-700/80">Regular access allowed</p>
        </div>

        {/* Suspended Learners */}
        <div className="rounded-xl border border-ink-100 bg-white p-4 shadow-sm transition hover:border-red-200">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-500">Suspended</span>
            <span className="rounded-lg bg-red-50 p-1.5 text-red-600">
              <UserX className="h-4 w-4" />
            </span>
          </div>
          <p className={`mt-2 text-2xl font-bold tabular-nums ${totals.suspended > 0 ? 'text-red-600' : 'text-ink-900'}`}>
            {totals.suspended}
          </p>
          <p className="mt-1 text-[11px] text-ink-400">
            {totals.suspended > 0 ? 'Sign-in currently blocked' : 'Zero suspended accounts'}
          </p>
        </div>

        {/* Course Access */}
        <div className="rounded-xl border border-ink-100 bg-white p-4 shadow-sm transition hover:border-primary-200">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-500">Course Access</span>
            <span className="rounded-lg bg-blue-50 p-1.5 text-blue-600">
              <GraduationCap className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-primary-700">{totals.enrolled}</p>
          <p className="mt-1 text-[11px] text-ink-400">Authorized or enrolled</p>
        </div>

        {/* Payment Pending */}
        <div className="col-span-2 rounded-xl border border-ink-100 bg-white p-4 shadow-sm transition hover:border-amber-200 sm:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-ink-500">Payment Pending</span>
            <span className="rounded-lg bg-amber-50 p-1.5 text-amber-600">
              <CreditCard className="h-4 w-4" />
            </span>
          </div>
          <p className={`mt-2 text-2xl font-bold tabular-nums ${totals.paymentPending > 0 ? 'text-amber-600' : 'text-ink-900'}`}>
            {totals.paymentPending}
          </p>
          <p className="mt-1 text-[11px] text-ink-400">
            {totals.paymentPending > 0 ? 'Requires admin verification' : 'All payments settled'}
          </p>
        </div>
      </section>

      {/* 3. Search and Multi-Filter Controls */}
      <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4">
          {/* Top Search Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <input
                type="search"
                className="w-full rounded-xl border border-ink-200 bg-ink-50/40 py-2.5 pl-10 pr-9 text-sm text-ink-900 placeholder:text-ink-400 transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                placeholder="Search learners by name, email, phone, college, or organization..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-600"
                  aria-label="Clear search input"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 hover:text-ink-900"
              >
                <RotateCcw className="h-3.5 w-3.5 text-ink-400" />
                Reset Filters
              </button>
            )}
          </div>

          {/* Filter Dropdowns Grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-4 xl:grid-cols-8">
            {/* Work Status Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Work Status
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.workStatus}
                onChange={(e) => setFilter('workStatus', e.target.value)}
              >
                <option value="">All Work Statuses</option>
                {WORK_STATUS_FILTER_OPTIONS.map((ws) => (
                  <option key={ws} value={ws}>
                    {ws}
                  </option>
                ))}
              </select>
            </div>

            {/* Program Enrolment Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Program Enrolment
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.enrolment}
                onChange={(e) => setFilter('enrolment', e.target.value)}
              >
                <option value="">All Enrolment States</option>
                {ENROLMENT_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Account Status Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Account Status
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.status}
                onChange={(e) => setFilter('status', e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="suspended">Suspended Only</option>
              </select>
            </div>

            {/* Payment Status Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Payment Status
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.payment}
                onChange={(e) => setFilter('payment', e.target.value)}
              >
                <option value="">All Payments</option>
                <option value="paid">Has Paid</option>
                <option value="pending">Pending Payment</option>
                <option value="failed">Failed Payment</option>
                <option value="none">No Payments</option>
              </select>
            </div>

            {/* Course Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Course
              </label>
              <select
                className="h-10 w-full truncate rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.courseId}
                onChange={(e) => setFilter('courseId', e.target.value)}
              >
                <option value="">All Courses</option>
                {courses.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            {/* Access Type Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Access Type
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.access}
                onChange={(e) => setFilter('access', e.target.value)}
              >
                <option value="">All Access Types</option>
                {ACCESS_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Progress Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Progress
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.progress}
                onChange={(e) => setFilter('progress', e.target.value)}
              >
                <option value="">All Progress</option>
                {PROGRESS_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Tasks Filter */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
                Tasks
              </label>
              <select
                className="h-10 w-full rounded-xl border border-ink-200 bg-white px-3 text-[13px] text-ink-800 transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                value={filters.tasks}
                onChange={(e) => setFilter('tasks', e.target.value)}
              >
                <option value="">All Task States</option>
                {TASK_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Learner Table Container (Desktop / Tablet) */}
      <div className="rounded-2xl border border-ink-100 bg-white shadow-sm overflow-hidden">
        {/* Table Header Summary */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-3.5 bg-ink-50/40">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-ink-900">
              Learner Records
            </span>
            <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-medium text-ink-600 tabular-nums">
              {learners.length}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-ink-500">
            <span>Rows per page:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs font-medium text-ink-800 focus:outline-none"
            >
              {PAGE_SIZE_OPTIONS.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <LoadingRow label="Loading registered learners..." />
        ) : learners.length === 0 ? (
          <EmptyRow
            icon={Users}
            title={hasAnyFilter ? 'No learners match these filter criteria' : 'No learners registered yet'}
            description={
              hasAnyFilter
                ? 'Try adjusting your search terms or clearing one or more active filters.'
                : 'New student registrations will immediately appear in this table.'
            }
            action={
              hasAnyFilter ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-700"
                >
                  Clear All Filters
                </button>
              ) : null
            }
          />
        ) : (
          <>
            {/* Desktop & Tablet Table */}
            <div className="hidden sm:block overflow-x-auto scrollbar-slim">
              <table className="w-full text-left text-sm border-collapse min-w-[72rem]">
                <thead>
                  <tr className="border-b border-ink-100 bg-ink-50/60 text-[11.5px] font-semibold uppercase tracking-wider text-ink-500">
                    <th scope="col" className="py-3 pl-6 pr-4 min-w-[13.5rem]">
                      Learner
                    </th>
                    <th scope="col" className="py-3 px-4 min-w-[12.5rem]">
                      Contact
                    </th>
                    <th scope="col" className="py-3 px-4 min-w-[11rem]">
                      Program &amp; Access
                    </th>
                    <th scope="col" className="py-3 px-4 min-w-[9.5rem]">
                      Progress
                    </th>
                    <th scope="col" className="py-3 px-4 min-w-[8.5rem]">
                      Tasks
                    </th>
                    <th scope="col" className="py-3 px-4 min-w-[8.5rem]">
                      Payments
                    </th>
                    <th scope="col" className="py-3 px-4 min-w-[7rem]">
                      Joined
                    </th>
                    <th scope="col" className="py-3 pl-4 pr-6 text-right min-w-[6.5rem]">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {paginatedLearners.map((learner) => {
                    const isSuspended = learner.status === 'suspended';
                    const hasTasks = (learner.tasksAssigned || 0) > 0;
                    const hasPayments =
                      (learner.paidCount || 0) > 0 ||
                      (learner.pendingPayments || 0) > 0 ||
                      (learner.failedPayments || 0) > 0;

                    return (
                      <tr
                        key={learner.id || learner._id}
                        className="group transition-colors hover:bg-slate-50/70"
                      >
                        {/* 1. Learner Column */}
                        <td className="py-3.5 pl-6 pr-4">
                          <div className="flex items-center gap-3">
                            <Initials name={learner.name} size="md" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <Link
                                  to={`/admin/learners/${learner.id || learner._id}`}
                                  className="truncate font-semibold text-ink-900 group-hover:text-primary-700 transition"
                                >
                                  {learner.name}
                                </Link>
                                {isSuspended ? (
                                  <Pill tone="red">Suspended</Pill>
                                ) : (
                                  <Pill tone="green">Active</Pill>
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] text-ink-400">
                                {learner.lastActiveAt
                                  ? `Active ${timeAgo(learner.lastActiveAt)}`
                                  : 'No activity yet'}
                              </p>
                              {learner.workStatus && (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-600">
                                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">
                                    {learner.workStatus}
                                  </span>
                                  {learner.workStatus === 'Student' && learner.collegeName && (
                                    <span className="truncate max-w-[11rem]" title={[learner.collegeName, learner.department, learner.yearOfStudy].filter(Boolean).join(' · ')}>
                                      {[learner.collegeName, learner.department, learner.yearOfStudy].filter(Boolean).join(' · ')}
                                    </span>
                                  )}
                                  {(learner.workStatus === 'Working' || learner.workStatus === 'Professional') &&
                                    (learner.organizationName || learner.designation) && (
                                      <span className="truncate max-w-[11rem]" title={[learner.designation, learner.organizationName].filter(Boolean).join(' @ ')}>
                                        {[learner.designation, learner.organizationName].filter(Boolean).join(' @ ')}
                                      </span>
                                    )}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 2. Contact Column */}
                        <td className="py-3.5 px-4">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 group/email">
                              <span
                                className="truncate text-[13px] text-ink-800 max-w-[11.5rem]"
                                title={learner.email}
                              >
                                {learner.email}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(learner.email, learner.id || learner._id)}
                                className="opacity-0 group-hover/email:opacity-100 p-0.5 text-ink-400 hover:text-ink-600 transition"
                                title="Copy email address"
                              >
                                {copiedId === (learner.id || learner._id) ? (
                                  <Check className="h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-ink-500">
                              {learner.phone ? (
                                <span className="inline-flex items-center gap-1">
                                  <Phone className="h-2.5 w-2.5 opacity-60" />
                                  {learner.phone}
                                </span>
                              ) : (
                                <span className="text-ink-400 italic">No phone</span>
                              )}
                            </p>
                            {learner.googleSheetsSyncStatus === 'synced' ? (
                              <p
                                className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-600"
                                title={learner.googleSheetsSyncedAt ? `Last synced at ${formatDate(learner.googleSheetsSyncedAt, true)}` : ''}
                              >
                                <Check className="h-2.5 w-2.5" />
                                <span>
                                  Synced (Row {learner.googleSheetsRowIndex || '—'})
                                  {learner.googleSheetsSyncedAt ? ` · ${formatDate(learner.googleSheetsSyncedAt, true)}` : ''}
                                </span>
                              </p>
                            ) : learner.googleSheetsSyncStatus === 'failed' ? (
                              <p className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-red-600" title={learner.googleSheetsSyncError}>
                                <AlertCircle className="h-2.5 w-2.5" />
                                <span>Sync Failed</span>
                              </p>
                            ) : null}
                            {learner.activation?.sheetsVerificationStatus === 'verified' ? (
                              <p className="mt-0.5 text-[10.5px] font-medium text-emerald-700">
                                Sheets Verified ·{' '}
                                {learner.programEnrolment?.hasLiveAccess
                                  ? learner.programEnrolment?.activationMethodLabel || 'Active'
                                  : learner.activation?.pinNotificationSentAt
                                    ? 'PIN Sent'
                                    : 'Authorized'}
                              </p>
                            ) : learner.activation?.sheetsVerificationStatus === 'failed' ? (
                              <p className="mt-0.5 text-[10.5px] font-medium text-red-600" title={learner.activation?.sheetsVerificationError}>
                                Verification Failed
                              </p>
                            ) : null}
                          </div>
                        </td>

                        {/* 3. Program & Access Column */}
                        <td className="py-3.5 px-4">
                          {(() => {
                            const pe = learner.programEnrolment;
                            const isEnrolled = pe ? pe.isProgramEnrolled : Boolean(learner.fullAccess || (learner.courseCount || 0) > 0);
                            const hasLive = pe ? Boolean(pe.hasLiveAccess) : Boolean(learner.fullAccess || (learner.courseCount || 0) > 0);
                            const accessStatus = pe?.lmsAccessStatus || (isSuspended ? 'Suspended' : isEnrolled ? 'Active' : 'Not Enrolled');
                            const enrolLabel = pe?.programEnrolmentLabel || (isEnrolled ? (pe?.categoryLabel ? `${pe.categoryLabel} – Enrolled` : 'Program Enrolled') : 'Not Enrolled');
                            const activationMethodLabel =
                              pe?.activationMethodLabel ||
                              (hasLive ? 'Active' : accessStatus === 'Pending Activation' ? 'PIN Pending' : '');
                            const accessLabel =
                              pe?.lmsAccessLabel ||
                              (isSuspended
                                ? 'LMS Access: Suspended'
                                : accessStatus === 'Active'
                                  ? 'LMS Access: Active'
                                  : accessStatus === 'Pending Activation'
                                    ? 'LMS Access: Awaiting Activation'
                                    : 'Not Enrolled');
                            const progLabel = pe?.programName || learner.activation?.packageName || (learner.fullAccess ? 'Full LMS Access' : '');
                            const accessTone =
                              accessStatus === 'Active'
                                ? 'green'
                                : accessStatus === 'Pending Activation'
                                  ? 'amber'
                                  : accessStatus === 'Suspended'
                                    ? 'red'
                                    : 'slate';
                            const methodTone =
                              hasLive
                                ? 'blue'
                                : accessStatus === 'Pending Activation'
                                  ? 'amber'
                                  : 'slate';
                            return (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  <Pill tone={isEnrolled ? 'blue' : 'slate'}>{enrolLabel}</Pill>
                                  {isEnrolled && activationMethodLabel ? (
                                    <Pill tone={methodTone}>Activation: {activationMethodLabel}</Pill>
                                  ) : null}
                                  {isEnrolled || isSuspended ? (
                                    <Pill tone={accessTone}>
                                      {isSuspended ? 'LMS Access: Suspended' : accessLabel}
                                    </Pill>
                                  ) : null}
                                </div>
                                {progLabel && (
                                  <p className="text-[11.5px] font-semibold text-ink-800 truncate max-w-[12rem]" title={progLabel}>
                                    {progLabel}
                                  </p>
                                )}
                                <p className="text-[11px] text-ink-500">
                                  {pe?.enrolledAt ? `Enrolled ${formatDate(pe.enrolledAt)}` : ''}
                                  {pe?.enrolledAt && !learner.fullAccess ? ' · ' : ''}
                                  {learner.fullAccess
                                    ? 'Full Access'
                                    : `${learner.courseCount || 0} course${(learner.courseCount || 0) === 1 ? '' : 's'}`}
                                  {(learner.materialCount || 0) > 0
                                    ? ` + ${learner.materialCount} material${learner.materialCount === 1 ? '' : 's'}`
                                    : ''}
                                </p>
                              </div>
                            );
                          })()}
                        </td>

                        {/* 4. Learning Progress Column */}
                        <td className="py-3.5 px-4">
                          {learner.progressState === 'not_enrolled' ? (
                            <span className="text-xs text-ink-400">—</span>
                          ) : (
                            <div className="w-full max-w-[8.5rem]">
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-[11px] font-semibold tabular-nums text-primary-700">
                                  {learner.progressPercent || 0}%
                                </span>
                                <span className="text-[10px] text-ink-400">
                                  {learner.completedLessons || 0}/{learner.totalLessons || 0} lessons
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-100">
                                <div
                                  className="h-full rounded-full bg-primary-600 transition-all duration-300"
                                  style={{ width: `${Math.min(100, learner.progressPercent || 0)}%` }}
                                />
                              </div>
                              {(learner.coursesCompleted || 0) > 0 ? (
                                <p className="mt-1 text-[10.5px] font-medium text-emerald-600">
                                  ✓ {learner.coursesCompleted} course completed
                                </p>
                              ) : learner.programEnrolment?.lmsAccessStatus === 'Pending Activation' && (learner.progressPercent || 0) === 0 ? (
                                <p className="mt-1 text-[10px] font-medium text-amber-700">
                                  {learner.programEnrolment?.activationMethodLabel || 'Awaiting Activation'}
                                </p>
                              ) : null}
                            </div>
                          )}
                        </td>

                        {/* 5. Tasks Column */}
                        <td className="py-3.5 px-4">
                          {hasTasks ? (
                            <div className="flex flex-col gap-1 items-start">
                              <span className="text-xs font-medium tabular-nums text-ink-800">
                                {learner.tasksSubmitted || 0}/{learner.tasksAssigned} submitted
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {(learner.tasksOverdue || 0) > 0 && (
                                  <Pill tone="red">{learner.tasksOverdue} overdue</Pill>
                                )}
                                {(learner.awaitingReview || 0) > 0 && (
                                  <Pill tone="blue">{learner.awaitingReview} review</Pill>
                                )}
                                {(learner.needsRevision || 0) > 0 && (
                                  <Pill tone="amber">{learner.needsRevision} revision</Pill>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-ink-400">
                              {learner.submissionCount
                                ? `${learner.submissionCount} submitted`
                                : 'No tasks'}
                            </span>
                          )}
                        </td>

                        {/* 6. Payments Column */}
                        <td className="py-3.5 px-4">
                          {hasPayments ? (
                            <div className="flex flex-col gap-1 items-start">
                              {(learner.paidTotal || 0) > 0 && (
                                <Pill tone="green">{formatMoney(learner.paidTotal)} paid</Pill>
                              )}
                              {(learner.pendingPayments || 0) > 0 && (
                                <Pill tone="amber">{learner.pendingPayments} pending</Pill>
                              )}
                              {(learner.failedPayments || 0) > 0 && (
                                <Pill tone="red">{learner.failedPayments} failed</Pill>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-ink-400">—</span>
                          )}
                        </td>

                        {/* 7. Joined Column */}
                        <td className="py-3.5 px-4 whitespace-nowrap text-[12.5px] text-ink-600">
                          {formatDate(learner.createdAt)}
                        </td>

                        {/* 8. Actions Column (Strictly NO Remove User) */}
                        <td className="py-3.5 pl-4 pr-6 text-right">
                          <div className="relative inline-block text-left" ref={openActionId === (learner.id || learner._id) ? actionMenuRef : null}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenActionId(
                                  openActionId === (learner.id || learner._id)
                                    ? null
                                    : (learner.id || learner._id)
                                );
                              }}
                              className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700 transition"
                              title="Learner management actions"
                              aria-label="Learner actions"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>

                            {/* Dropdown Menu */}
                            {openActionId === (learner.id || learner._id) && (
                              <div className="absolute right-0 z-30 mt-1 w-52 rounded-xl border border-ink-100 bg-white py-1.5 shadow-xl ring-1 ring-black/5 animate-in fade-in zoom-in-95">
                                <Link
                                  to={`/admin/learners/${learner.id || learner._id}`}
                                  className="flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-ink-700 hover:bg-ink-50 hover:text-primary-700 transition"
                                  onClick={() => setOpenActionId(null)}
                                >
                                  <ExternalLink className="h-3.5 w-3.5 text-ink-400" />
                                  View Full Profile
                                </Link>

                                <Link
                                  to={`/admin/learners/${learner.id || learner._id}#activation`}
                                  className="flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-ink-700 hover:bg-ink-50 hover:text-primary-700 transition"
                                  onClick={() => setOpenActionId(null)}
                                >
                                  <ShieldCheck className="h-3.5 w-3.5 text-primary-600" />
                                  Manage Activation
                                </Link>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionId(null);
                                    handleSingleLearnerSync(learner);
                                  }}
                                  disabled={rowSyncingId === (learner.id || learner._id)}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-emerald-700 hover:bg-emerald-50 transition"
                                >
                                  <FileSpreadsheet className={`h-3.5 w-3.5 text-emerald-600 ${rowSyncingId === (learner.id || learner._id) ? 'animate-spin' : ''}`} />
                                  {rowSyncingId === (learner.id || learner._id) ? 'Syncing...' : 'Sync Now (Sheets)'}
                                </button>

                                <div className="my-1 border-t border-ink-100" />

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionId(null);
                                    setStatusModal({
                                      open: true,
                                      learner,
                                      targetStatus: isSuspended ? 'active' : 'suspended',
                                      reason: '',
                                      loading: false,
                                    });
                                  }}
                                  className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium transition ${
                                    isSuspended
                                      ? 'text-emerald-700 hover:bg-emerald-50'
                                      : 'text-amber-700 hover:bg-amber-50'
                                  }`}
                                >
                                  {isSuspended ? (
                                    <>
                                      <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                                      Reactivate Account
                                    </>
                                  ) : (
                                    <>
                                      <UserX className="h-3.5 w-3.5 text-amber-600" />
                                      Suspend Account
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionId(null);
                                    setDeleteModal({
                                      open: true,
                                      learner,
                                      confirmationInput: '',
                                      loading: false,
                                    });
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-red-600 hover:bg-red-50 transition border-t border-ink-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                  Delete Account
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Cards View (< sm) */}
            <div className="sm:hidden divide-y divide-ink-100">
              {paginatedLearners.map((learner) => {
                const isSuspended = learner.status === 'suspended';
                return (
                  <div key={learner.id || learner._id} className="p-4 space-y-3.5 bg-white">
                    {/* Header: Avatar, Name, Status, Joined */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <Initials name={learner.name} size="md" />
                        <div>
                          <Link
                            to={`/admin/learners/${learner.id || learner._id}`}
                            className="font-semibold text-ink-900 hover:text-primary-600"
                          >
                            {learner.name}
                          </Link>
                          <p className="text-[11px] text-ink-400">
                            Joined {formatDate(learner.createdAt)}
                          </p>
                        </div>
                      </div>
                      {isSuspended ? (
                        <Pill tone="red">Suspended</Pill>
                      ) : (
                        <Pill tone="green">Active</Pill>
                      )}
                    </div>

                    {/* Contact Details */}
                    <div className="rounded-xl bg-ink-50/60 p-2.5 text-xs text-ink-700 space-y-1">
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="h-3.5 w-3.5 text-ink-400 shrink-0" />
                        <span className="truncate">{learner.email}</span>
                      </div>
                      {learner.phone && (
                        <div className="flex items-center gap-2">
                          <Phone className="h-3.5 w-3.5 text-ink-400 shrink-0" />
                          <span>{learner.phone}</span>
                        </div>
                      )}
                      {learner.workStatus && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">
                            {learner.workStatus}
                          </span>
                          {learner.workStatus === 'Student' && (learner.collegeName || learner.department) && (
                            <span className="text-ink-600">
                              {[learner.collegeName, learner.department, learner.yearOfStudy].filter(Boolean).join(' · ')}
                            </span>
                          )}
                          {(learner.workStatus === 'Working' || learner.workStatus === 'Professional') &&
                            (learner.organizationName || learner.designation) && (
                              <span className="text-ink-600">
                                {[learner.designation, learner.organizationName].filter(Boolean).join(' @ ')}
                              </span>
                            )}
                        </div>
                      )}
                    </div>

                    {/* Courses & Program Enrolment */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl border border-ink-100 p-2.5">
                        <span className="text-[11px] font-medium text-ink-500">Program &amp; Access</span>
                        <p className="mt-1 font-semibold text-ink-900 truncate">
                          {learner.programEnrolment?.programEnrolmentLabel ||
                            (learner.fullAccess ? 'Full LMS Access' : learner.programEnrolment?.lmsAccessStatus || 'Not Enrolled')}
                        </p>
                        {learner.programEnrolment?.programName && (
                          <p className="text-[11px] font-medium text-ink-700 truncate">
                            {learner.programEnrolment.programName}
                          </p>
                        )}
                        {learner.programEnrolment?.activationMethodLabel && (
                          <p className="mt-0.5 text-[11px] text-ink-600 truncate">
                            Activation: {learner.programEnrolment.activationMethodLabel}
                          </p>
                        )}
                        <p className="mt-0.5 text-[11px] text-ink-500">
                          {learner.programEnrolment?.lmsAccessLabel ||
                            learner.programEnrolment?.lmsAccessStatus ||
                            'Not Enrolled'}{' '}
                          ·{' '}
                          {learner.fullAccess
                            ? 'Full Access'
                            : `${learner.courseCount || 0} course${(learner.courseCount || 0) === 1 ? '' : 's'}`}
                        </p>
                      </div>

                      <div className="rounded-xl border border-ink-100 p-2.5">
                        <span className="text-[11px] font-medium text-ink-500">Progress</span>
                        <p className="mt-1 font-semibold text-primary-700 tabular-nums">
                          {learner.progressPercent || 0}% ({learner.completedLessons || 0}/{learner.totalLessons || 0})
                        </p>
                      </div>
                    </div>

                    {/* Status Badges (Tasks & Payments) */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {(learner.paidTotal || 0) > 0 && (
                        <Pill tone="green">{formatMoney(learner.paidTotal)} paid</Pill>
                      )}
                      {(learner.pendingPayments || 0) > 0 && (
                        <Pill tone="amber">{learner.pendingPayments} payment pending</Pill>
                      )}
                      {(learner.tasksOverdue || 0) > 0 && (
                        <Pill tone="red">{learner.tasksOverdue} overdue</Pill>
                      )}
                    </div>

                    {/* Mobile Action Buttons (NO Remove User) */}
                    <div className="flex items-center gap-2 pt-2 border-t border-ink-100">
                      <Link
                        to={`/admin/learners/${learner.id || learner._id}`}
                        className="flex-1 text-center rounded-lg border border-ink-200 bg-white py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-50"
                      >
                        View Profile
                      </Link>
                      <Link
                        to={`/admin/learners/${learner.id || learner._id}#activation`}
                        className="flex-1 text-center rounded-lg bg-primary-50 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-100"
                      >
                        Activation
                      </Link>
                      <button
                        type="button"
                        onClick={() =>
                          setStatusModal({
                            open: true,
                            learner,
                            targetStatus: isSuspended ? 'active' : 'suspended',
                            reason: '',
                            loading: false,
                          })
                        }
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                          isSuspended
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                        }`}
                      >
                        {isSuspended ? 'Activate' : 'Suspend'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteModal({
                            open: true,
                            learner,
                            confirmationInput: '',
                            loading: false,
                          })
                        }
                        className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 transition"
                        title="Delete Account"
                        aria-label={`Delete ${learner.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 5. Pagination Controls Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-ink-100 px-5 py-3.5 bg-ink-50/40">
              <p className="text-xs text-ink-500">
                Showing{' '}
                <span className="font-semibold text-ink-800">
                  {learners.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}
                </span>{' '}
                to{' '}
                <span className="font-semibold text-ink-800">
                  {Math.min(currentPage * pageSize, learners.length)}
                </span>{' '}
                of <span className="font-semibold text-ink-800">{learners.length}</span> learners
              </p>

              {totalPages > 1 && (
                <div className="flex items-center gap-1.5 self-end sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 transition hover:bg-ink-50 disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>

                  <div className="flex items-center gap-1 px-1 text-xs font-medium text-ink-700">
                    <span>
                      Page {currentPage} of {totalPages}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 transition hover:bg-ink-50 disabled:opacity-40"
                    aria-label="Next page"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* 6. Account Status Suspension / Reactivation Modal */}
      <Modal
        open={statusModal.open}
        onClose={() =>
          !statusModal.loading &&
          setStatusModal({ open: false, learner: null, targetStatus: 'suspended', reason: '', loading: false })
        }
        title={
          statusModal.targetStatus === 'suspended'
            ? `Suspend ${statusModal.learner?.name || 'Learner'}?`
            : `Reactivate ${statusModal.learner?.name || 'Learner'}?`
        }
        description={
          statusModal.targetStatus === 'suspended'
            ? 'Suspended learners are immediately signed out and blocked from logging into the platform until reactivated.'
            : 'Reactivating this learner will restore their access to authorized courses and allow platform login.'
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={statusModal.loading}
              onClick={() =>
                setStatusModal({ open: false, learner: null, targetStatus: 'suspended', reason: '', loading: false })
              }
              className="rounded-xl border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={statusModal.loading}
              onClick={handleStatusToggle}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition disabled:opacity-50 ${
                statusModal.targetStatus === 'suspended'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {statusModal.loading
                ? 'Processing...'
                : statusModal.targetStatus === 'suspended'
                ? 'Confirm Suspension'
                : 'Confirm Reactivation'}
            </button>
          </div>
        }
      >
        <div className="space-y-4 py-2">
          {statusModal.targetStatus === 'suspended' && (
            <div>
              <label
                htmlFor="suspension-reason"
                className="block text-xs font-semibold text-ink-700 mb-1"
              >
                Suspension Reason (Optional)
              </label>
              <textarea
                id="suspension-reason"
                rows={3}
                value={statusModal.reason}
                onChange={(e) =>
                  setStatusModal((prev) => ({ ...prev, reason: e.target.value }))
                }
                placeholder="Provide context for suspending this learner account..."
                className="w-full rounded-xl border border-ink-200 bg-white p-3 text-xs text-ink-800 placeholder:text-ink-400 transition focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20"
              />
            </div>
          )}

          <div className="rounded-xl bg-ink-50/70 p-3 text-xs text-ink-600">
            <p>
              <strong>Learner:</strong> {statusModal.learner?.name} ({statusModal.learner?.email})
            </p>
            <p className="mt-1">
              <strong>Current Status:</strong>{' '}
              <span className="capitalize">{statusModal.learner?.status || 'active'}</span>
            </p>
          </div>
        </div>
      </Modal>

      {/* 7. Delete Account Confirmation Modal */}
      <Modal
        open={deleteModal.open}
        onClose={() =>
          !deleteModal.loading &&
          setDeleteModal({ open: false, learner: null, confirmationInput: '', loading: false })
        }
        title="Delete Learner Account?"
        description="Deleting an account is a serious, irreversible action. Please review the details below before confirming."
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={deleteModal.loading}
              onClick={() =>
                setDeleteModal({ open: false, learner: null, confirmationInput: '', loading: false })
              }
              className="rounded-xl border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteModal.loading || deleteModal.confirmationInput.trim() !== 'DELETE'}
              onClick={handleDeleteLearner}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-40"
            >
              {deleteModal.loading ? 'Deleting...' : 'Confirm Account Deletion'}
            </button>
          </div>
        }
      >
        <div className="space-y-4 py-2">
          <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 text-xs text-red-900 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-red-800">
              <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" />
              <span>Warning: Destructive Action</span>
            </div>
            <p>
              This will permanently revoke all course access and single-device bindings for{' '}
              <strong>{deleteModal.learner?.name}</strong> ({deleteModal.learner?.email}).
            </p>
            <p className="text-[11px] text-red-700">
              Legitimate financial transactions and payment records are preserved according to data-retention and audit compliance standards.
            </p>
          </div>

          <div className="rounded-xl bg-ink-50/70 p-3 text-xs text-ink-700 space-y-1">
            <p>
              <strong>Learner Name:</strong> {deleteModal.learner?.name}
            </p>
            <p>
              <strong>Email Address:</strong> {deleteModal.learner?.email}
            </p>
            {deleteModal.learner?.phone && (
              <p>
                <strong>Phone:</strong> {deleteModal.learner?.phone}
              </p>
            )}
            <p>
              <strong>Current Status:</strong>{' '}
              <span className="capitalize font-medium">{deleteModal.learner?.status || 'active'}</span>
            </p>
          </div>

          <div>
            <label htmlFor="confirm-delete-input" className="block text-xs font-semibold text-ink-800 mb-1">
              To confirm deletion, type <span className="font-mono text-red-600 font-bold">DELETE</span> below:
            </label>
            <input
              id="confirm-delete-input"
              type="text"
              value={deleteModal.confirmationInput}
              onChange={(e) =>
                setDeleteModal((prev) => ({ ...prev, confirmationInput: e.target.value }))
              }
              placeholder="Type DELETE to confirm"
              className="w-full rounded-xl border border-ink-200 bg-white p-2.5 text-xs text-ink-800 placeholder:text-ink-400 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20"
              autoComplete="off"
            />
          </div>
        </div>
      </Modal>

      {/* 8. Google Sheets Synchronization & Historical Migration Modal */}
      <Modal
        open={syncModal.open}
        onClose={() =>
          !syncModal.loading &&
          setSyncModal((prev) => ({ ...prev, open: false, error: '' }))
        }
        title="Google Sheets Onboarding Synchronization"
        description="Synchronize and migrate learner onboarding profile details into the official Google Sheets workbook."
        footer={
          <div className="flex items-center justify-between w-full">
            <button
              type="button"
              disabled={syncModal.testingConnection || syncModal.loading}
              onClick={handleTestConnection}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-600 hover:text-ink-900 transition"
            >
              <RotateCcw className={`h-3 w-3 ${syncModal.testingConnection ? 'animate-spin text-primary-600' : ''}`} />
              {syncModal.testingConnection ? 'Checking...' : 'Test Sheet Access'}
            </button>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={syncModal.loading}
                onClick={() => setSyncModal((prev) => ({ ...prev, open: false, error: '' }))}
                className="rounded-xl border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:opacity-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={syncModal.loading}
                onClick={handleFullReconcile}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                title="Run full two-sheet reconciliation across Onboarding, Vendor Checklist, and Signup tabs"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${syncModal.reconciling ? 'animate-spin' : ''}`} />
                {syncModal.reconciling ? 'Reconciling...' : 'Reconcile All'}
              </button>
              <button
                type="button"
                disabled={syncModal.loading}
                onClick={handleStartHistoricalSync}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {syncModal.loading ? (
                  <>
                    <RotateCcw className="h-3.5 w-3.5 animate-spin" />
                    Synchronizing...
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Sync Now
                  </>
                )}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4 py-1 text-xs">
          {/* Target Sheet Card */}
          <div className="rounded-xl border border-ink-150 bg-ink-50/50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink-800 flex items-center gap-1.5">
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                Target Spreadsheet
              </span>
              <a
                href="https://docs.google.com/spreadsheets/d/1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM/edit"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-700 hover:underline"
              >
                Open in Google Sheets
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11.5px] text-ink-600">
              <div>
                <span className="text-ink-400 block text-[10.5px]">Spreadsheet ID:</span>
                <span className="font-mono text-ink-900 break-all">1Lk7DjAxcAgfDKZ197vEkcyDXXbSgt1-2BOGDUBpggBM</span>
              </div>
              <div>
                <span className="text-ink-400 block text-[10.5px]">Target Sheet / Tab:</span>
                <span className="font-semibold text-emerald-700">LMS Onboarding Profile</span>
              </div>
            </div>

            {syncModal.connectionInfo && (
              <div className="pt-2 border-t border-ink-100 flex items-center justify-between text-[11px]">
                <span className="text-emerald-700 flex items-center gap-1 font-medium">
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Connected: &quot;{syncModal.connectionInfo.title || 'website data'}&quot;
                </span>
                <span className="text-ink-400">
                  Tabs: {syncModal.connectionInfo.sheets?.map((s) => s.title).join(', ')}
                </span>
              </div>
            )}
          </div>

          {/* Scope Selection */}
          <div className="space-y-2">
            <label className="block font-semibold text-ink-800">Migration & Sync Scope</label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label
                className={`flex cursor-pointer flex-col rounded-xl border p-3 transition ${
                  syncModal.scope === 'all'
                    ? 'border-emerald-500 bg-emerald-50/50 text-emerald-900 ring-1 ring-emerald-500'
                    : 'border-ink-200 bg-white hover:bg-ink-50 text-ink-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="syncScope"
                    checked={syncModal.scope === 'all'}
                    onChange={() => setSyncModal((prev) => ({ ...prev, scope: 'all' }))}
                    className="accent-emerald-600"
                  />
                  <span className="font-semibold text-xs">All Registered Learners</span>
                </div>
                <span className="mt-1 text-[11px] text-ink-500">
                  Migrates historical and current active learners.
                </span>
              </label>

              <label
                className={`flex cursor-pointer flex-col rounded-xl border p-3 transition ${
                  syncModal.scope === 'pending'
                    ? 'border-emerald-500 bg-emerald-50/50 text-emerald-900 ring-1 ring-emerald-500'
                    : 'border-ink-200 bg-white hover:bg-ink-50 text-ink-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="syncScope"
                    checked={syncModal.scope === 'pending'}
                    onChange={() => setSyncModal((prev) => ({ ...prev, scope: 'pending' }))}
                    className="accent-emerald-600"
                  />
                  <span className="font-semibold text-xs">Only Pending / Unsynced</span>
                </div>
                <span className="mt-1 text-[11px] text-ink-500">
                  Skips learners already marked as synced.
                </span>
              </label>

              <label
                className={`flex cursor-pointer flex-col rounded-xl border p-3 transition ${
                  syncModal.scope === 'completed'
                    ? 'border-emerald-500 bg-emerald-50/50 text-emerald-900 ring-1 ring-emerald-500'
                    : 'border-ink-200 bg-white hover:bg-ink-50 text-ink-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="syncScope"
                    checked={syncModal.scope === 'completed'}
                    onChange={() => setSyncModal((prev) => ({ ...prev, scope: 'completed' }))}
                    className="accent-emerald-600"
                  />
                  <span className="font-semibold text-xs">Only Completed Profiles</span>
                </div>
                <span className="mt-1 text-[11px] text-ink-500">
                  Only learners who submitted onboarding details.
                </span>
              </label>
            </div>
          </div>

          {/* Idempotent upsert note */}
          <div className="rounded-xl border border-blue-150 bg-blue-50/60 p-3 text-[11.5px] text-blue-900 flex items-start gap-2">
            <CheckCircle2 className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
            <p>
              <strong>Duplicate Prevention:</strong> The sync matches learners by unique User ID and Email Address. Existing sheet rows will be updated in place without duplicating records or disturbing other sheets.
            </p>
          </div>

          {/* Error display */}
          {syncModal.error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-[11.5px] text-red-800 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Sync Failure</p>
                <p className="mt-0.5 text-red-700">{syncModal.error}</p>
              </div>
            </div>
          )}

          {/* Sync Result Summary */}
          {syncModal.result && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between font-semibold text-emerald-900 text-xs">
                <span>Migration Completed Successfully</span>
                <span className="text-[11px] font-normal text-emerald-700">
                  Tab: {syncModal.result.sheet}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded-lg bg-white p-2 shadow-xs border border-emerald-100">
                  <span className="text-[10px] text-ink-400 uppercase tracking-wider block">Total</span>
                  <span className="text-base font-bold text-ink-900">{syncModal.result.processed || 0}</span>
                </div>
                <div className="rounded-lg bg-white p-2 shadow-xs border border-emerald-100">
                  <span className="text-[10px] text-emerald-600 uppercase tracking-wider block">Inserted</span>
                  <span className="text-base font-bold text-emerald-600">{syncModal.result.inserted || 0}</span>
                </div>
                <div className="rounded-lg bg-white p-2 shadow-xs border border-emerald-100">
                  <span className="text-[10px] text-blue-600 uppercase tracking-wider block">Updated</span>
                  <span className="text-base font-bold text-blue-600">{syncModal.result.updated || 0}</span>
                </div>
                <div className="rounded-lg bg-white p-2 shadow-xs border border-emerald-100">
                  <span className="text-[10px] text-ink-400 uppercase tracking-wider block">Failed</span>
                  <span className="text-base font-bold text-ink-600">{syncModal.result.failed || 0}</span>
                </div>
              </div>
            </div>
          )}

          {/* Recent Structured Sync Failures */}
          {syncModal.failures?.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-1.5 max-h-40 overflow-y-auto">
              <div className="flex items-center justify-between text-[11px] font-semibold text-amber-900">
                <span>Recent Sync Failure Logs ({syncModal.failures.length})</span>
                <button
                  type="button"
                  onClick={handleFullReconcile}
                  disabled={syncModal.loading}
                  className="text-amber-800 underline hover:text-amber-950 disabled:opacity-50"
                >
                  Retry Sync
                </button>
              </div>
              {syncModal.failures.slice(0, 5).map((f) => (
                <div key={f.id} className="text-[11px] text-amber-900 border-t border-amber-200/70 pt-1">
                  <span className="font-semibold">{f.email || f.learnerId || 'Batch'}</span> ·{' '}
                  <span className="text-amber-700">{f.sourceRecord} ({f.failedField})</span>: {f.errorReason}
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
