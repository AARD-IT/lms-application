import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  KeyRound,
  Laptop,
  Lock,
  PieChart,
  PlayCircle,
  ShieldCheck,
  Tag,
  Trophy,
} from 'lucide-react';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import EventAnnouncement from '../components/dashboard/EventAnnouncement.jsx';
import CourseThumbnail from '../components/courses/CourseThumbnail.jsx';
import ProgressBar from '../components/common/ProgressBar.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import Button from '../components/common/Button.jsx';
import Skeleton from '../components/common/Skeleton.jsx';
import { ErrorState } from '../components/States.jsx';
import useLearningData from '../hooks/useLearningData.js';
import { useAuth } from '../context/AuthContext.jsx';
import {
  activateWithCoupon,
  getActivationStatus,
  getCertificates,
  getMyPaymentSummary,
  toErrorMessage,
} from '../api/client.js';
import { courseStatus, formatHours, formatWatchTime } from '../utils/course.js';
import { formatDuration } from '../utils/format.js';

const COURSE_STATUS_META = {
  completed: { label: 'Completed', pill: 'bg-[#06B6D4]/12 text-[#0E7490]' },
  'in-progress': { label: 'In Progress', pill: 'bg-[#4361EE]/10 text-[#4361EE]' },
  'not-started': { label: 'Not Started', pill: 'bg-[#F1F5F9] text-[#1E293B]' },
};

function buildLast7DaysActivity(allLessons = []) {
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    days.push({
      key,
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      seconds: 0,
      lessons: 0,
    });
  }

  const byKey = new Map(days.map((day) => [day.key, day]));
  for (const lesson of allLessons) {
    const p = lesson?.progress;
    if (!p?.updatedAt) continue;
    const watched = Math.max(0, Number(p.watchedSeconds) || 0);
    if (watched <= 0) continue;
    const d = new Date(p.updatedAt);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bucket = byKey.get(key);
    if (bucket) {
      bucket.seconds += watched;
      bucket.lessons += 1;
    }
  }

  return days.map((d) => ({
    ...d,
    minutes: Math.round(d.seconds / 60),
  }));
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-32 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
      <Skeleton className="h-56 rounded-2xl" />
    </div>
  );
}

export default function Dashboard() {
  const { student } = useAuth();
  const {
    courses,
    allLessons,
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
    overallProgress,
    startedCourses,
    completedCourses,
  } = useLearningData();

  const [activationStatus, setActivationStatus] = useState(null);
  const [activationLoading, setActivationLoading] = useState(false);
  const [paymentSummary, setPaymentSummary] = useState(null);
  const [certificatesCount, setCertificatesCount] = useState(null);
  const [activationCode, setActivationCode] = useState('');
  const [couponSubmitting, setCouponSubmitting] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [couponSuccess, setCouponSuccess] = useState('');
  const [hoveredSlice, setHoveredSlice] = useState(null);
  const [hoveredBarIdx, setHoveredBarIdx] = useState(null);

  useEffect(() => {
    if (!student || student.role === 'admin') {
      setActivationStatus(null);
      setPaymentSummary(null);
      setCertificatesCount(null);
      return undefined;
    }
    let cancelled = false;
    setActivationLoading(true);
    Promise.all([
      getActivationStatus().catch(() => null),
      getMyPaymentSummary().catch(() => null),
      getCertificates().catch(() => null),
    ])
      .then(([actData, payData, certList]) => {
        if (cancelled) return;
        if (actData) setActivationStatus(actData);
        if (payData) setPaymentSummary(payData);
        if (Array.isArray(certList)) setCertificatesCount(certList.length);
      })
      .finally(() => {
        if (!cancelled) setActivationLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [student]);

  const handleActivateCouponSubmit = async (e) => {
    e.preventDefault();
    const cleanCode = activationCode.trim().toUpperCase();
    if (!cleanCode) {
      setCouponError('Please enter your verified coupon code.');
      return;
    }
    setCouponError('');
    setCouponSuccess('');
    setCouponSubmitting(true);
    try {
      const result = await activateWithCoupon({ code: cleanCode });
      setCouponSuccess(result?.message || 'Courses activated! Your permitted courses are unlocked.');
      setActivationCode('');
      try {
        const fresh = await getActivationStatus();
        setActivationStatus(fresh);
      } catch {
        /* ignore refresh error */
      }
      reload();
    } catch (err) {
      setCouponError(toErrorMessage(err, 'Activation failed. Verify your coupon code and eligibility.'));
    } finally {
      setCouponSubmitting(false);
    }
  };

  const firstName = (student?.name || 'there').split(' ')[0];
  usePageMeta(undefined, `You have ${lessonsRemaining} lessons left across your courses.`);

  // Lesson progress distribution for the My Learning Progress donut chart
  const progressSplit = useMemo(() => {
    let completed = 0;
    let inProgress = 0;
    let notStarted = 0;
    for (const l of allLessons) {
      const p = l.progress;
      if (p?.completed) completed += 1;
      else if (p && ((Number(p.watchedSeconds) || 0) > 0 || (Number(p.percent) || 0) > 0)) inProgress += 1;
      else notStarted += 1;
    }
    const denom = Math.max(1, completed + inProgress + notStarted);
    return {
      total: completed + inProgress + notStarted,
      segments: [
        {
          key: 'completed',
          label: 'Completed Lessons',
          count: completed,
          percent: totalLessons > 0 ? Math.round((completed / denom) * 1000) / 10 : 0,
          color: '#4361EE',
        },
        {
          key: 'in_progress',
          label: 'In-Progress Lessons',
          count: inProgress,
          percent: totalLessons > 0 ? Math.round((inProgress / denom) * 1000) / 10 : 0,
          color: '#06B6D4',
        },
        {
          key: 'not_started',
          label: 'Not-Started Lessons',
          count: notStarted,
          percent: totalLessons > 0 ? Math.round((notStarted / denom) * 1000) / 10 : 0,
          color: '#CBD5E1',
        },
      ],
    };
  }, [allLessons, totalLessons]);

  const dailyActivity = useMemo(() => buildLast7DaysActivity(allLessons), [allLessons]);
  const hasAny7dActivity = dailyActivity.some((d) => d.seconds > 0);
  const maxDaySeconds = Math.max(60, ...dailyActivity.map((d) => d.seconds));

  // Most recently touched unfinished lesson for Continue Learning, preserving saved position vs watched %
  const lastAccessedLesson = useMemo(() => {
    const recentUnfinished = allLessons
      .filter((l) => l.progress?.updatedAt && !l.progress?.completed)
      .sort((a, b) => new Date(b.progress.updatedAt) - new Date(a.progress.updatedAt))[0];
    return recentUnfinished || nextLesson || null;
  }, [allLessons, nextLesson]);

  const activeContinueCourse = lastAccessedLesson?.course || continueCourse;

  if (status === 'loading') return <DashboardSkeleton />;
  if (status === 'error') return <ErrorState message={error} />;

  const earnedCertificates = certificatesCount ?? completedCourses.length;
  const courseCompletionRate = courses.length
    ? Math.round((completedCourses.length / courses.length) * 100)
    : 0;

  const kpiCards = [
    {
      label: 'Courses Enrolled',
      value: String(courses.length).padStart(2, '0'),
      icon: BookOpen,
      iconTone: 'bg-[#4361EE]/10 text-[#4361EE]',
      badge: `${startedCourses.length} active`,
      desc: `${courses.length - startedCourses.length} not started yet`,
      to: '/my-courses',
    },
    {
      label: 'Courses Completed',
      value: String(completedCourses.length).padStart(2, '0'),
      icon: GraduationCap,
      iconTone: 'bg-[#06B6D4]/12 text-[#0891B2]',
      badge: `${courseCompletionRate}% complete`,
      desc: courses.length ? `Of ${courses.length} assigned courses` : 'No courses assigned yet',
      to: '/my-courses?filter=completed',
    },
    {
      label: 'Time Learned',
      value: formatWatchTime(watchedSeconds),
      icon: Clock,
      iconTone: 'bg-[#7C3AED]/10 text-[#7C3AED]',
      badge: `${completedLessonCount}/${totalLessons} lessons`,
      desc: `${lessonsRemaining} lessons remaining`,
      to: '/progress',
    },
    {
      label: 'Certificates Earned',
      value: String(earnedCertificates).padStart(2, '0'),
      icon: Award,
      iconTone: 'bg-[#101827] text-white',
      badge: earnedCertificates > 0 ? 'Available' : 'In progress',
      desc: earnedCertificates > 0 ? 'Ready to view or download' : 'Complete a course to earn one',
      to: '/certificates',
    },
  ];

  // Donut geometry
  const donutR = 58;
  const donutStroke = 20;
  const donutCirc = 2 * Math.PI * donutR;
  let offsetAcc = 0;
  const donutArcs = progressSplit.segments.map((seg) => {
    const len = progressSplit.total > 0 ? (seg.count / progressSplit.total) * donutCirc : 0;
    const arc = {
      ...seg,
      dashArray: `${Math.max(0, len)} ${donutCirc}`,
      dashOffset: -offsetAcc,
    };
    offsetAcc += len;
    return arc;
  });
  const activeDonutSeg = progressSplit.segments.find((s) => s.key === hoveredSlice);

  // Resume details for Continue Learning
  const continueLessonDuration = Math.max(
    Number(lastAccessedLesson?.duration) || 0,
    Number(lastAccessedLesson?.progress?.duration) || 0
  );
  const continuePosition = Number(lastAccessedLesson?.progress?.position) || 0;
  const continueWatchedPct = Math.min(100, Math.max(0, Math.round(lastAccessedLesson?.progress?.percent || 0)));
  const continueTarget =
    activeContinueCourse && lastAccessedLesson
      ? `/learn/${activeContinueCourse._id}/${lastAccessedLesson._id}`
      : activeContinueCourse
      ? `/my-courses/${activeContinueCourse._id}`
      : '/courses';

  return (
    <div className="space-y-6">
      <div className="sm:hidden">
        <h2 className="text-xl font-bold text-[#101827]">Hi {firstName}</h2>
        <p className="mt-1 text-sm text-slate-500">Continue your learning journey.</p>
      </div>

      {/* 1. Top 4 KPI Cards */}
      <section aria-label="Learning statistics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              to={card.to}
              aria-label={`${card.label}: ${card.value}`}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-[#4361EE]/40 hover:shadow-[0_8px_22px_rgba(16,24,39,0.07)]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${card.iconTone}`}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="inline-flex items-center rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E293B] tabular-nums">
                    {card.badge}
                  </span>
                </div>
                <p className="mt-3.5 text-[13px] font-medium text-[#1E293B]/75">{card.label}</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-[#101827] tabular-nums">{card.value}</p>
              </div>
              <p className="mt-3 border-t border-[#F1F5F9] pt-2.5 text-[11.5px] font-medium text-slate-500">
                {card.desc}
              </p>
            </Link>
          );
        })}
      </section>

      <EventAnnouncement />

      {/* 2. My Learning Progress Donut + Learning Activity Last 7 Days Bar Chart */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-label="My Learning Progress"
          className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
                <PieChart className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-[#101827]">My Learning Progress</h2>
                <p className="mt-0.5 text-[12px] text-slate-500">
                  {completedCourses.length} completed · {startedCourses.length} started across {courses.length} courses
                </p>
              </div>
            </div>
            <Link to="/progress" className="text-[12.5px] font-semibold text-[#4361EE] hover:text-[#3451D1]">
              Full report
            </Link>
          </div>

          <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row">
            <div className="relative flex shrink-0 items-center justify-center">
              <svg viewBox="0 0 164 164" className="h-40 w-40 -rotate-90" role="img" aria-label="Learning progress donut chart">
                <circle cx="82" cy="82" r={donutR} fill="none" stroke="#F1F5F9" strokeWidth={donutStroke} />
                {progressSplit.total > 0 &&
                  donutArcs.map(
                    (arc) =>
                      arc.count > 0 && (
                        <circle
                          key={arc.key}
                          cx="82"
                          cy="82"
                          r={donutR}
                          fill="none"
                          stroke={arc.color}
                          strokeWidth={hoveredSlice === arc.key ? donutStroke + 4 : donutStroke}
                          strokeDasharray={arc.dashArray}
                          strokeDashoffset={arc.dashOffset}
                          className="cursor-pointer transition-all duration-200"
                          opacity={hoveredSlice && hoveredSlice !== arc.key ? 0.5 : 1}
                          onMouseEnter={() => setHoveredSlice(arc.key)}
                          onMouseLeave={() => setHoveredSlice(null)}
                        />
                      )
                  )}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-bold text-[#101827] tabular-nums">
                  {activeDonutSeg ? activeDonutSeg.count : `${overallProgress}%`}
                </span>
                <span className="mt-0.5 text-[11px] font-medium text-slate-500">
                  {activeDonutSeg ? `${activeDonutSeg.percent}%` : 'Overall'}
                </span>
              </div>
            </div>

            <ul className="w-full min-w-0 flex-1 space-y-2.5">
              {progressSplit.segments.map((seg) => (
                <li
                  key={seg.key}
                  onMouseEnter={() => setHoveredSlice(seg.key)}
                  onMouseLeave={() => setHoveredSlice(null)}
                  className="flex items-center justify-between gap-3 rounded-xl bg-[#F1F5F9]/75 px-3.5 py-2.5 transition hover:bg-[#F1F5F9]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                    <span className="truncate text-[12.5px] font-medium text-[#1E293B]">{seg.label}</span>
                  </span>
                  <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
                    <strong className="text-[13.5px] font-bold text-[#101827]">{seg.count}</strong>
                    <span className="w-11 text-right text-[11.5px] text-slate-500">{seg.percent}%</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          aria-label="Learning Activity Last 7 Days"
          className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#06B6D4]/12 text-[#0891B2]">
                <BarChart3 className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-[#101827]">Learning Activity – Last 7 Days</h2>
                <p className="mt-0.5 text-[12px] text-slate-500">
                  Genuine watched duration grouped by latest lesson activity date
                </p>
              </div>
            </div>
          </div>

          {!hasAny7dActivity ? (
            <div className="mt-5 grid h-48 place-items-center rounded-xl bg-[#F1F5F9]/70 px-6 text-center">
              <div>
                <p className="text-sm font-semibold text-[#1E293B]">No video activity in the last 7 days</p>
                <p className="mt-1 text-xs text-slate-500">
                  Watch a lesson video to track your daily study minutes here.
                </p>
              </div>
            </div>
          ) : (
            <div className="relative mt-5">
              <div className="grid h-44 grid-cols-7 items-end gap-2.5 rounded-xl bg-[#F1F5F9]/55 px-3 pb-3 pt-6">
                {dailyActivity.map((day, idx) => {
                  const pct = day.seconds > 0 ? Math.max(8, Math.round((day.seconds / maxDaySeconds) * 100)) : 0;
                  const isHovered = hoveredBarIdx === idx;
                  return (
                    <div
                      key={day.key}
                      onMouseEnter={() => setHoveredBarIdx(idx)}
                      onMouseLeave={() => setHoveredBarIdx(null)}
                      className="relative flex h-full flex-col items-center justify-end gap-1.5"
                    >
                      {isHovered && (
                        <div className="pointer-events-none absolute -top-2 z-10 whitespace-nowrap rounded-lg bg-[#101827] px-2.5 py-1.5 text-[11px] text-white shadow-lg">
                          <p className="font-semibold">{day.dateLabel}</p>
                          <p className="tabular-nums text-[#06B6D4]">
                            {formatWatchTime(day.seconds)} · {day.lessons} lesson{day.lessons === 1 ? '' : 's'}
                          </p>
                        </div>
                      )}
                      <span className="text-[10.5px] font-semibold text-[#1E293B] tabular-nums">
                        {day.seconds > 0 ? `${Math.max(1, day.minutes)}m` : ''}
                      </span>
                      <div className="flex w-full max-w-[34px] flex-1 items-end">
                        <div
                          className="w-full rounded-t-lg transition-all duration-300"
                          style={{
                            height: `${pct}%`,
                            minHeight: day.seconds > 0 ? '6px' : '2px',
                            backgroundColor:
                              day.seconds > 0 ? (isHovered ? '#06B6D4' : '#4361EE') : '#E2E8F0',
                          }}
                        />
                      </div>
                      <span className="text-[11px] font-medium text-slate-500">{day.dateLabel}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 3. Continue Learning (Prominent Card preserving saved playback position vs watched %) */}
      {activeContinueCourse ? (
        <section
          aria-labelledby="continue-learning-heading"
          className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_2px_10px_rgba(16,24,39,0.04)]"
        >
          <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-6">
            <div className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-xl bg-[#F1F5F9] sm:w-56">
              <CourseThumbnail course={activeContinueCourse} />
              <span className="absolute inset-0 grid place-items-center bg-[#101827]/25">
                <PlayCircle className="h-10 w-10 text-white drop-shadow" aria-hidden="true" />
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-[#4361EE]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#4361EE]">
                  Continue Learning
                </span>
                {activeContinueCourse.category && (
                  <span className="text-xs font-medium text-slate-500">{activeContinueCourse.category}</span>
                )}
              </div>

              <h2 id="continue-learning-heading" className="mt-2 text-lg font-bold text-[#101827]">
                {activeContinueCourse.title}
              </h2>

              <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-[#1E293B]">
                <PlayCircle className="h-3.5 w-3.5 text-[#4361EE]" aria-hidden="true" />
                {lastAccessedLesson ? (
                  <span>
                    Lesson {lastAccessedLesson.order}: <strong className="font-semibold">{lastAccessedLesson.title}</strong>
                  </span>
                ) : (
                  <span>All lessons completed</span>
                )}
              </p>

              <div className="mt-3.5 flex flex-wrap items-center gap-3 text-xs">
                {lastAccessedLesson && continueLessonDuration > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F1F5F9] px-2.5 py-1 font-medium text-[#1E293B] tabular-nums">
                    Saved position: <strong className="text-[#101827]">{formatDuration(continuePosition)}</strong> /{' '}
                    {formatDuration(continueLessonDuration)}
                  </span>
                )}
                {lastAccessedLesson && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#4361EE]/10 px-2.5 py-1 font-semibold text-[#4361EE] tabular-nums">
                    {continueWatchedPct}% watched
                  </span>
                )}
                {formatHours(activeContinueCourse.hours) && (
                  <span className="text-slate-500">{formatHours(activeContinueCourse.hours)} total</span>
                )}
              </div>

              <div className="mt-3 max-w-lg">
                <div className="mb-1 flex items-center justify-between text-[11.5px] font-medium text-slate-500">
                  <span>
                    Course progress ({activeContinueCourse.completedLessons ?? 0}/
                    {lessonsFor(activeContinueCourse._id).length || activeContinueCourse.lessonCount || 0} lessons)
                  </span>
                  <span className="font-semibold text-[#101827] tabular-nums">{activeContinueCourse.progress}%</span>
                </div>
                <ProgressBar value={activeContinueCourse.progress} label={`${activeContinueCourse.title} progress`} />
              </div>
            </div>

            <Button to={continueTarget} size="lg" className="w-full shrink-0 bg-[#4361EE] hover:bg-[#3451D1] sm:w-auto">
              Resume Learning
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </section>
      ) : (
        <EmptyState
          icon={Trophy}
          title="No courses yet"
          description="Browse the catalogue and enrol in your first course to get started."
          action={<Button to="/courses">Browse courses</Button>}
        />
      )}

      {/* 4. Package Activation Section (only when package activation metadata exists) */}
      {student?.role !== 'admin' && !activationLoading && activationStatus && (
        <section
          aria-label="Package Activation Status"
          className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_2px_10px_rgba(16,24,39,0.04)]"
        >
          {activationStatus.isActivated ? (
            <div className="space-y-4 p-5 sm:p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#06B6D4]/12 text-[#0891B2]">
                    <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-[#101827]">
                        {activationStatus.packageName || 'Package Activation Complete'}
                      </h2>
                      {activationStatus.pinCategory && (
                        <span className="rounded-full bg-[#4361EE]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#4361EE]">
                          Category {activationStatus.pinCategory}
                        </span>
                      )}
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                        Access Active
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">
                      Device activation is complete and your authorized courses are unlocked.
                    </p>
                  </div>
                </div>
                <Button to="/my-courses" size="sm" variant="secondary" className="shrink-0">
                  Go to My Courses
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>

              {(courses.length > 0 || activationStatus.authorizedCourses?.length > 0) && (
                <div className="rounded-xl bg-[#F1F5F9]/75 p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Authorized Courses ({courses.length || activationStatus.authorizedCourses.length})
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {(courses.length > 0 ? courses : activationStatus.authorizedCourses).map((c) => (
                      <Link
                        key={c._id || c.id}
                        to={`/my-courses/${c._id || c.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-[#1E293B] transition hover:border-[#4361EE]/50 hover:text-[#4361EE]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#06B6D4]" aria-hidden="true" />
                        <span>{c.title}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {activationStatus.enrolledProgram && (
                <div className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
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
                  {activationStatus.enrolledProgram.programBenefits?.length > 0 && (
                    <ul className="grid gap-1.5 text-xs text-[#1E293B] sm:grid-cols-2">
                      {activationStatus.enrolledProgram.programBenefits.map((b) => (
                        <li key={b} className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4361EE]" aria-hidden="true" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                        activationStatus.portalAccess?.jobPortal
                          ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      {activationStatus.portalAccess?.jobPortal ? (
                        <CheckCircle2 className="h-3 w-3 text-indigo-600" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                      )}
                      AI Job Portal {activationStatus.portalAccess?.jobPortal ? 'Unlocked' : 'Locked'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                        activationStatus.portalAccess?.projectPortal
                          ? 'bg-teal-50 text-teal-800 border border-teal-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      {activationStatus.portalAccess?.projectPortal ? (
                        <CheckCircle2 className="h-3 w-3 text-teal-600" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                      )}
                      Project Portal {activationStatus.portalAccess?.projectPortal ? 'Unlocked' : 'Locked'}
                    </span>
                    {activationStatus.activeCoupon?.expiresAt ? (
                      <span className="text-slate-500">
                        Valid until{' '}
                        {new Date(activationStatus.activeCoupon.expiresAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    ) : activationStatus.portalAccess?.jobPortal || activationStatus.portalAccess?.projectPortal ? (
                      <span className="text-emerald-700 font-medium">Lifetime Access</span>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.35fr_1fr] lg:items-center">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-900">
                    <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                    Pending Activation
                  </span>
                  {activationStatus.packageName && (
                    <span className="rounded-full bg-[#4361EE]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#4361EE]">
                      {activationStatus.packageName}
                    </span>
                  )}
                  {activationStatus.pinCategory && (
                    <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E293B]">
                      Category {activationStatus.pinCategory}
                    </span>
                  )}
                </div>

                <h2 className="text-lg font-bold text-[#101827]">Activate Courses with Coupon Code</h2>
                <p className="text-sm leading-relaxed text-slate-600">
                  After external Razorpay payment verification, enter your admin-issued coupon code below to unlock your authorized courses.
                </p>

                {activationStatus.authorizedCourses?.length > 0 && (
                  <ul className="flex flex-wrap gap-2 pt-1">
                    {activationStatus.authorizedCourses.map((c) => (
                      <li
                        key={c._id || c.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-[#F1F5F9]/70 px-2.5 py-1 text-xs font-medium text-[#1E293B]"
                      >
                        <Lock className="h-3 w-3 text-amber-600" aria-hidden="true" />
                        <span>{c.title}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Laptop className="h-3.5 w-3.5 text-[#4361EE]" aria-hidden="true" />
                    Single-device session security active
                  </span>
                  <Link to="/activate" className="font-semibold text-[#4361EE] underline hover:text-[#3451D1]">
                    Open full activation page &rarr;
                  </Link>
                </div>
              </div>

              <form
                onSubmit={handleActivateCouponSubmit}
                className="space-y-3 rounded-xl border border-slate-200 bg-[#F1F5F9]/70 p-4"
              >
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[#4361EE]" aria-hidden="true" />
                  <span className="text-xs font-bold text-[#101827]">Enter Activation Coupon</span>
                </div>
                <input
                  type="text"
                  value={activationCode}
                  onChange={(e) => {
                    setActivationCode(e.target.value.toUpperCase());
                    if (couponError) setCouponError('');
                  }}
                  disabled={couponSubmitting}
                  placeholder="Enter your coupon code"
                  aria-label="Coupon code"
                  className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm font-bold uppercase tracking-wider text-[#101827] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20"
                />
                {couponError && (
                  <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-red-600">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{couponError}</span>
                  </p>
                )}
                {couponSuccess && (
                  <p className="flex items-start gap-1.5 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{couponSuccess}</span>
                  </p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button type="submit" size="sm" fullWidth loading={couponSubmitting} disabled={couponSubmitting}>
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Activate My Courses
                  </Button>
                  <Button to="/my-courses" size="sm" variant="secondary" fullWidth>
                    Go to My Courses
                  </Button>
                </div>
              </form>
            </div>
          )}
        </section>
      )}

      {/* Preserve existing Upgrade / Payment Summary notice when relevant */}
      {student?.role !== 'admin' && paymentSummary?.upgradeOffer?.eligible && (
        <section className="flex flex-col gap-3 rounded-2xl border border-[#7C3AED]/25 bg-[#7C3AED]/5 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#7C3AED]">Full LMS Upgrade Available</p>
            <p className="mt-0.5 text-sm font-bold text-[#101827]">
              {paymentSummary.upgradeOffer.targetPackageName} (₹
              {Number(paymentSummary.upgradeOffer.fullLmsPrice || 0).toLocaleString('en-IN')})
            </p>
            <p className="mt-0.5 text-xs text-slate-600">{paymentSummary.upgradeOffer.unlockSummary}</p>
          </div>
          <Button to={paymentSummary.upgradeOffer.ctaPath} size="sm" className="shrink-0 bg-[#7C3AED] hover:bg-[#6D28D9]">
            Upgrade to Full LMS
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </section>
      )}

      {/* 5. My Courses (Authorized courses only) */}
      <section aria-labelledby="my-courses-dashboard-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 id="my-courses-dashboard-heading" className="text-lg font-bold text-[#101827]">
              My Courses
            </h2>
            <p className="text-xs text-slate-500">
              {courses.length} authorized {courses.length === 1 ? 'course' : 'courses'} in your learning plan
            </p>
          </div>
          <Link to="/my-courses" className="text-sm font-semibold text-[#4361EE] hover:text-[#3451D1]">
            View all &rarr;
          </Link>
        </div>

        {courses.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No authorized courses yet"
            description="Activate your package or enroll in a course to unlock video lessons."
            action={<Button to="/courses">Browse courses</Button>}
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => {
              const st = COURSE_STATUS_META[courseStatus(course)] || COURSE_STATUS_META['not-started'];
              const cLessons = lessonsFor(course._id);
              const next = cLessons.find((l) => !l.progress?.completed) || cLessons[0];
              const openPath = next ? `/learn/${course._id}/${next._id}` : `/my-courses/${course._id}`;
              return (
                <article
                  key={course._id}
                  className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_2px_10px_rgba(16,24,39,0.04)] transition hover:-translate-y-0.5 hover:border-[#4361EE]/40 hover:shadow-[0_8px_22px_rgba(16,24,39,0.07)]"
                >
                  <div>
                    <div className="relative aspect-[16/9] overflow-hidden bg-[#F1F5F9]">
                      <CourseThumbnail course={course} />
                      <span
                        className={`absolute right-3 top-3 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shadow-xs ${st.pill}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    <div className="p-4">
                      <h3 className="line-clamp-2 text-[15px] font-bold leading-snug text-[#101827]">
                        {course.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500">
                        {course.completedLessons ?? 0} of {course.lessonCount ?? cLessons.length} lessons completed
                      </p>

                      <div className="mt-3">
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-500">Progress</span>
                          <span className="font-bold text-[#101827] tabular-nums">{course.progress}%</span>
                        </div>
                        <ProgressBar
                          value={course.progress}
                          tone={course.progress >= 100 ? 'success' : 'primary'}
                          label={`${course.title} progress`}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-[#F1F5F9] px-4 py-3">
                    <Button to={openPath} size="sm" variant="secondary" fullWidth>
                      Open Course
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
