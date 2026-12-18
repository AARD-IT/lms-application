import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  History,
  ListChecks,
  PieChart,
  PlayCircle,
  Sparkles,
} from 'lucide-react';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import Button from '../components/common/Button.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import ProgressBar from '../components/common/ProgressBar.jsx';
import Skeleton from '../components/common/Skeleton.jsx';
import CourseThumbnail from '../components/courses/CourseThumbnail.jsx';
import { ErrorState } from '../components/States.jsx';
import useLearningData from '../hooks/useLearningData.js';
import { courseStatus, formatWatchTime } from '../utils/course.js';

const STATUS_META = {
  completed: { label: 'Completed', pill: 'bg-[#06B6D4]/12 text-[#0E7490]' },
  'in-progress': { label: 'In Progress', pill: 'bg-[#4361EE]/10 text-[#4361EE]' },
  'not-started': { label: 'Not Started', pill: 'bg-[#F1F5F9] text-[#1E293B]' },
};

function buildDailyWatchActivity(allLessons = []) {
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    days.push({
      key,
      dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      weekday: d.toLocaleDateString('en-US', { weekday: 'short' }),
      seconds: 0,
      lessonsCount: 0,
    });
  }

  const byKey = new Map(days.map((d) => [d.key, d]));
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
      bucket.lessonsCount += 1;
    }
  }

  return days.map((d) => ({
    ...d,
    minutes: Math.round(d.seconds / 60),
  }));
}

function formatActivityDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ProgressPage() {
  const {
    courses,
    allLessons,
    status,
    error,
    lessonsFor,
    totalLessons,
    completedLessonCount,
    lessonsRemaining,
    watchedSeconds,
    overallProgress,
    completedCourses,
    activity,
    completedThisWeek,
  } = useLearningData();

  const [hoveredDonut, setHoveredDonut] = useState(null);
  const [hoveredBarIdx, setHoveredBarIdx] = useState(null);

  usePageMeta('Progress', 'Track lesson completion, genuine video watch time and course milestones.');

  const lessonBreakdown = useMemo(() => {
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
          label: 'Completed',
          count: completed,
          percent: totalLessons > 0 ? Math.round((completed / denom) * 1000) / 10 : 0,
          color: '#4361EE',
        },
        {
          key: 'in_progress',
          label: 'In Progress',
          count: inProgress,
          percent: totalLessons > 0 ? Math.round((inProgress / denom) * 1000) / 10 : 0,
          color: '#06B6D4',
        },
        {
          key: 'not_started',
          label: 'Not Started',
          count: notStarted,
          percent: totalLessons > 0 ? Math.round((notStarted / denom) * 1000) / 10 : 0,
          color: '#CBD5E1',
        },
      ],
    };
  }, [allLessons, totalLessons]);

  const dailyWatch = useMemo(() => buildDailyWatchActivity(allLessons), [allLessons]);
  const has7dWatch = dailyWatch.some((d) => d.seconds > 0);
  const maxDaySec = Math.max(60, ...dailyWatch.map((d) => d.seconds));
  const total7dSec = dailyWatch.reduce((sum, d) => sum + d.seconds, 0);

  if (status === 'error') return <ErrorState message={error} />;

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-32 rounded-2xl" />
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    );
  }

  const overall = overallProgress ?? (totalLessons ? Math.round((completedLessonCount / totalLessons) * 100) : 0);
  const inProgressCoursesCount = courses.filter((c) => c.progress > 0 && c.progress < 100).length;

  // Donut arcs
  const r = 60;
  const stroke = 21;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = lessonBreakdown.segments.map((seg) => {
    const len = lessonBreakdown.total > 0 ? (seg.count / lessonBreakdown.total) * circ : 0;
    const item = { ...seg, dashArray: `${Math.max(0, len)} ${circ}`, dashOffset: -offset };
    offset += len;
    return item;
  });
  const activeDonut = lessonBreakdown.segments.find((s) => s.key === hoveredDonut);

  const kpis = [
    {
      label: 'Lessons Completed',
      value: `${completedLessonCount} / ${totalLessons}`,
      icon: ListChecks,
      iconTone: 'bg-[#4361EE]/10 text-[#4361EE]',
      badge: `${overall}% overall`,
      desc: `${lessonsRemaining} lessons remaining across courses`,
    },
    {
      label: 'Time Watched',
      value: formatWatchTime(watchedSeconds),
      icon: Clock,
      iconTone: 'bg-[#06B6D4]/12 text-[#0891B2]',
      badge: `${formatWatchTime(total7dSec)} last 7d`,
      desc: 'Genuine accumulated video watch time',
    },
    {
      label: 'Courses Completed',
      value: `${completedCourses.length} / ${courses.length}`,
      icon: GraduationCap,
      iconTone: 'bg-[#7C3AED]/10 text-[#7C3AED]',
      badge: `${inProgressCoursesCount} in progress`,
      desc: courses.length
        ? `${courses.length - completedCourses.length - inProgressCoursesCount} not started`
        : 'No authorized courses',
    },
  ];

  const latestActivityItem = activity[0] || null;
  const insights = [
    {
      icon: BookOpen,
      accent: 'text-[#06B6D4]',
      title: 'Assigned Courses',
      text: `${courses.length} authorized ${courses.length === 1 ? 'course' : 'courses'} · ${inProgressCoursesCount} currently in progress`,
    },
    {
      icon: ListChecks,
      accent: 'text-[#4361EE]',
      title: 'Lesson Completion Pace',
      text: `${completedLessonCount} of ${totalLessons} lessons done · ${lessonsRemaining} lessons remaining${completedThisWeek > 0 ? ` (${completedThisWeek} this week)` : ''}`,
    },
    {
      icon: Clock,
      accent: 'text-[#7C3AED]',
      title: 'Accumulated Study Time',
      text: `${formatWatchTime(watchedSeconds)} genuine watch time logged (${overall}% overall course coverage)`,
    },
    {
      icon: History,
      accent: 'text-[#06B6D4]',
      title: 'Latest Activity',
      text: latestActivityItem
        ? `${latestActivityItem.type === 'completed' ? 'Completed' : `Watched ${latestActivityItem.percent}% of`} "${latestActivityItem.lessonTitle}" (${formatActivityDateTime(latestActivityItem.at)})`
        : 'No recorded lesson playback activity yet',
    },
  ];

  return (
    <div className="space-y-6">
      {/* 1. Three Progress KPI Cards */}
      <section aria-label="Progress KPI summary" className="grid gap-4 sm:grid-cols-3">
        {kpis.map((card) => {
          const Icon = card.icon;
          return (
            <article
              key={card.label}
              className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${card.iconTone}`}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E293B] tabular-nums">
                    {card.badge}
                  </span>
                </div>
                <p className="mt-3.5 text-[13px] font-medium text-[#1E293B]/75">{card.label}</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-[#101827] tabular-nums">{card.value}</p>
              </div>
              <p className="mt-3 border-t border-[#F1F5F9] pt-2.5 text-[11.5px] font-medium text-slate-500">
                {card.desc}
              </p>
            </article>
          );
        })}
      </section>

      {/* 2. Course Progress Overview Donut + Learning Activity Last 7 Days Bar Chart */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-label="Course Progress Overview"
          className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
                <PieChart className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-[#101827]">Course Progress Overview</h2>
                <p className="mt-0.5 text-[12px] text-slate-500">
                  Distribution across all {totalLessons} assigned lessons
                </p>
              </div>
            </div>
            <span className="rounded-full bg-[#4361EE]/10 px-2.5 py-1 text-xs font-bold text-[#4361EE] tabular-nums">
              {overall}% overall
            </span>
          </div>

          <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row">
            <div className="relative flex shrink-0 items-center justify-center">
              <svg viewBox="0 0 170 170" className="h-44 w-44 -rotate-90" role="img" aria-label="Course progress overview donut">
                <circle cx="85" cy="85" r={r} fill="none" stroke="#F1F5F9" strokeWidth={stroke} />
                {lessonBreakdown.total > 0 &&
                  arcs.map(
                    (arc) =>
                      arc.count > 0 && (
                        <circle
                          key={arc.key}
                          cx="85"
                          cy="85"
                          r={r}
                          fill="none"
                          stroke={arc.color}
                          strokeWidth={hoveredDonut === arc.key ? stroke + 4 : stroke}
                          strokeDasharray={arc.dashArray}
                          strokeDashoffset={arc.dashOffset}
                          className="cursor-pointer transition-all duration-200"
                          opacity={hoveredDonut && hoveredDonut !== arc.key ? 0.5 : 1}
                          onMouseEnter={() => setHoveredDonut(arc.key)}
                          onMouseLeave={() => setHoveredDonut(null)}
                        />
                      )
                  )}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-bold text-[#101827] tabular-nums">
                  {activeDonut ? activeDonut.count : `${overall}%`}
                </span>
                <span className="mt-0.5 text-[11px] font-medium text-slate-500">
                  {activeDonut ? `${activeDonut.label}` : 'Overall'}
                </span>
              </div>
            </div>

            <ul className="w-full min-w-0 flex-1 space-y-2.5">
              {lessonBreakdown.segments.map((seg) => (
                <li
                  key={seg.key}
                  onMouseEnter={() => setHoveredDonut(seg.key)}
                  onMouseLeave={() => setHoveredDonut(null)}
                  className="flex items-center justify-between gap-3 rounded-xl bg-[#F1F5F9]/75 px-3.5 py-2.5 transition hover:bg-[#F1F5F9]"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                    <span className="text-[12.5px] font-medium text-[#1E293B]">{seg.label}</span>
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
                  Daily genuine watch time excluding paused, buffered, or skipped spans
                </p>
              </div>
            </div>
          </div>

          {!has7dWatch ? (
            <div className="mt-5 grid h-48 place-items-center rounded-xl bg-[#F1F5F9]/70 px-6 text-center">
              <div>
                <p className="text-sm font-semibold text-[#1E293B]">No watch time logged in the past 7 days</p>
                <p className="mt-1 text-xs text-slate-500">Play a lesson video to populate your 7-day watch chart.</p>
              </div>
            </div>
          ) : (
            <div className="mt-5">
              <div className="grid h-44 grid-cols-7 items-end gap-2.5 rounded-xl bg-[#F1F5F9]/55 px-3 pb-3 pt-6">
                {dailyWatch.map((day, idx) => {
                  const pct = day.seconds > 0 ? Math.max(8, Math.round((day.seconds / maxDaySec) * 100)) : 0;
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
                            {formatWatchTime(day.seconds)} · {day.lessonsCount} lesson{day.lessonsCount === 1 ? '' : 's'}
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

      {/* 3. Progress by Course */}
      {courses.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="No progress to show yet"
          description="Once you are enrolled in a course, your progress by course will appear here."
          action={<Button to="/courses">Browse courses</Button>}
        />
      ) : (
        <section
          aria-label="Progress by course"
          className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_2px_10px_rgba(16,24,39,0.04)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1F5F9] px-5 py-4 sm:px-6">
            <div>
              <h2 className="text-[15px] font-semibold text-[#101827]">Progress by Course</h2>
              <p className="mt-0.5 text-[12px] text-slate-500">
                Detailed lesson progress and resume links for every authorized course
              </p>
            </div>
            <span className="text-xs font-semibold text-[#1E293B] tabular-nums">
              {completedCourses.length}/{courses.length} completed
            </span>
          </div>

          <ul className="divide-y divide-[#F1F5F9]">
            {courses.map((course) => {
              const meta = STATUS_META[courseStatus(course)] || STATUS_META['not-started'];
              const cLessons = lessonsFor(course._id);
              const nextLesson = cLessons.find((l) => !l.progress?.completed);
              const targetPath = nextLesson ? `/learn/${course._id}/${nextLesson._id}` : `/my-courses/${course._id}`;

              return (
                <li key={course._id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:px-6">
                  <div className="h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-[#F1F5F9]">
                    <CourseThumbnail course={course} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/my-courses/${course._id}`}
                        className="truncate text-[15px] font-bold text-[#101827] hover:text-[#4361EE]"
                      >
                        {course.title}
                      </Link>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${meta.pill}`}>
                        {meta.label}
                      </span>
                    </div>

                    <p className="mt-1 truncate text-xs text-slate-500">
                      <strong className="font-semibold text-[#1E293B]">
                        {course.completedLessons ?? 0} of {course.lessonCount ?? cLessons.length} lessons completed
                      </strong>
                      {nextLesson ? ` · Up next: ${nextLesson.title}` : ' · All lessons finished'}
                    </p>

                    <div className="mt-2.5 flex items-center gap-3">
                      <div className="flex-1">
                        <ProgressBar
                          value={course.progress}
                          tone={course.progress >= 100 ? 'success' : 'primary'}
                          label={`${course.title} progress`}
                        />
                      </div>
                      <span className="w-11 shrink-0 text-right text-sm font-bold text-[#101827] tabular-nums">
                        {course.progress}%
                      </span>
                    </div>
                  </div>

                  <Button to={targetPath} size="sm" variant="secondary" className="shrink-0">
                    Open Course
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 4. Recent Learning Activity + Learning Insights */}
      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <section
          aria-label="Recent learning activity"
          className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_2px_10px_rgba(16,24,39,0.04)] sm:p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
                <History className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-[#101827]">Recent Learning Activity</h2>
                <p className="text-[12px] text-slate-500">Recorded lesson watch &amp; completion events</p>
              </div>
            </div>
          </div>

          {activity.length === 0 ? (
            <p className="mt-5 rounded-xl bg-[#F1F5F9]/70 p-4 text-xs text-slate-500">
              No recorded learning activity yet — watch any lesson to see your timeline here.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#F1F5F9]">
              {activity.map((item) => {
                const isComp = item.type === 'completed';
                return (
                  <li key={`${item.lessonId}-${item.at}`} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                          isComp ? 'bg-[#06B6D4]/12 text-[#0891B2]' : 'bg-[#4361EE]/10 text-[#4361EE]'
                        }`}
                      >
                        {isComp ? (
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <PlayCircle className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-[#101827]">
                          <Link to={`/learn/${item.courseId}/${item.lessonId}`} className="hover:text-[#4361EE]">
                            {item.lessonTitle}
                          </Link>
                        </p>
                        <p className="truncate text-[11.5px] text-slate-500">
                          {item.courseTitle} · {isComp ? 'Completed' : `${item.percent}% watched`}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11.5px] font-medium text-slate-400 tabular-nums">
                      {formatActivityDateTime(item.at)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section
          aria-label="Learning insights"
          className="flex flex-col justify-between rounded-2xl border border-[#1E293B] bg-[#101827] p-5 text-white shadow-[0_6px_24px_rgba(16,24,39,0.14)] sm:p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#4361EE]/20 text-[#06B6D4]">
                <Sparkles className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-white">Learning Insights</h2>
                <p className="text-[11.5px] text-slate-400">Summary from your saved progress</p>
              </div>
            </div>
            <span className="rounded-full bg-[#1E293B] px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#06B6D4]">
              Live
            </span>
          </div>

          <ul className="mt-4 space-y-2.5">
            {insights.map((ins) => {
              const Icon = ins.icon;
              return (
                <li
                  key={ins.title}
                  className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#1E293B]/70 px-3.5 py-2.5"
                >
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ins.accent}`} aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-white">{ins.title}</p>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-slate-300">{ins.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
