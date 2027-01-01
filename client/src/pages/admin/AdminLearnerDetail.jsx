
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  GraduationCap,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  PauseCircle,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import {
  deleteLearner,
  enrolLearner,
  getAllResources,
  getCourses,
  getLearner,
  reactivateCourseAccess,
  resetUserPassword,
  setLearnerFullAccess,
  setLearnerFullLmsCouponApproval,
  setLearnerMaterials,
  setLearnerStatus,
  suspendCourseAccess,
  syncLearnerToSheets,
  toErrorMessage,
  unenrolLearner,
  updateLearnerProfile,
} from '../../api/client';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Button from '../../components/common/Button.jsx';
import Modal from '../../components/common/Modal.jsx';
import AdminLearnerActivation from '../../components/admin/AdminLearnerActivation.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  AccountStatus,
  AdminTabs,
  Alert,
  EmptyRow,
  Initials,
  LoadingRow,
  Panel,
  PaymentStatus,
  Pill,
  ProgressMeter,
  StatTile,
  Toggle,
  formatDate,
  formatMethod,
  formatMoney,
  timeAgo,
  useFlash,
} from '../../components/admin/ui.jsx';

const SUBMISSION_STATUS = {
  submitted: { label: 'Submitted', tone: 'blue' },
  under_review: { label: 'Under review', tone: 'blue' },
  accepted: { label: 'Completed', tone: 'green' },
  needs_revision: { label: 'Needs changes', tone: 'amber' },
};

const SOURCE_LABEL = {
  razorpay: 'Razorpay Payment',
  payment: 'Razorpay Payment',
  free: 'Free course',
  manual: 'Manual Admin Authorization',
  complimentary: 'Complimentary Access',
  bulk: 'Bulk Enrollment',
  full: 'Full Access',
};

/** One learner's full record, and the Super Admin actions on it. */
export default function AdminLearnerDetail() {
  const { id } = useParams();
  const { isSuperAdmin } = useAuth();
  const flash = useFlash();

  const [searchParams] = useSearchParams();
  const [record, setRecord] = useState(null);
  const [courses, setCourses] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState(searchParams.get('tab') || 'courses');
  const [enrolCourseId, setEnrolCourseId] = useState('');
  const [busy, setBusy] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [allResources, setAllResources] = useState(null);
  const [materialPicks, setMaterialPicks] = useState(null);
  const [suspendModal, setSuspendModal] = useState({
    open: false,
    course: null,
    reason: '',
  });

  const [unenrolModal, setUnenrolModal] = useState({
    open: false,
    course: null,
  });

  const navigate = useNavigate();
  const [deleteModal, setDeleteModal] = useState({
    open: false,
    confirmationInput: '',
    loading: false,
  });

  const handleDeleteLearner = async () => {
    if (deleteModal.confirmationInput.trim() !== 'DELETE') {
      flash.error('Please type DELETE to confirm deletion.');
      return;
    }

    setDeleteModal((prev) => ({ ...prev, loading: true }));
    try {
      const res = await deleteLearner(record.learner.id || record.learner._id);
      flash.success(res.message || 'Learner account deleted successfully.');
      navigate('/admin/learners', { replace: true });
    } catch (err) {
      flash.error(toErrorMessage(err));
      setDeleteModal((prev) => ({ ...prev, loading: false }));
    }
  };

  // Stores the reason without triggering a React re-render on every keystroke.
  const suspendReasonRef = useRef('');

  const [reasonModal, setReasonModal] = useState({
    open: false,
    course: null,
  });

  const [syncingSheets, setSyncingSheets] = useState(false);
  const [editProfileModal, setEditProfileModal] = useState({
    open: false,
    saving: false,
    form: {},
  });

  const handleOpenEditProfile = () => {
    if (!record?.learner) return;
    const l = record.learner;
    setEditProfileModal({
      open: true,
      saving: false,
      form: {
        name: l.name || '',
        phone: l.phone || '',
        phone2: l.phone2 || '',
        age: l.age != null ? String(l.age) : '',
        city: l.city || '',
        country: l.country || 'India',
        education: l.education || '',
        currentDesignation: l.currentDesignation || '',
        employmentStatus: l.employmentStatus || 'Fresher',
        workStatus: l.workStatus || '',
        collegeName: l.collegeName || '',
        department: l.department || '',
        yearOfStudy: l.yearOfStudy || '',
        organizationName: l.organizationName || '',
        designation: l.designation || '',
        hasCareerGap: Boolean(l.hasCareerGap),
        careerGapDuration: l.careerGapDuration || '',
        careerGapReason: l.careerGapReason || '',
        currentCompany: l.currentCompany || '',
        joiningDate: l.joiningDate ? new Date(l.joiningDate).toISOString().split('T')[0] : '',
        programJoiningDate: l.programJoiningDate ? new Date(l.programJoiningDate).toISOString().split('T')[0] : '',
        currentCtc: l.currentCtc || '',
        previousCompany: l.previousCompany || '',
        previousDesignation: l.previousDesignation || '',
        resumeUrl: l.resumeUrl || '',
        paymentReceiptUrl: l.paymentReceiptUrl || '',
        paymentReceiptNotes: l.paymentReceiptNotes || '',
        headline: l.headline || '',
        bio: l.bio || '',
        learningObjectives: l.learningObjectives || '',
      },
    });
  };

  const handleSaveLearnerProfile = async (e) => {
    e.preventDefault();
    setEditProfileModal((prev) => ({ ...prev, saving: true }));
    try {
      const res = await updateLearnerProfile(
        record.learner.id || record.learner._id,
        editProfileModal.form
      );
      flash.success(res.message || 'Learner profile updated and synchronized with Google Sheets.');
      setEditProfileModal({ open: false, saving: false, form: {} });
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
      setEditProfileModal((prev) => ({ ...prev, saving: false }));
    }
  };

  const handleSyncSheets = async () => {
    setSyncingSheets(true);
    try {
      const res = await syncLearnerToSheets(record.learner.id || record.learner._id);
      await load();
      if (res.success) {
        flash.success(
          `Learner synchronized to Google Sheets (${res.result?.action || 'updated'} row ${
            res.result?.rowIndex || ''
          } in sheet "${res.result?.sheet || ''}")`
        );
      } else {
        flash.error(`Google Sheets sync status: ${res.result?.error || res.error || 'Failed'}`);
      }
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setSyncingSheets(false);
    }
  };

  const load = useCallback(
    () =>
      getLearner(id)
        .then((data) => {
          setRecord(data);
          setLoadError('');
        })
        .catch((err) => setLoadError(toErrorMessage(err))),
    [id]
  );

  useEffect(() => {
    load();
    getCourses().then(setCourses).catch(() => {});
  }, [load]);

  // The material picker loads every resource the first time its tab opens.
  useEffect(() => {
    if (tab !== 'materials' || allResources) return;
    getAllResources()
      .then(setAllResources)
      .catch((err) => flash.error(toErrorMessage(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Start each edit from what is saved.
  useEffect(() => {
    if (record) {
      setMaterialPicks(
        new Set((record.materials || []).map((m) => String(m.resourceId)))
      );
    }
  }, [record]);

  usePageMeta(
    record ? record.learner.name : 'Learner',
    'Learner record'
  );

  const liveCourseIds = useMemo(
    () =>
      new Set(
        (record?.courses || [])
          .filter((c) => c.live)
          .map((c) => String(c.courseId))
      ),
    [record]
  );

  const enrollable = courses.filter(
    (c) => !liveCourseIds.has(String(c._id))
  );

  if (loadError) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Alert tone="error">{loadError}</Alert>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="admin-card">
        <LoadingRow label="Loading learner…" />
      </div>
    );
  }

  const { learner, activation, enrollments, submissions, certificates } = record;
  const suspended = learner.status === 'suspended';
  const liveCourses = record.courses.filter((c) => c.live);

  const avgProgress = liveCourses.length
    ? Math.round(
        liveCourses.reduce((sum, c) => sum + c.progress, 0) /
          liveCourses.length
      )
    : 0;

  const paidTotal = enrollments
    .filter((e) => e.status === 'completed')
    .reduce((sum, e) => sum + e.amount, 0);

  const run = async (key, action, message) => {
    setBusy(key);

    try {
      const result = await action();
      await load();

      flash.success(
        typeof message === 'function' ? message(result) : message
      );

      return result;
    } catch (err) {
      flash.error(toErrorMessage(err));
      return null;
    } finally {
      setBusy('');
    }
  };

  const toggleStatus = () => {
    if (suspended) {
      run(
        'status',
        () => setLearnerStatus(learner.id, 'active'),
        `${learner.name} can sign in again.`
      );
      return;
    }

    const reason = window.prompt(
      `Suspend ${learner.name}? They are signed out and cannot sign in until re-activated.\n\nReason (optional):`,
      ''
    );

    if (reason === null) return;

    run(
      'status',
      () => setLearnerStatus(learner.id, 'suspended', reason),
      `${learner.name} is suspended.`
    );
  };

  const resetPassword = async (mode) => {
    if (
      mode === 'temporary' &&
      !window.confirm(
        `Set a new one-time password for ${learner.name}? Their current password stops working.`
      )
    ) {
      return;
    }

    setTempPassword('');

    const result = await run(
      'reset',
      () => resetUserPassword(learner.id, mode),
      (r) => r.message
    );

    if (result?.temporaryPassword) {
      setTempPassword(result.temporaryPassword);
    }
  };

  const enrol = (event) => {
    event.preventDefault();

    if (!enrolCourseId) return;

    const course = courses.find((c) => c._id === enrolCourseId);

    run(
      'enrol',
      () => enrolLearner(learner.id, enrolCourseId),
      `${learner.name} is enrolled in "${course?.title}" and has been notified.`
    ).then((ok) => ok && setEnrolCourseId(''));
  };

  const openSuspend = (course) => {
    suspendReasonRef.current = '';

    setSuspendModal({
      open: true,
      course,
      reason: '',
    });
  };

  const openUnenrol = (course) => {
    setUnenrolModal({
      open: true,
      course,
    });
  };

  const handleConfirmUnenrol = async () => {
    if (!unenrolModal.course) return;

    const course = unenrolModal.course;
    const result = await run(
      `unenrol-${course.courseId}`,
      () => unenrolLearner(learner.id, course.courseId),
      `${learner.name} has been unenrolled from "${course.title}".`
    );

    if (result) {
      setUnenrolModal({
        open: false,
        course: null,
      });
    }
  };

  const handleConfirmSuspend = async () => {
    const reason = suspendReasonRef.current.trim();

    if (!suspendModal.course || !reason) return;

    const course = suspendModal.course;

    const result = await run(
      'suspend',
      () => suspendCourseAccess(learner.id, course.courseId, reason),
      `Access to "${course.title}" suspended.`
    );

    if (result) {
      suspendReasonRef.current = '';

      setSuspendModal({
        open: false,
        course: null,
        reason: '',
      });
    }
  };

  const handleReactivate = (course) => {
    run(
      `reactivate-${course.courseId}`,
      () => reactivateCourseAccess(learner.id, course.courseId),
      `Access to "${course.title}" reactivated.`
    );
  };

  const toggleFullAccess = (enabled) => {
    const message = enabled
      ? `Give ${learner.name} Full Access? They can open every published course and material, including courses added later.`
      : `End ${learner.name}'s Full Access? Courses they paid for or were given individually stay available.`;

    if (!window.confirm(message)) return;

    run(
      'full',
      () => setLearnerFullAccess(learner.id, enabled),
      enabled
        ? `${learner.name} now has Full Access and has been notified.`
        : `Full Access ended for ${learner.name}.`
    );
  };

  const toggleFullLmsCouponApproval = (approved) => {
    run(
      'fullCoupon',
      () => setLearnerFullLmsCouponApproval(learner.id, approved),
      approved
        ? `Approved Full LMS coupon eligibility for ${learner.name}.`
        : `Revoked Full LMS coupon eligibility for ${learner.name}.`
    );
  };

  const saveMaterials = () =>
    run(
      'materials',
      () => setLearnerMaterials(learner.id, [...materialPicks]),
      (r) =>
        r.added || r.removed
          ? `Shared materials updated: ${r.added} added, ${r.removed} removed. ${
              r.added ? 'The learner has been notified.' : ''
            }`
          : 'No changes to save.'
    );

  const togglePick = (id) =>
    setMaterialPicks((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });

  const savedPicks = new Set(
    (record.materials || []).map((m) => String(m.resourceId))
  );

  const picksChanged =
    materialPicks &&
    (materialPicks.size !== savedPicks.size ||
      [...materialPicks].some((id) => !savedPicks.has(id)));

  const tabs = [
    {
      value: 'profile',
      label: 'Learner Profile & Onboarding',
      icon: User,
    },
    {
      value: 'activation',
      label: 'Device Activation & PIN',
      icon: KeyRound,
    },
    {
      value: 'courses',
      label: 'Courses & progress',
      icon: BookOpen,
      count: liveCourses.length,
    },
    {
      value: 'materials',
      label: 'Shared materials',
      icon: FolderOpen,
      count: record.materials?.length || 0,
    },
    {
      value: 'payments',
      label: 'Payments',
      icon: CreditCard,
      count: enrollments.length,
    },
    {
      value: 'tasks',
      label: 'Task submissions',
      icon: ClipboardList,
      count: submissions.length,
    },
    {
      value: 'certificates',
      label: 'Certificates',
      icon: Award,
      count: certificates.length,
    },
  ];

  return (
    <div className="space-y-6">
      <BackLink />
      {flash.node}

      {/* --- profile ------------------------------------------------------ */}
      <section className="admin-card">
        <div className="p-5 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-4">
              <Initials name={learner.name} size="lg" />

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold text-ink-900">
                    {learner.name}
                  </h1>

                  <AccountStatus status={learner.status} />
                </div>

                <p className="text-[13px] text-ink-500">
                  {learner.headline || 'Learner'}
                </p>
              </div>
            </div>

            {isSuperAdmin && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === 'reset'}
                  onClick={() => resetPassword('link')}
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  Email reset link
                </Button>

                <Button
                  size="sm"
                  variant={tab === 'profile' ? 'primary' : 'secondary'}
                  onClick={() => setTab('profile')}
                >
                  <User className="h-4 w-4" aria-hidden="true" />
                  Onboarding Profile
                </Button>

                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setTab('activation')}
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  Device Activation &amp; PIN
                </Button>

                {learner.role === 'admin' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy === 'reset'}
                    onClick={() => resetPassword('temporary')}
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    Temporary password
                  </Button>
                )}

                <Button
                  size="sm"
                  variant={suspended ? 'primary' : 'danger'}
                  loading={busy === 'status'}
                  onClick={toggleStatus}
                >
                  {suspended ? (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ShieldOff className="h-4 w-4" aria-hidden="true" />
                  )}

                  {suspended ? 'Activate account' : 'Suspend account'}
                </Button>

                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setDeleteModal({ open: true, confirmationInput: '', loading: false })}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete account
                </Button>
              </div>
            )}
          </div>

          {tempPassword && (
            <Alert
              tone="success"
              className="mt-5"
              onClose={() => setTempPassword('')}
            >
              One-time password for {learner.name}:{' '}
              <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[13px] font-semibold text-ink-900">
                {tempPassword}
              </code>

              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(tempPassword)}
                className="ml-2 inline-flex items-center gap-1 text-[12px] font-semibold underline"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy
              </button>

              <span className="mt-1 block text-[12px]">
                It is shown only once. Ask them to change it after signing in.
              </span>
            </Alert>
          )}

          {suspended && (
            <Alert tone="error" className="mt-5">
              Suspended {formatDate(learner.suspendedAt, true)}
              {learner.suspendedReason
                ? ` — ${learner.suspendedReason}`
                : ''}
              . The learner cannot sign in.
            </Alert>
          )}

          <dl className="mt-6 grid gap-4 border-t border-ink-100 pt-5 sm:grid-cols-2 xl:grid-cols-4">
            <Detail icon={Mail} label="Email">
              <a
                href={`mailto:${learner.email}`}
                className="hover:text-primary-700"
              >
                {learner.email}
              </a>
            </Detail>

            <Detail icon={Phone} label="Phone">
              {learner.phone ? (
                <div>
                  <a
                    href={`tel:${learner.phone}`}
                    className="hover:text-primary-700 font-medium"
                  >
                    {learner.phone}
                  </a>
                  {learner.phone2 && (
                    <span className="block text-[11px] text-ink-500">
                      Alt:{' '}
                      <a
                        href={`tel:${learner.phone2}`}
                        className="hover:text-primary-700"
                      >
                        {learner.phone2}
                      </a>
                    </span>
                  )}
                </div>
              ) : (
                'Not provided'
              )}
            </Detail>

            <Detail icon={MapPin} label="Location">
              {learner.city || learner.country ? (
                <span>
                  {[learner.city, learner.country].filter(Boolean).join(', ')}
                </span>
              ) : (
                'Not provided'
              )}
              {learner.age ? (
                <span className="block text-[11px] text-ink-500">
                  Age: {learner.age} yrs
                </span>
              ) : null}
            </Detail>

            <Detail icon={User} label="Joined">
              {formatDate(learner.createdAt)}
              {learner.lastLoginAt
                ? ` · last sign-in ${timeAgo(learner.lastLoginAt)}`
                : ''}
            </Detail>

            {learner.workStatus && (
              <Detail icon={Briefcase} label="Work Status">
                <span className="inline-flex items-center rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800">
                  {learner.workStatus}
                </span>
                {learner.workStatus === 'Student' &&
                  (learner.collegeName || learner.department || learner.yearOfStudy) && (
                    <span className="mt-1 block text-xs text-ink-600">
                      {[learner.collegeName, learner.department, learner.yearOfStudy]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                {(learner.workStatus === 'Working' || learner.workStatus === 'Professional') &&
                  (learner.organizationName || learner.designation) && (
                    <span className="mt-1 block text-xs text-ink-600">
                      {[learner.designation, learner.organizationName].filter(Boolean).join(' @ ')}
                    </span>
                  )}
              </Detail>
            )}
          </dl>

          {learner.bio && (
            <p className="mt-4 rounded-lg bg-ink-50 p-3.5 text-[13px] leading-relaxed text-ink-700">
              {learner.bio}
            </p>
          )}
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          featured
          icon={BookOpen}
          label="Courses enrolled"
          value={liveCourses.length}
        />

        <StatTile
          icon={BookOpen}
          label="Average progress"
          value={`${avgProgress}%`}
        />

        <StatTile
          icon={CreditCard}
          tone="green"
          label="Total paid"
          value={formatMoney(paidTotal)}
        />

        <StatTile
          icon={ClipboardList}
          label="Task submissions"
          value={submissions.length}
        />
      </section>

      <AdminTabs tabs={tabs} value={tab} onChange={setTab} />

      {/* --- learner profile & onboarding --------------------------------- */}
      {tab === 'profile' && (
        <div className="space-y-6">
          {/* Status banner */}
          <div
            className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
              learner.profileCompleted
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                : 'border-amber-200 bg-amber-50/70 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-3">
              {learner.profileCompleted ? (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
                  <ShieldAlert className="h-5 w-5" />
                </div>
              )}
              <div>
                <h3 className="text-sm font-semibold">
                  {learner.profileCompleted
                    ? 'Learner Onboarding Profile Completed'
                    : 'Onboarding Profile Pending / Incomplete'}
                </h3>
                <p className="text-xs text-ink-600">
                  {learner.profileCompleted
                    ? `Personal, educational, professional, and verification details submitted on ${formatDate(
                        learner.profileCompletedAt || learner.updatedAt,
                        true
                      )}.`
                    : 'The learner has registered but has not yet completed the full 6-step onboarding profile.'}
                </p>
              </div>
            </div>
            {learner.profileCompleted && (
              <span className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                Verified Onboarding
              </span>
            )}
          </div>

          {/* Google Sheets Synchronization Card */}
          <div className="flex flex-col gap-3 rounded-2xl border border-ink-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  learner.googleSheetsSyncStatus === 'synced'
                    ? 'bg-emerald-100 text-emerald-700'
                    : learner.googleSheetsSyncStatus === 'failed'
                    ? 'bg-red-100 text-red-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                <RefreshCw
                  className={`h-5 w-5 ${syncingSheets ? 'animate-spin' : ''}`}
                />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold text-ink-900">
                    Google Sheets Synchronization
                  </h4>
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      learner.googleSheetsSyncStatus === 'synced'
                        ? 'bg-emerald-100 text-emerald-800'
                        : learner.googleSheetsSyncStatus === 'failed'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {learner.googleSheetsSyncStatus === 'synced'
                      ? 'Synchronized'
                      : learner.googleSheetsSyncStatus === 'failed'
                      ? 'Sync Failed / Action Required'
                      : 'Sync Pending'}
                  </span>
                  {activation?.sheetsVerificationStatus && (
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        activation.sheetsVerificationStatus === 'verified'
                          ? 'bg-emerald-100 text-emerald-800'
                          : activation.sheetsVerificationStatus === 'failed'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {activation.sheetsVerificationStatus === 'verified'
                        ? `Sheets Verified (${activation.sheetsVerifiedCategory ? `Category ${activation.sheetsVerifiedCategory}` : 'Authorized'})`
                        : activation.sheetsVerificationStatus === 'failed'
                        ? 'Sheets Verification Failed'
                        : activation.sheetsVerificationStatus === 'not_matched'
                        ? 'No Sheets Match Yet'
                        : 'Verification Pending'}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-ink-500">
                  {learner.googleSheetsSyncStatus === 'synced' ? (
                    <>
                      Last synced on {formatDate(learner.googleSheetsSyncedAt, true)}
                      {learner.googleSheetsTabName && ` in tab "${learner.googleSheetsTabName}"`}
                      {learner.googleSheetsRowIndex && ` (row ${learner.googleSheetsRowIndex})`}.
                    </>
                  ) : learner.googleSheetsSyncError ? (
                    <span className="text-red-600 font-medium">{learner.googleSheetsSyncError}</span>
                  ) : (
                    'Profile details synchronize with Google Sheets and automatically check package eligibility.'
                  )}
                </p>
                {activation && (
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-600">
                    <span>
                      Assigned Package:{' '}
                      <strong className="text-ink-900">
                        {activation.packageName || 'None Assigned'}
                        {activation.pinCategory ? ` (Category ${activation.pinCategory})` : ''}
                      </strong>
                    </span>
                    <span>
                      Authorization Source:{' '}
                      <strong className="text-ink-900">
                        {activation.authorizationSource === 'google_sheets'
                          ? `Google Sheets${activation.sheetsVerifiedTab ? ` (${activation.sheetsVerifiedTab})` : ''}`
                          : activation.authorizationSource === 'manual'
                          ? 'Manual Admin'
                          : activation.authorizationSource || 'Pending'}
                      </strong>
                    </span>
                    <span>
                      Activation:{' '}
                      <strong className="text-ink-900">
                        {activation.isActivated ? 'Activated' : activation.status === 'course_authorized' ? 'Authorized (Awaiting PIN Entry)' : activation.status || 'Pending'}
                      </strong>
                    </span>
                    <span>
                      PIN Notification:{' '}
                      <strong className={activation.pinNotificationSentAt ? 'text-emerald-700' : 'text-ink-700'}>
                        {activation.pinNotificationSentAt
                          ? `Sent Category ${activation.lastPinNotifiedCategory || activation.pinCategory} (${formatDate(activation.pinNotificationSentAt, true)})`
                          : 'Not Sent'}
                      </strong>
                    </span>
                    {activation.sheetsVerificationError && (
                      <span className="text-red-600 font-medium">
                        Verification Error: {activation.sheetsVerificationError}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleSyncSheets}
                loading={syncingSheets}
                disabled={syncingSheets}
              >
                <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${syncingSheets ? 'animate-spin' : ''}`} />
                {learner.googleSheetsSyncStatus === 'failed' ? 'Retry Sync Now' : 'Sync Now'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleOpenEditProfile}
              >
                <Pencil className="mr-1.5 h-3.5 w-3.5" />
                Edit Onboarding
              </Button>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* 1. Personal & Contact Information */}
            <Panel icon={User} title="1. Personal & Contact Information">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Detail icon={User} label="Full Name">
                  {learner.name || 'Not provided'}
                </Detail>
                <Detail icon={Mail} label="Registered Email (Read-only)">
                  <a
                    href={`mailto:${learner.email}`}
                    className="text-primary-700 hover:underline"
                  >
                    {learner.email}
                  </a>
                </Detail>
                <Detail icon={Phone} label="Primary Phone (Phone 1)">
                  {learner.phone ? (
                    <a
                      href={`tel:${learner.phone}`}
                      className="text-primary-700 hover:underline font-medium"
                    >
                      {learner.phone}
                    </a>
                  ) : (
                    'Not provided'
                  )}
                </Detail>
                <Detail icon={Phone} label="Secondary Phone (Phone 2)">
                  {learner.phone2 ? (
                    <a
                      href={`tel:${learner.phone2}`}
                      className="text-primary-700 hover:underline"
                    >
                      {learner.phone2}
                    </a>
                  ) : (
                    <span className="text-ink-400 italic">None provided</span>
                  )}
                </Detail>
                <Detail icon={Calendar} label="Age">
                  {learner.age ? `${learner.age} years old` : 'Not provided'}
                </Detail>
                <Detail icon={MapPin} label="City">
                  {learner.city || 'Not provided'}
                </Detail>
                <Detail icon={Globe} label="Country">
                  {learner.country || 'India'}
                </Detail>
                <Detail icon={Calendar} label="Program Joining Date">
                  {learner.programJoiningDate
                    ? formatDate(learner.programJoiningDate)
                    : 'Not provided'}
                </Detail>
                <Detail icon={Calendar} label="Account Created">
                  {formatDate(learner.createdAt, true)}
                </Detail>
              </dl>
            </Panel>

            {/* 2. Educational Background */}
            <Panel icon={GraduationCap} title="2. Educational Background">
              <div className="space-y-4">
                <Detail icon={GraduationCap} label="Highest Qualification / Degree">
                  <span className="font-semibold text-ink-900">
                    {learner.education || 'Not specified'}
                  </span>
                </Detail>
                <div className="rounded-xl border border-ink-100 bg-ink-50/60 p-3.5 text-xs text-ink-600">
                  <p>
                    Educational background helps instructors and mentors tailor curriculum pacing, project assignments, and interview preparation tracks.
                  </p>
                </div>
              </div>
            </Panel>

            {/* 3. Professional Status & Career Background */}
            <Panel icon={Briefcase} title="3. Professional Status & Background">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Detail icon={Briefcase} label="Registration Work Status">
                  {learner.workStatus ? (
                    <span className="inline-flex items-center rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800">
                      {learner.workStatus}
                    </span>
                  ) : (
                    'Not provided'
                  )}
                </Detail>
                {learner.workStatus === 'Student' && (
                  <>
                    <Detail icon={GraduationCap} label="College Name">
                      {learner.collegeName || 'Not provided'}
                    </Detail>
                    <Detail icon={BookOpen} label="Department">
                      {learner.department || 'Not provided'}
                    </Detail>
                    <Detail icon={Calendar} label="Year of Study">
                      {learner.yearOfStudy || 'Not provided'}
                    </Detail>
                  </>
                )}
                {(learner.workStatus === 'Working' || learner.workStatus === 'Professional') && (
                  <>
                    <Detail icon={Building2} label="Organization Name">
                      {learner.organizationName || 'Not provided'}
                    </Detail>
                    <Detail icon={Briefcase} label="Designation">
                      {learner.designation || 'Not provided'}
                    </Detail>
                  </>
                )}
                <Detail icon={User} label="Current Designation">
                  {learner.currentDesignation || learner.designation || 'Not specified'}
                </Detail>
                <Detail icon={Briefcase} label="Employment Status">
                  <span className="inline-flex items-center rounded-lg bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-800 capitalize">
                    {learner.employmentStatus
                      ? learner.employmentStatus.replace('_', ' ')
                      : 'Not specified'}
                  </span>
                </Detail>
                <Detail icon={Calendar} label="Career Gap">
                  <span
                    className={`inline-flex items-center rounded-lg px-2 py-0.5 text-xs font-semibold ${
                      learner.hasCareerGap
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {learner.hasCareerGap ? 'Yes' : 'No'}
                  </span>
                </Detail>
              </dl>
              {learner.hasCareerGap && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 text-xs text-amber-900 space-y-1.5">
                  <p>
                    <strong>Gap Duration:</strong>{' '}
                    {learner.careerGapDuration || 'Not specified'}
                  </p>
                  {learner.careerGapReason && (
                    <p>
                      <strong>Reason for Gap:</strong> {learner.careerGapReason}
                    </p>
                  )}
                </div>
              )}
            </Panel>

            {/* 4. Detailed Employment Information */}
            <Panel icon={Building2} title="4. Employment History & Compensation">
              {learner.employmentStatus === 'Currently Employed' ||
              learner.employmentStatus === 'employed' ? (
                <div className="space-y-4">
                  <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Detail icon={Building2} label="Current Company">
                      {learner.currentCompany || 'Not provided'}
                    </Detail>
                    <Detail icon={Briefcase} label="Designation / Role">
                      {learner.currentDesignation || 'Not provided'}
                    </Detail>
                    <Detail icon={Calendar} label="Joining Date">
                      {learner.joiningDate
                        ? formatDate(learner.joiningDate)
                        : 'Not provided'}
                    </Detail>
                    <Detail icon={Lock} label="Current CTC (Admin Only)">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink-900">
                          {learner.currentCtc
                            ? `₹${learner.currentCtc} LPA`
                            : 'Not provided'}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                          title="Confidential compensation data restricted to Admins"
                        >
                          <Lock className="h-2.5 w-2.5" /> Confidential
                        </span>
                      </div>
                    </Detail>
                  </dl>
                </div>
              ) : learner.employmentStatus === 'Unemployed' ||
                learner.employmentStatus === 'Career Break' ||
                learner.employmentStatus === 'unemployed' ||
                learner.employmentStatus === 'break' ? (
                <div className="space-y-4">
                  <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Detail icon={Building2} label="Previous Company">
                      {learner.previousCompany || 'Not provided'}
                    </Detail>
                    <Detail icon={Briefcase} label="Previous Designation">
                      {learner.previousDesignation || 'Not provided'}
                    </Detail>
                  </dl>
                </div>
              ) : learner.employmentStatus === 'Fresher' ||
                learner.employmentStatus === 'fresher' ? (
                <div className="rounded-xl border border-ink-100 bg-ink-50 p-4 text-xs text-ink-600">
                  <p className="font-semibold text-ink-800">Fresher Account</p>
                  <p className="mt-1">
                    Learner is a recent graduate or student entering the industry. No prior corporate experience recorded.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-ink-500 italic">
                  No specific employment history records submitted.
                </p>
              )}
            </Panel>

            {/* 5. Documents & Verification */}
            <Panel
              icon={FileText}
              title="5. Documents & Verification Links"
              className="lg:col-span-2"
            >
              <div className="grid gap-4 md:grid-cols-2">
                {/* Resume Card */}
                <div className="flex flex-col justify-between rounded-xl border border-ink-200 bg-white p-4 shadow-sm">
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-primary-600" />
                        <h4 className="text-xs font-semibold text-ink-900">
                          Learner Resume / CV
                        </h4>
                      </div>
                      {learner.resumeUrl ? (
                        <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                          Submitted
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-600">
                          Not Provided
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-ink-500">
                      Google Drive link to learner&apos;s updated resume for placement &amp; mentorship evaluation.
                    </p>
                    {learner.resumeUrl && (
                      <p className="mt-2 truncate font-mono text-[11px] text-ink-600 bg-ink-50 rounded p-1.5 border border-ink-100">
                        {learner.resumeUrl}
                      </p>
                    )}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 pt-2 border-t border-ink-100">
                    {learner.resumeUrl ? (
                      <>
                        <a
                          href={learner.resumeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-primary-700"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open Resume in Drive
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(learner.resumeUrl);
                            flash.success('Resume link copied to clipboard.');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-50"
                        >
                          <Copy className="h-3 w-3" />
                          Copy Link
                        </button>
                      </>
                    ) : (
                      <span className="text-xs text-ink-400 italic">
                        No resume URL uploaded yet
                      </span>
                    )}
                  </div>
                </div>

                {/* Payment Receipt Card */}
                <div className="flex flex-col justify-between rounded-xl border border-ink-200 bg-white p-4 shadow-sm">
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <CreditCard className="h-4 w-4 text-emerald-600" />
                        <h4 className="text-xs font-semibold text-ink-900">
                          Payment Receipt / Proof
                        </h4>
                      </div>
                      {learner.paymentReceiptUrl ? (
                        <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                          Submitted
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-600">
                          None Uploaded
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-ink-500">
                      Payment screenshot or invoice Drive link submitted by learner for payment verification.
                    </p>
                    {learner.paymentReceiptUrl && (
                      <p className="mt-2 truncate font-mono text-[11px] text-ink-600 bg-ink-50 rounded p-1.5 border border-ink-100">
                        {learner.paymentReceiptUrl}
                      </p>
                    )}
                    {learner.paymentReceiptNotes && (
                      <div className="mt-2 rounded-lg bg-ink-50 p-2 text-xs text-ink-700 border border-ink-100">
                        <strong>Learner Notes:</strong> {learner.paymentReceiptNotes}
                      </div>
                    )}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 pt-2 border-t border-ink-100">
                    {learner.paymentReceiptUrl ? (
                      <>
                        <a
                          href={learner.paymentReceiptUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          View Receipt in Drive
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(
                              learner.paymentReceiptUrl
                            );
                            flash.success(
                              'Payment receipt link copied to clipboard.'
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-50"
                        >
                          <Copy className="h-3 w-3" />
                          Copy Link
                        </button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setTab('activation')}
                          className="text-xs"
                        >
                          <KeyRound className="h-3.5 w-3.5 mr-1" />
                          Verify &amp; Authorize Category
                        </Button>
                      </>
                    ) : (
                      <span className="text-xs text-ink-400 italic">
                        No receipt submitted
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-950 flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 shrink-0 text-sky-600 mt-0.5" />
                <p>
                  {activation?.authorizationSource === 'google_sheets' ? (
                    <>
                      <strong>Automated Google Sheets Verification Active:</strong> This learner was verified via Google Sheets ({activation.sheetsVerifiedTab || 'Onboarding Automation'}) and automatically authorized for <strong>{activation.packageName || `Category ${activation.pinCategory}`}</strong>. Manual controls remain available in <strong>Device Activation &amp; PIN</strong> only if an explicit override is needed.
                    </>
                  ) : (
                    <>
                      <strong>Verification Notice:</strong> Learners matched via Google Sheets onboarding automation are verified and sent their category PIN automatically. For manual/receipt-based learners, inspect the proof and open <strong>Device Activation &amp; PIN</strong> to authorize Category A, B, or C.
                    </>
                  )}
                </p>
              </div>
            </Panel>

            {/* 6. Learning Goals & Aspirations */}
            <Panel
              icon={Sparkles}
              title="6. Learning Goals & Aspirations"
              className="lg:col-span-2"
            >
              <div className="space-y-4">
                <div>
                  <h4 className="text-xs font-semibold text-ink-700">
                    Career Headline / Target Role
                  </h4>
                  <p className="mt-1 text-sm font-medium text-ink-900">
                    {learner.headline || 'Not specified'}
                  </p>
                </div>
                {learner.learningObjectives && (
                  <div>
                    <h4 className="text-xs font-semibold text-ink-700">
                      Learning Objectives &amp; Expectations
                    </h4>
                    <p className="mt-1 whitespace-pre-line rounded-xl bg-ink-50 p-3.5 text-xs leading-relaxed text-ink-800 border border-ink-100">
                      {learner.learningObjectives}
                    </p>
                  </div>
                )}
                {learner.bio && (
                  <div>
                    <h4 className="text-xs font-semibold text-ink-700">
                      Learner Bio
                    </h4>
                    <p className="mt-1 whitespace-pre-line rounded-xl bg-ink-50 p-3.5 text-xs leading-relaxed text-ink-800 border border-ink-100">
                      {learner.bio}
                    </p>
                  </div>
                )}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* --- device activation & PIN ---------------------------------------- */}
      {tab === 'activation' && (
        <AdminLearnerActivation
          learner={learner}
          courses={courses}
          onUpdated={load}
        />
      )}

      {/* --- courses -------------------------------------------------------- */}
      {tab === 'courses' && (
        <Panel
          title="Course access"
          description="Full Access opens every course and material. Otherwise grant courses one at a time below (Limited Access), share individual materials from the Shared materials tab, or let the learner buy a course — a successful payment unlocks it automatically."
        >
          <Toggle
            id="full-access"
            label="Full Access — all courses and materials"
            description={
              learner.fullAccess
                ? `On since ${formatDate(learner.fullAccessGrantedAt)}. Includes courses added later.`
                : 'Off. The learner can open only the courses listed below.'
            }
            checked={Boolean(learner.fullAccess)}
            disabled={!isSuperAdmin || busy === 'full'}
            onChange={toggleFullAccess}
          />
          <div className="mt-4 border-t border-ink-100 pt-4">
            <Toggle
              id="full-lms-coupon-approval"
              label="Full LMS Coupon Eligibility (Admin Approved)"
              description={
                learner.fullLmsCouponApproved
                  ? `Approved — learner can redeem Full LMS tier coupons. External Enrollment: ${
                      learner.programEnrolledClass ? `Category ${learner.programEnrolledClass.replace('Class ', '')}` : 'Not Enrolled'
                    }.`
                  : `Off — learner cannot apply admin-gated Full LMS coupons unless approved here. External Enrollment: ${
                      learner.programEnrolledClass ? `Category ${learner.programEnrolledClass.replace('Class ', '')}` : 'Not Enrolled'
                    }.`
              }
              checked={Boolean(learner.fullLmsCouponApproved)}
              disabled={!isSuperAdmin || busy === 'fullCoupon'}
              onChange={toggleFullLmsCouponApproval}
            />
          </div>
        </Panel>
      )}

      {tab === 'courses' && (
        <Panel
          icon={BookOpen}
          title="Enrolled courses & progress"
          bodyClassName=""
        >
          {isSuperAdmin && (
            <form
              onSubmit={enrol}
              className="flex flex-col gap-3 border-b border-ink-100 px-5 py-4 sm:flex-row sm:items-center sm:px-6"
            >
              <label
                htmlFor="enrol-course"
                className="text-[13px] font-semibold text-primary-800"
              >
                Manually enrol in
              </label>

              <select
                id="enrol-course"
                className="admin-field sm:w-80"
                value={enrolCourseId}
                onChange={(e) => setEnrolCourseId(e.target.value)}
              >
                <option value="">Choose a course…</option>

                {enrollable.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.title}
                    {c.published === false ? ' (draft)' : ''}
                  </option>
                ))}
              </select>

              <Button
                type="submit"
                size="sm"
                disabled={!enrolCourseId}
                loading={busy === 'enrol'}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Enrol &amp; notify
              </Button>
            </form>
          )}

          {record.courses.length === 0 ? (
            <EmptyRow
              icon={BookOpen}
              title="Not enrolled in any course yet"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="admin-table min-w-[48rem]">
                <thead>
                  <tr>
                    <th>Course</th>
                    <th className="w-56">Progress</th>
                    <th>Lessons</th>
                    <th>Last activity</th>
                    <th>Access</th>
                    <th>Certificate</th>
                    {isSuperAdmin && (
                      <th className="text-right">Actions</th>
                    )}
                  </tr>
                </thead>

                <tbody>
                  {record.courses.map((course) => (
                    <tr key={course.courseId}>
                      <td className="font-medium text-ink-900">
                        {course.title}
                      </td>

                      <td>
                        <ProgressMeter
                          value={course.progress}
                          label={`${course.title} progress`}
                        />
                      </td>

                      <td className="tabular-nums">
                        {course.completedLessons}/{course.lessonCount}
                      </td>

                      <td className="text-[13px]">
                        {timeAgo(course.lastActivity)}
                      </td>

                      <td>
                        <div className="flex flex-col gap-1">
                          {course.suspended ? (
                            <>
                              <Pill tone="red">Access Suspended</Pill>

                              {course.suspendedAt && (
                                <span className="text-[11px] text-red-600 font-medium">
                                  Suspended{' '}
                                  {formatDate(course.suspendedAt, true)}
                                </span>
                              )}

                              {course.suspensionReason && (
                                <div className="flex items-center gap-1 text-[11px] text-ink-600">
                                  <span
                                    className="truncate max-w-[12rem]"
                                    title={course.suspensionReason}
                                  >
                                    Reason: {course.suspensionReason}
                                  </span>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReasonModal({
                                        open: true,
                                        course,
                                      })
                                    }
                                    className="shrink-0 text-primary-700 underline font-medium hover:text-primary-800"
                                  >
                                    View
                                  </button>
                                </div>
                              )}
                            </>
                          ) : course.live ? (
                            <>
                              <Pill tone="green">
                                {SOURCE_LABEL[course.source] || 'Active'}
                              </Pill>

                              <span className="text-[11px] text-ink-400">
                                {course.expiresAt
                                  ? `until ${formatDate(course.expiresAt)}`
                                  : `since ${formatDate(course.grantedAt)}`}
                              </span>
                            </>
                          ) : course.active ? (
                            <>
                              <Pill tone="amber">Expired</Pill>

                              <span className="text-[11px] text-ink-400">
                                expired {formatDate(course.expiresAt)}
                              </span>
                            </>
                          ) : (
                            <>
                              <Pill tone="gray">Removed</Pill>

                              <span className="text-[11px] text-ink-400">
                                since {formatDate(course.grantedAt)}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="font-mono text-[12px]">
                        {course.certificateSerial || '—'}
                      </td>

                      {isSuperAdmin && (
                        <td className="text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-2">
                            {course.suspended ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openUnenrol(course)}
                                  disabled={busy === `unenrol-${course.courseId}`}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary-600 bg-white px-2.5 py-1 text-[12px] font-semibold text-primary-700 shadow-sm transition hover:bg-primary-50 hover:border-primary-700 disabled:opacity-50"
                                >
                                  <GraduationCap
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Unenroll
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleReactivate(course)}
                                  disabled={
                                    busy === `reactivate-${course.courseId}`
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500 bg-white px-2.5 py-1 text-[12px] font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-50 hover:border-emerald-600 disabled:opacity-50"
                                >
                                  <ShieldCheck
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Reactivate
                                </button>
                              </>
                            ) : course.live ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openUnenrol(course)}
                                  disabled={busy === `unenrol-${course.courseId}`}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary-600 bg-white px-2.5 py-1 text-[12px] font-semibold text-primary-700 shadow-sm transition hover:bg-primary-50 hover:border-primary-700 disabled:opacity-50"
                                >
                                  <GraduationCap
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Unenroll
                                </button>

                                <button
                                  type="button"
                                  onClick={() => openSuspend(course)}
                                  disabled={busy === 'suspend'}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[12px] font-semibold text-red-600 shadow-sm transition hover:bg-red-50 hover:border-red-400 disabled:opacity-50"
                                >
                                  <PauseCircle
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Suspend
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  run(
                                    `enrol-${course.courseId}`,
                                    () =>
                                      enrolLearner(
                                        learner.id,
                                        course.courseId
                                      ),
                                    `Access to "${course.title}" restored.`
                                  )
                                }
                                disabled={busy === `enrol-${course.courseId}`}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-primary-300 bg-white px-2.5 py-1 text-[12px] font-semibold text-primary-700 shadow-sm transition hover:bg-primary-50 hover:border-primary-400 disabled:opacity-50"
                              >
                                <Plus
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                Restore
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* --- shared materials ------------------------------------------------- */}
      {tab === 'materials' && (
        <Panel
          icon={FolderOpen}
          title="Shared learning materials"
          description="Limited Access to materials: tick individual study materials to share with this learner without giving them the whole course. They appear in the learner's Resources page."
          actions={
            isSuperAdmin && (
              <Button
                size="sm"
                onClick={saveMaterials}
                loading={busy === 'materials'}
                disabled={!picksChanged}
              >
                Save shared materials
              </Button>
            )
          }
          bodyClassName=""
        >
          {learner.fullAccess && (
            <Alert tone="info" className="mx-5 mt-4 sm:mx-6">
              {learner.name} has Full Access, so every material is already
              available. Shares saved here only matter if Full Access is
              turned off.
            </Alert>
          )}

          {!allResources ? (
            <LoadingRow label="Loading materials…" />
          ) : allResources.length === 0 ? (
            <EmptyRow
              icon={FolderOpen}
              title="No study materials yet"
              description="Add them from Courses → Add study material."
            />
          ) : (
            <div className="divide-y divide-ink-100">
              {Object.values(
                allResources.reduce((groups, r) => {
                  const key = String(r.courseId);

                  (groups[key] ||= {
                    courseId: key,
                    title: r.courseTitle,
                    items: [],
                  }).items.push(r);

                  return groups;
                }, {})
              ).map((group) => {
                const included = liveCourseIds.has(group.courseId);

                return (
                  <div
                    key={group.courseId}
                    role="group"
                    aria-labelledby={`materials-${group.courseId}`}
                    className="px-5 py-4 sm:px-6"
                  >
                    <p
                      id={`materials-${group.courseId}`}
                      className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900"
                    >
                      {group.title}

                      {included && (
                        <Pill tone="green">
                          Has this course — all materials included
                        </Pill>
                      )}
                    </p>

                    <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                      {group.items.map((r) => {
                        const id = String(r.id || r._id);

                        return (
                          <li key={id}>
                            <label
                              className={`flex items-start gap-2.5 rounded-lg border p-3 text-[13px] transition ${
                                materialPicks?.has(id)
                                  ? 'border-primary-300 bg-primary-50/60'
                                  : 'border-ink-200'
                              } ${
                                included || !isSuperAdmin
                                  ? 'opacity-60'
                                  : 'cursor-pointer hover:border-primary-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
                                checked={Boolean(materialPicks?.has(id))}
                                disabled={!isSuperAdmin}
                                onChange={() => togglePick(id)}
                              />

                              <span className="min-w-0">
                                <span className="block font-medium text-ink-900">
                                  {r.title}
                                </span>

                                <span className="block text-[11.5px] uppercase tracking-wide text-ink-400">
                                  {r.type}
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      {/* --- payments ------------------------------------------------------- */}
      {tab === 'payments' && (
        <Panel
          icon={CreditCard}
          title="Payment history"
          actions={
            <Button
              to={`/admin/payments?studentId=${learner.id}&includeFree=true`}
              size="sm"
              variant="secondary"
            >
              Open in Payments
            </Button>
          }
          bodyClassName=""
        >
          {enrollments.length === 0 ? (
            <EmptyRow
              icon={CreditCard}
              title="No payments or enrolments yet"
            />
          ) : (
            <ul className="divide-y divide-ink-100">
              {enrollments.map((payment) => (
                <li
                  key={payment._id}
                  className="px-5 py-4 sm:px-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink-900">
                        {payment.courseId?.title || 'Deleted course'}
                      </p>

                      <p className="mt-0.5 font-mono text-[12px] text-ink-500">
                        {payment.transactionId}
                      </p>

                      <p className="mt-1 text-[12.5px] text-ink-600">
                        {payment.amount > 0
                          ? formatMoney(payment.amount)
                          : 'Free'}{' '}
                        · {formatMethod(payment.method)} ·{' '}
                        {formatDate(payment.createdAt, true)}
                        {payment.reference
                          ? ` · ref ${payment.reference}`
                          : ''}
                      </p>

                      {payment.failureReason && (
                        <p className="mt-1 text-[12px] text-red-600">
                          {payment.failureReason}
                        </p>
                      )}
                    </div>

                    <PaymentStatus status={payment.status} />
                  </div>

                  {payment.history?.length > 0 && (
                    <ol className="mt-3 space-y-1.5 border-l-2 border-ink-200 pl-4">
                      {payment.history.map((step, index) => (
                        <li
                          key={index}
                          className="text-[12px] text-ink-600"
                        >
                          <span className="font-semibold text-primary-800">
                            {formatDate(step.at, true)}
                          </span>{' '}
                          — {step.note || step.status}
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {/* --- tasks ---------------------------------------------------------- */}
      {tab === 'tasks' && (
        <Panel
          icon={ClipboardList}
          title="Task-submission history"
          actions={
            <Button
              to="/admin/tasks"
              size="sm"
              variant="secondary"
            >
              Review queue
            </Button>
          }
          bodyClassName=""
        >
          {submissions.length === 0 ? (
            <EmptyRow
              icon={ClipboardList}
              title="No submissions yet"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="admin-table min-w-[44rem]">
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Course</th>
                    <th>Submitted</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th className="text-right">Work</th>
                  </tr>
                </thead>

                <tbody>
                  {submissions.map((s) => {
                    const meta =
                      SUBMISSION_STATUS[s.status] ||
                      SUBMISSION_STATUS.submitted;

                    return (
                      <tr key={s.id}>
                        <td>
                          <p className="font-medium text-ink-900">
                            {s.assignmentId?.title ||
                              s.title ||
                              s.category}
                          </p>

                          {s.feedback && (
                            <p className="mt-0.5 line-clamp-1 text-[12px] text-ink-500">
                              “{s.feedback}”
                            </p>
                          )}
                        </td>

                        <td className="text-[13px]">
                          {s.courseId?.title || '—'}
                        </td>

                        <td className="whitespace-nowrap text-[13px]">
                          {formatDate(s.createdAt)}
                        </td>

                        <td>
                          <Pill tone={meta.tone}>{meta.label}</Pill>
                        </td>

                        <td className="tabular-nums">
                          {s.score !== null && s.score !== undefined
                            ? `${s.score}/${s.assignmentId?.maxScore || 100}`
                            : '—'}
                        </td>

                        <td className="text-right">
                          <a
                            href={s.driveLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-primary-700 hover:text-primary-800"
                          >
                            Open
                            <ExternalLink
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* --- certificates ---------------------------------------------------- */}
      {tab === 'certificates' && (
        <Panel
          icon={Award}
          title="Certificates earned"
          bodyClassName=""
        >
          {certificates.length === 0 ? (
            <EmptyRow
              icon={Award}
              title="No certificates yet"
              description="Issued automatically when the learner meets the completion criteria."
            />
          ) : (
            <ul className="divide-y divide-ink-100">
              {certificates.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6"
                >
                  <div>
                    <p className="text-sm font-semibold text-ink-900">
                      {c.courseTitle}
                    </p>

                    <p className="font-mono text-[12px] text-ink-500">
                      {c.serial} · issued {formatDate(c.issuedAt)}
                    </p>
                  </div>

                  <Button
                    to={`/admin/certificates?search=${encodeURIComponent(c.serial)}`}
                    size="sm"
                    variant="secondary"
                  >
                    View &amp; download
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {/* --- Unenroll Course Modal ----------------------------------------- */}
      <Modal
        open={unenrolModal.open}
        onClose={() => {
          if (!busy.startsWith('unenrol-')) {
            setUnenrolModal({
              open: false,
              course: null,
            });
          }
        }}
        title="Unenroll Learner from Course"
        description="Remove this learner's access from the selected course."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() =>
                setUnenrolModal({
                  open: false,
                  course: null,
                })
              }
              disabled={busy.startsWith('unenrol-')}
            >
              Cancel
            </Button>

            <Button
              variant="danger"
              disabled={busy.startsWith('unenrol-')}
              loading={busy.startsWith('unenrol-')}
              onClick={handleConfirmUnenrol}
            >
              Confirm Unenroll
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 text-sm text-blue-950">
            <p>
              Are you sure you want to unenroll <strong>{learner.name}</strong> from <strong>&quot;{unenrolModal.course?.title}&quot;</strong>?
            </p>
          </div>

          <div className="space-y-2 text-xs leading-relaxed text-ink-600">
            <p>
              • The learner will immediately lose access to <strong>{unenrolModal.course?.title}</strong> and its lesson materials.
            </p>
            <p>
              • Other enrolled courses, payment transactions, and certificates will remain unchanged.
            </p>
            <p>
              • Learning progress is preserved. You can re-grant access at any time using the <strong>Restore</strong> action.
            </p>
          </div>
        </div>
      </Modal>

      {/* --- Suspend Course Modal ----------------------------------------- */}
      <Modal
        open={suspendModal.open}
        onClose={() => {
          if (busy !== 'suspend') {
            suspendReasonRef.current = '';

            setSuspendModal({
              open: false,
              course: null,
              reason: '',
            });
          }
        }}
        title="Suspend Course Access"
        description="Temporarily lock this learner's access to the selected course. Other courses and login will remain unaffected."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                suspendReasonRef.current = '';

                setSuspendModal({
                  open: false,
                  course: null,
                  reason: '',
                });
              }}
              disabled={busy === 'suspend'}
            >
              Cancel
            </Button>

            <Button
              variant="danger"
              disabled={busy === 'suspend'}
              loading={busy === 'suspend'}
              onClick={handleConfirmSuspend}
            >
              Confirm Suspension
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
            Suspending access for <strong>{learner.name}</strong> to <strong>&quot;{suspendModal.course?.title}&quot;</strong>. Learning progress and access to other courses remain preserved.
          </div>

          <div>
            <label className="block text-[12px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
              Course
            </label>

            <p className="rounded-lg border border-ink-200 bg-ink-50 px-3.5 py-2.5 text-sm font-semibold text-ink-900">
              {suspendModal.course?.title}
            </p>
          </div>

          <div>
            <label
              htmlFor="suspension-reason"
              className="block text-[12px] font-semibold text-ink-700 mb-1"
            >
              Reason <span className="text-red-500">*</span>
            </label>

            <textarea
              id="suspension-reason"
              rows={4}
              required
              className="admin-field w-full text-sm leading-relaxed"
              placeholder="Enter the reason for suspending this learner's course access..."
              defaultValue={suspendModal.reason}
              onChange={(e) => {
                suspendReasonRef.current = e.target.value;
              }}
              disabled={busy === 'suspend'}
            />

            <p className="mt-1.5 text-[11px] text-ink-500">
              Please enter why this learner&apos;s access to this course is being suspended.
            </p>
          </div>
        </div>
      </Modal>

      {/* --- Inspect Suspension Reason Modal ------------------------------ */}
      <Modal
        open={reasonModal.open}
        onClose={() =>
          setReasonModal({
            open: false,
            course: null,
          })
        }
        title="Course Suspension Details"
        description={reasonModal.course?.title}
        footer={
          <Button
            variant="secondary"
            onClick={() =>
              setReasonModal({
                open: false,
                course: null,
              })
            }
          >
            Close
          </Button>
        }
      >
        <div className="space-y-3">
          {reasonModal.course?.suspendedAt && (
            <p className="text-xs text-ink-500">
              Suspended on{' '}
              <strong className="text-ink-700">
                {formatDate(reasonModal.course.suspendedAt, true)}
              </strong>
            </p>
          )}

          <div>
            <label className="block text-[12px] font-semibold uppercase tracking-wider text-ink-500 mb-1">
              Suspension Reason
            </label>

            <div className="rounded-lg border border-red-200 bg-red-50/70 p-3.5 text-sm leading-relaxed text-red-950 whitespace-pre-wrap">
              {reasonModal.course?.suspensionReason ||
                'No reason specified'}
            </div>
          </div>
        </div>
      </Modal>

      {/* Delete Account Confirmation Modal */}
      <Modal
        open={deleteModal.open}
        onClose={() =>
          !deleteModal.loading &&
          setDeleteModal({ open: false, confirmationInput: '', loading: false })
        }
        title="Delete Learner Account?"
        description="Deleting an account is a serious, irreversible action. Please review the details below before confirming."
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={deleteModal.loading}
              onClick={() =>
                setDeleteModal({ open: false, confirmationInput: '', loading: false })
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
              <strong>{record?.learner?.name}</strong> ({record?.learner?.email}).
            </p>
            <p className="text-[11px] text-red-700">
              Financial transactions and payment records are preserved according to data-retention and audit compliance standards.
            </p>
          </div>

          <div className="rounded-xl bg-ink-50/70 p-3 text-xs text-ink-700 space-y-1">
            <p>
              <strong>Learner Name:</strong> {record?.learner?.name}
            </p>
            <p>
              <strong>Email Address:</strong> {record?.learner?.email}
            </p>
            {record?.learner?.phone && (
              <p>
                <strong>Phone:</strong> {record?.learner?.phone}
              </p>
            )}
            <p>
              <strong>Current Status:</strong>{' '}
              <span className="capitalize font-medium">{record?.learner?.status || 'active'}</span>
            </p>
          </div>

          <div>
            <label htmlFor="confirm-delete-learner-input" className="block text-xs font-semibold text-ink-800 mb-1">
              To confirm deletion, type <span className="font-mono text-red-600 font-bold">DELETE</span> below:
            </label>
            <input
              id="confirm-delete-learner-input"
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

      {/* Edit Learner Onboarding Profile Modal */}
      <Modal
        open={editProfileModal.open}
        onClose={() => !editProfileModal.saving && setEditProfileModal({ open: false, saving: false, form: {} })}
        title={`Edit Onboarding Profile – ${record?.learner?.name}`}
      >
        <form onSubmit={handleSaveLearnerProfile} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
          <p className="text-xs text-ink-500">
            Changes saved here update the LMS database and synchronize to the Google Sheets workbook.
          </p>

          {/* 1. Personal & Contact */}
          <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-3.5 space-y-3">
            <h4 className="text-xs font-bold text-ink-900 uppercase tracking-wider">1. Personal & Contact</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Full Name *</label>
                <input
                  type="text"
                  required
                  value={editProfileModal.form.name || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, name: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Primary Phone *</label>
                <input
                  type="text"
                  required
                  value={editProfileModal.form.phone || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, phone: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Secondary Phone (Optional)</label>
                <input
                  type="text"
                  value={editProfileModal.form.phone2 || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, phone2: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Age</label>
                <input
                  type="number"
                  min="16"
                  max="100"
                  value={editProfileModal.form.age || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, age: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">City</label>
                <input
                  type="text"
                  value={editProfileModal.form.city || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, city: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Country</label>
                <input
                  type="text"
                  value={editProfileModal.form.country || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, country: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Program Joining Date</label>
                <input
                  type="date"
                  value={editProfileModal.form.programJoiningDate || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, programJoiningDate: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
            </div>
          </div>

          {/* 2. Education */}
          <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-3.5 space-y-3">
            <h4 className="text-xs font-bold text-ink-900 uppercase tracking-wider">2. Education</h4>
            <div>
              <label className="field-label">Highest Qualification</label>
              <input
                type="text"
                value={editProfileModal.form.education || ''}
                onChange={(e) =>
                  setEditProfileModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, education: e.target.value },
                  }))
                }
                className="field-input"
                placeholder="e.g. Bachelor's Degree in Tech, Commerce, etc."
              />
            </div>
          </div>

          {/* 3. Employment & Career */}
          <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-3.5 space-y-3">
            <h4 className="text-xs font-bold text-ink-900 uppercase tracking-wider">3. Employment & Career</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Registration Work Status</label>
                <select
                  value={editProfileModal.form.workStatus || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, workStatus: e.target.value },
                    }))
                  }
                  className="field-input"
                >
                  <option value="">Not specified</option>
                  <option value="Student">Student</option>
                  <option value="Working">Working</option>
                  <option value="Professional">Professional</option>
                  <option value="Unemployed">Unemployed</option>
                  <option value="Career Gap">Career Gap</option>
                </select>
              </div>
              {editProfileModal.form.workStatus === 'Student' && (
                <>
                  <div>
                    <label className="field-label">College Name</label>
                    <input
                      type="text"
                      value={editProfileModal.form.collegeName || ''}
                      onChange={(e) =>
                        setEditProfileModal((prev) => ({
                          ...prev,
                          form: { ...prev.form, collegeName: e.target.value },
                        }))
                      }
                      className="field-input"
                    />
                  </div>
                  <div>
                    <label className="field-label">Department</label>
                    <input
                      type="text"
                      value={editProfileModal.form.department || ''}
                      onChange={(e) =>
                        setEditProfileModal((prev) => ({
                          ...prev,
                          form: { ...prev.form, department: e.target.value },
                        }))
                      }
                      className="field-input"
                    />
                  </div>
                  <div>
                    <label className="field-label">Year of Study</label>
                    <input
                      type="text"
                      value={editProfileModal.form.yearOfStudy || ''}
                      onChange={(e) =>
                        setEditProfileModal((prev) => ({
                          ...prev,
                          form: { ...prev.form, yearOfStudy: e.target.value },
                        }))
                      }
                      className="field-input"
                    />
                  </div>
                </>
              )}
              {(editProfileModal.form.workStatus === 'Working' ||
                editProfileModal.form.workStatus === 'Professional') && (
                <>
                  <div>
                    <label className="field-label">Organization Name</label>
                    <input
                      type="text"
                      value={editProfileModal.form.organizationName || ''}
                      onChange={(e) =>
                        setEditProfileModal((prev) => ({
                          ...prev,
                          form: { ...prev.form, organizationName: e.target.value },
                        }))
                      }
                      className="field-input"
                    />
                  </div>
                  <div>
                    <label className="field-label">Designation</label>
                    <input
                      type="text"
                      value={editProfileModal.form.designation || ''}
                      onChange={(e) =>
                        setEditProfileModal((prev) => ({
                          ...prev,
                          form: { ...prev.form, designation: e.target.value },
                        }))
                      }
                      className="field-input"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="field-label">Current Designation</label>
                <input
                  type="text"
                  value={editProfileModal.form.currentDesignation || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, currentDesignation: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Employment Status</label>
                <select
                  value={editProfileModal.form.employmentStatus || 'Fresher'}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, employmentStatus: e.target.value },
                    }))
                  }
                  className="field-input"
                >
                  <option value="Fresher">Fresher / College Student</option>
                  <option value="Currently Employed">Currently Employed</option>
                  <option value="Unemployed">Unemployed</option>
                  <option value="Career Break">Career Break</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="field-label">Current Company</label>
                <input
                  type="text"
                  value={editProfileModal.form.currentCompany || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, currentCompany: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Current CTC (LPA)</label>
                <input
                  type="text"
                  value={editProfileModal.form.currentCtc || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, currentCtc: e.target.value },
                    }))
                  }
                  className="field-input"
                  placeholder="e.g. 6.5"
                />
              </div>
              <div>
                <label className="field-label">Joining Date</label>
                <input
                  type="date"
                  value={editProfileModal.form.joiningDate || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, joiningDate: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Previous Company</label>
                <input
                  type="text"
                  value={editProfileModal.form.previousCompany || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, previousCompany: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
              <div>
                <label className="field-label">Previous Designation</label>
                <input
                  type="text"
                  value={editProfileModal.form.previousDesignation || ''}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, previousDesignation: e.target.value },
                    }))
                  }
                  className="field-input"
                />
              </div>
            </div>

            <div className="pt-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-ink-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editProfileModal.form.hasCareerGap)}
                  onChange={(e) =>
                    setEditProfileModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, hasCareerGap: e.target.checked },
                    }))
                  }
                  className="rounded border-ink-300 text-primary-600"
                />
                Learner has Career Gap
              </label>
              {editProfileModal.form.hasCareerGap && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    placeholder="Gap Duration (e.g. 1 year)"
                    value={editProfileModal.form.careerGapDuration || ''}
                    onChange={(e) =>
                      setEditProfileModal((prev) => ({
                        ...prev,
                        form: { ...prev.form, careerGapDuration: e.target.value },
                      }))
                    }
                    className="field-input"
                  />
                  <input
                    type="text"
                    placeholder="Reason for Gap"
                    value={editProfileModal.form.careerGapReason || ''}
                    onChange={(e) =>
                      setEditProfileModal((prev) => ({
                        ...prev,
                        form: { ...prev.form, careerGapReason: e.target.value },
                      }))
                    }
                    className="field-input"
                  />
                </div>
              )}
            </div>
          </div>

          {/* 4. Goals & Headline */}
          <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-3.5 space-y-3">
            <h4 className="text-xs font-bold text-ink-900 uppercase tracking-wider">4. Goals & Learning Objectives</h4>
            <div>
              <label className="field-label">Headline</label>
              <input
                type="text"
                value={editProfileModal.form.headline || ''}
                onChange={(e) =>
                  setEditProfileModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, headline: e.target.value },
                  }))
                }
                className="field-input"
              />
            </div>
            <div>
              <label className="field-label">Learning Objectives</label>
              <textarea
                rows={2}
                value={editProfileModal.form.learningObjectives || ''}
                onChange={(e) =>
                  setEditProfileModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, learningObjectives: e.target.value },
                  }))
                }
                className="field-input resize-y"
              />
            </div>
          </div>

          {/* 5. Documents (Drive Links) */}
          <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-3.5 space-y-3">
            <h4 className="text-xs font-bold text-ink-900 uppercase tracking-wider">5. Documents (Google Drive Links)</h4>
            <div>
              <label className="field-label">Resume Drive URL</label>
              <input
                type="url"
                value={editProfileModal.form.resumeUrl || ''}
                onChange={(e) =>
                  setEditProfileModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, resumeUrl: e.target.value },
                  }))
                }
                className="field-input"
                placeholder="https://drive.google.com/..."
              />
            </div>
            <div>
              <label className="field-label">Payment Receipt Drive URL</label>
              <input
                type="url"
                value={editProfileModal.form.paymentReceiptUrl || ''}
                onChange={(e) =>
                  setEditProfileModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, paymentReceiptUrl: e.target.value },
                  }))
                }
                className="field-input"
                placeholder="https://drive.google.com/..."
              />
            </div>
            <div>
              <label className="field-label">Payment Transaction Notes</label>
              <input
                type="text"
                value={editProfileModal.form.paymentReceiptNotes || ''}
                onChange={(e) =>
                  setEditProfileModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, paymentReceiptNotes: e.target.value },
                  }))
                }
                className="field-input"
                placeholder="e.g. UTR / Transaction ID"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-ink-100">
            <Button
              type="button"
              variant="outline"
              disabled={editProfileModal.saving}
              onClick={() => setEditProfileModal({ open: false, saving: false, form: {} })}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={editProfileModal.saving}>
              Save &amp; Sync to Sheets
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/admin/learners"
      className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary-700 hover:text-primary-800"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      All learners
    </Link>
  );
}

function Detail({ icon: Icon, label, children }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <Icon
        className="mt-0.5 h-4 w-4 shrink-0 text-ink-400"
        aria-hidden="true"
      />

      <div className="min-w-0">
        <dt className="text-[12px] text-ink-500">{label}</dt>
        <dd className="mt-0.5 break-words text-[13.5px] text-ink-800">
          {children}
        </dd>
      </div>
    </div>
  );
}
