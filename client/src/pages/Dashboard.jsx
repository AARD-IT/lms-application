import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  KeyRound,
  Laptop,
  Lock,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import StatsCard from '../components/dashboard/StatsCard.jsx';
import EventAnnouncement from '../components/dashboard/EventAnnouncement.jsx';
import ContinueLearning from '../components/dashboard/ContinueLearning.jsx';
import RecentActivity from '../components/dashboard/RecentActivity.jsx';
import RecommendedCourses from '../components/dashboard/RecommendedCourses.jsx';
import LearningGoals from '../components/dashboard/LearningGoals.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Button from '../components/common/Button.jsx';
import Skeleton from '../components/common/Skeleton.jsx';
import { ErrorState } from '../components/States.jsx';
import useLearningData from '../hooks/useLearningData.js';
import useWishlist from '../hooks/useWishlist.js';
import { useAuth } from '../context/AuthContext.jsx';
import { getActivationStatus, getOrCreateDeviceId, toErrorMessage } from '../api/client.js';
import { formatWatchTime, recommendFrom } from '../utils/course.js';

function DashboardSkeleton() {
  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-36 rounded-card" />
        ))}
      </div>
      <Skeleton className="h-56 rounded-card" />
      <Skeleton className="h-72 rounded-card" />
    </div>
  );
}

export default function Dashboard() {
  const { student, activateWithPin } = useAuth();
  const { ids: wishlist, toggle: toggleWishlist } = useWishlist();

  const {
    courses,
    status,
    error,
    reload,
    continueCourse,
    nextLesson,
    lessonsFor,
    totalLessons,
    completedLessonCount,
    lessonsRemaining,
    watchedSeconds,
    startedCourses,
    completedCourses,
    activity,
    completedThisWeek,
  } = useLearningData();

  const [activationStatus, setActivationStatus] = useState(null);
  const [activationLoading, setActivationLoading] = useState(false);
  const [pinDigits, setPinDigits] = useState(['', '', '', '']);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');
  const digitRefs = [useRef(null), useRef(null), useRef(null), useRef(null)];

  useEffect(() => {
    if (!student || student.role === 'admin') {
      setActivationStatus(null);
      return undefined;
    }
    let cancelled = false;
    setActivationLoading(true);
    getActivationStatus()
      .then((data) => {
        if (!cancelled) setActivationStatus(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setActivationLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [student]);

  const handleDigitChange = (idx, value) => {
    const cleaned = value.replace(/\D/g, '').slice(-1);
    const next = [...pinDigits];
    next[idx] = cleaned;
    setPinDigits(next);
    setPinError('');
    if (cleaned && idx < 3) {
      digitRefs[idx + 1]?.current?.focus();
    }
  };

  const handleDigitKeyDown = (idx, e) => {
    if (e.key === 'Backspace' && !pinDigits[idx] && idx > 0) {
      digitRefs[idx - 1]?.current?.focus();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      digitRefs[idx - 1]?.current?.focus();
    } else if (e.key === 'ArrowRight' && idx < 3) {
      digitRefs[idx + 1]?.current?.focus();
    }
  };

  const handlePinPaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 4);
    if (!pasted) return;
    const next = ['', '', '', ''];
    for (let i = 0; i < pasted.length; i++) next[i] = pasted[i];
    setPinDigits(next);
    setPinError('');
    digitRefs[Math.min(pasted.length, 3)]?.current?.focus();
  };

  const handleActivatePinSubmit = async (e) => {
    e.preventDefault();
    const fullPin = pinDigits.join('');
    if (fullPin.length !== 4) {
      setPinError('Please enter all 4 digits of your category activation PIN.');
      return;
    }
    setPinError('');
    setPinSuccess('');
    setPinSubmitting(true);
    try {
      const result = await activateWithPin({
        email: student.email,
        pin: fullPin,
        deviceId: getOrCreateDeviceId(),
        deviceInfo: {
          userAgent: navigator.userAgent,
          platform: navigator.platform || '',
          screen: `${window.screen.width}x${window.screen.height}`,
        },
      });
      setPinSuccess(result?.message || 'Package activated! Your authorized courses are unlocked.');
      setPinDigits(['', '', '', '']);
      try {
        const fresh = await getActivationStatus();
        setActivationStatus(fresh);
      } catch {}
      reload();
    } catch (err) {
      setPinError(toErrorMessage(err, 'Activation failed. Verify your category PIN and eligibility.'));
    } finally {
      setPinSubmitting(false);
    }
  };

  const firstName = (student?.name || 'there').split(' ')[0];
  usePageMeta(undefined, `You have ${lessonsRemaining} lessons left across your courses.`);

  const recommended = useMemo(() => recommendFrom(courses, 3), [courses]);

  if (status === 'loading') return <DashboardSkeleton />;
  if (status === 'error') return <ErrorState message={error} />;

  /**
   * Every figure links to the page that holds its detail, so a student can
   * click straight from the number to the records behind it. The `?filter=`
   * values match the My Courses tabs — see pages/MyCourses.jsx.
   */
  const stats = [
    {
      icon: BookOpen,
      label: 'Courses enrolled',
      value: String(courses.length).padStart(2, '0'),
      hint: `${startedCourses.length} started`,
      tone: 'primary',
      to: '/my-courses',
    },
    {
      icon: GraduationCap,
      label: 'Courses completed',
      value: String(completedCourses.length).padStart(2, '0'),
      tone: 'success',
      progress: courses.length ? (completedCourses.length / courses.length) * 100 : 0,
      to: '/my-courses?filter=completed',
    },
    {
      icon: Clock,
      label: 'Time learned',
      value: formatWatchTime(watchedSeconds),
      hint: `${completedLessonCount} of ${totalLessons} lessons done`,
      tone: 'warning',
      to: '/progress',
    },
    {
      icon: Award,
      label: 'Certificates',
      value: String(completedCourses.length).padStart(2, '0'),
      hint: completedCourses.length ? 'Ready to download' : 'Finish a course to earn one',
      tone: 'neutral',
      to: '/certificates',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Greeting is duplicated here for small screens, where the sticky
          header collapses its subtitle. */}
      <div className="sm:hidden">
        <h2 className="text-xl font-bold text-ink-900">Hi {firstName} 👋</h2>
        <p className="mt-1 text-sm text-ink-500">Continue your learning journey.</p>
      </div>

      <section aria-label="Learning statistics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <StatsCard key={stat.label} {...stat} />
        ))}
      </section>

      <EventAnnouncement />

      {/* Authenticated Package & Category PIN Activation Section */}
      {student?.role !== 'admin' && !activationLoading && activationStatus && (
        <section
          aria-label="Package and Category PIN Activation"
          className={`card overflow-hidden border ${
            activationStatus.isActivated
              ? 'border-emerald-200 bg-emerald-50/40'
              : 'border-primary-200 bg-white'
          }`}
        >
          {activationStatus.isActivated ? (
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-ink-900">Package Activation Complete</h2>
                      {activationStatus.pinCategory && (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                          Category {activationStatus.pinCategory}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-ink-600">
                      {activationStatus.packageName
                        ? `${activationStatus.packageName} is active on this device.`
                        : 'Your course package access is active on this device.'}{' '}
                      Log out properly when finished if you need to switch to another device later.
                    </p>
                  </div>
                </div>
                <Button to="/my-courses" size="sm" variant="secondary" className="shrink-0">
                  Go to My Courses
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>

              {(courses.length > 0 || activationStatus.authorizedCourses?.length > 0) && (
                <div className="rounded-xl border border-emerald-200/80 bg-white/80 p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
                    Authorized Courses ({courses.length || activationStatus.authorizedCourses.length}) — Access Active
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(courses.length > 0 ? courses : activationStatus.authorizedCourses).map((c) => (
                      <Link
                        key={c._id || c.id}
                        to={`/my-courses/${c._id || c.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-ink-100 bg-surface-muted px-2.5 py-1 text-xs font-medium text-ink-800 transition hover:border-primary-300 hover:text-primary-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        <span>{c.title}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {activationStatus.enrolledProgram && (
                <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                        Enrolled Program &amp; Benefits
                      </p>
                      <h3 className="text-sm font-bold text-[#101827]">
                        {activationStatus.enrolledProgram.programName}
                      </h3>
                    </div>
                    {activationStatus.enrolledProgram.couponCode && (
                      <span className="rounded-md bg-[#4361EE]/10 px-2 py-0.5 font-mono text-[11px] font-bold text-[#4361EE]">
                        {activationStatus.enrolledProgram.couponCode}
                      </span>
                    )}
                  </div>

                  {activationStatus.enrolledProgram.programDomains?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {activationStatus.enrolledProgram.programDomains.map((d) => (
                        <span
                          key={d}
                          className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#1E293B]"
                        >
                          {d}
                        </span>
                      ))}
                    </div>
                  )}

                  {activationStatus.enrolledProgram.programBenefits?.length > 0 && (
                    <ul className="grid gap-1.5 text-xs text-[#1E293B] sm:grid-cols-2">
                      {activationStatus.enrolledProgram.programBenefits.map((b) => (
                        <li key={b} className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {(activationStatus.enrolledProgram.hasInternship ||
                    activationStatus.enrolledProgram.hasPlacementSupport) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                      {activationStatus.enrolledProgram.hasInternship && (
                        <span className="rounded-md bg-[#06B6D4]/12 px-2.5 py-1 font-semibold text-[#0E7490]">
                          {activationStatus.enrolledProgram.internshipDurationDays
                            ? `Internship Benefit: ${activationStatus.enrolledProgram.internshipDurationDays} Days`
                            : 'Internship Opportunities Included'}
                        </span>
                      )}
                      {activationStatus.enrolledProgram.hasPlacementSupport && (
                        <span className="rounded-md bg-[#7C3AED]/10 px-2.5 py-1 font-semibold text-[#7C3AED]">
                          Placement Opportunities (Subject to LMS Placement Policy)
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.35fr_1fr] lg:items-center">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-900">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    PIN Activation Required
                  </span>
                  {activationStatus.packageName && (
                    <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-[11px] font-semibold text-primary-700">
                      {activationStatus.packageName}
                      {activationStatus.pinCategory ? ` (Category ${activationStatus.pinCategory})` : ''}
                    </span>
                  )}
                </div>

                <h2 className="text-lg font-bold text-ink-900">
                  Activate Your Course Category Inside the Dashboard
                </h2>
                <p className="text-sm leading-relaxed text-ink-600">
                  If you are an enrolled candidate, enter your assigned 4-digit Category Activation PIN to unlock your courses and bind your active device session. Your access remains restricted to one active device at a time.
                </p>

                {activationStatus.authorizedCourses?.length > 0 && (
                  <div className="rounded-xl border border-ink-100 bg-surface-muted p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
                      Authorized Courses Ready to Unlock ({activationStatus.authorizedCourses.length})
                    </p>
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {activationStatus.authorizedCourses.map((c) => (
                        <li
                          key={c._id || c.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-800"
                        >
                          <Lock className="h-3 w-3 text-amber-600" aria-hidden="true" />
                          <span>{c.title}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-ink-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Laptop className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                    Single-device protection active (log out before switching devices)
                  </span>
                  <Link
                    to="/activate"
                    className="font-semibold text-primary-700 hover:text-primary-800 underline"
                  >
                    Open full activation page &rarr;
                  </Link>
                </div>
              </div>

              <form
                onSubmit={handleActivatePinSubmit}
                className="space-y-3 rounded-xl border border-ink-200 bg-surface-muted/70 p-4"
              >
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-primary-600" aria-hidden="true" />
                  <span className="text-xs font-bold text-ink-900">Enter 4-Digit Category PIN</span>
                </div>
                <p className="text-[11px] text-ink-500">
                  Signed in as <span className="font-medium text-ink-700">{student.email}</span>
                </p>

                <div className="grid grid-cols-4 gap-2" onPaste={handlePinPaste}>
                  {pinDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={digitRefs[idx]}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                      disabled={pinSubmitting}
                      aria-label={`Dashboard activation PIN digit ${idx + 1}`}
                      className="h-11 w-full rounded-lg border border-ink-200 bg-white text-center font-mono text-lg font-bold text-ink-900 transition focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:opacity-50"
                    />
                  ))}
                </div>

                {pinError && (
                  <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-red-600">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{pinError}</span>
                  </p>
                )}
                {pinSuccess && (
                  <p className="flex items-start gap-1.5 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{pinSuccess}</span>
                  </p>
                )}

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="submit"
                    size="sm"
                    fullWidth
                    loading={pinSubmitting}
                    disabled={pinSubmitting}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Activate Access
                  </Button>
                  <Button to="/courses?tab=packages" size="sm" variant="secondary" fullWidth>
                    View Packages
                  </Button>
                </div>
              </form>
            </div>
          )}
        </section>
      )}

      {continueCourse ? (
        <ContinueLearning
          course={continueCourse}
          nextLesson={nextLesson}
          lessonCount={lessonsFor(continueCourse._id).length}
        />
      ) : (
        <EmptyState
          icon={Trophy}
          title="No courses yet"
          description="Browse the catalogue and enrol in your first course to get started."
          action={<Button to="/courses">Browse courses</Button>}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <RecentActivity items={activity} />
        <LearningGoals
          completedThisWeek={completedThisWeek}
          watchedSeconds={watchedSeconds}
          lessonsRemaining={lessonsRemaining}
        />
      </div>

      <RecommendedCourses
        courses={recommended}
        wishlist={wishlist}
        onToggleSave={toggleWishlist}
      />
    </div>
  );
}
