import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronDown, Circle, FileText, Lock, PlayCircle } from 'lucide-react';
import { formatDuration } from '../../utils/format.js';
import { groupLessonsIntoModules } from '../../utils/lessonPlayer.js';

/**
 * Course contents list, shared by the course details page and the learning
 * sidebar. Organizes lessons into collapsible modules and marks each lesson as
 * Completed, In progress (with progress bar), Not started, or Course locked.
 *
 * `theme="dark"` is used by the video-learning panel, which sits on the dark
 * shell rather than on a white card.
 */
const THEMES = {
  light: {
    divide: 'divide-ink-100',
    moduleBg: 'bg-ink-50/80 border-ink-100 text-ink-800 hover:bg-ink-100/70',
    moduleMeta: 'text-ink-500',
    row: 'hover:bg-ink-50',
    active: 'bg-primary-50/80 border-l-2 border-l-primary-600',
    title: 'text-ink-800',
    activeTitle: 'text-primary-700',
    order: 'text-ink-400',
    meta: 'text-ink-500',
    activeMeta: 'text-primary-600',
    duration: 'text-ink-400',
    idle: 'text-ink-300',
    track: 'bg-ink-100',
  },
  dark: {
    divide: 'divide-ink-800/80',
    moduleBg: 'bg-ink-900/95 border-ink-800 text-ink-100 hover:bg-ink-800/70',
    moduleMeta: 'text-ink-400',
    row: 'hover:bg-ink-800/60',
    active: 'bg-primary-600/15 border-l-2 border-l-primary-500',
    title: 'text-ink-200',
    activeTitle: 'text-white',
    order: 'text-ink-500',
    meta: 'text-ink-400',
    activeMeta: 'text-primary-300',
    duration: 'text-ink-400',
    idle: 'text-ink-600',
    track: 'bg-ink-800',
  },
};

export default function Curriculum({
  lessons = [],
  courseId,
  activeLessonId,
  linkTo = (cid, lid) => `/learn/${cid}/${lid}`,
  isLocked,
  theme = 'light',
  className = '',
}) {
  const t = THEMES[theme] ?? THEMES.light;
  const [collapsed, setCollapsed] = useState({});
  const modules = groupLessonsIntoModules(lessons);

  const toggleModule = (key) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  let runningIndex = 0;

  return (
    <div className={className}>
      {modules.map((mod) => {
        const isCollapsed = Boolean(collapsed[mod.key]);
        return (
          <section key={mod.key} className="border-b border-transparent last:border-b-0">
            <button
              type="button"
              onClick={() => toggleModule(mod.key)}
              aria-expanded={!isCollapsed}
              className={`flex w-full items-center justify-between gap-2 border-y px-4 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 ${t.moduleBg}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold uppercase tracking-wide">
                  {mod.title}
                </span>
              </span>
              <span className={`shrink-0 text-[11px] tabular-nums ${t.moduleMeta}`}>
                {mod.completedCount}/{mod.lessons.length}
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 transition-transform ${t.moduleMeta} ${
                  isCollapsed ? '-rotate-90' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {!isCollapsed && (
              <ol className={`divide-y ${t.divide}`}>
                {mod.lessons.map((lesson) => {
                  const index = runningIndex++;
                  const isActive = lesson._id === activeLessonId;
                  const isDone = Boolean(lesson.progress?.completed);
                  const locked = !isDone && (isLocked ? isLocked(lesson, index) : false);
                  const watched = Math.min(100, Math.max(0, Math.round(lesson.progress?.percent || 0)));
                  const savedPos = Math.max(0, Number(lesson.progress?.position) || 0);
                  const isInProgress = !isDone && !locked && (watched > 0 || savedPos > 0);
                  const barWidth = watched > 0 ? watched : 3;

                  const content = (
                    <>
                      <span className="shrink-0" aria-hidden="true">
                        {isDone ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                        ) : locked ? (
                          <Lock className={`h-5 w-5 ${t.idle}`} />
                        ) : isActive ? (
                          <PlayCircle className="h-5 w-5 text-primary-500" />
                        ) : (
                          <Circle className={`h-5 w-5 ${t.idle}`} />
                        )}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate text-sm font-medium ${
                            isActive ? `font-semibold ${t.activeTitle}` : t.title
                          }`}
                        >
                          <span className={`tabular-nums ${t.order}`}>
                            {String(lesson.order).padStart(2, '0')}
                          </span>{' '}
                          {lesson.title}
                        </span>

                        <span className={`mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] ${isInProgress ? t.activeMeta : t.meta}`}>
                          <span>
                            {isDone
                              ? 'Completed · 100%'
                              : locked
                                ? 'Enroll to unlock course'
                                : isInProgress
                                  ? watched > 0
                                    ? `In progress · ${watched}%`
                                    : `In progress · ${formatDuration(savedPos)}`
                                  : 'Not started · 0%'}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums opacity-90">
                            <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                            {Math.max(0, Math.floor(Number(lesson.studyMaterialCount) || 0))}{' '}
                            {Math.floor(Number(lesson.studyMaterialCount) || 0) === 1 ? 'interview activity' : 'interview activities'}
                          </span>
                        </span>

                        {isInProgress && (
                          <span
                            className={`mt-1.5 block h-1.5 w-full max-w-[12rem] overflow-hidden rounded-full ${t.track}`}
                            aria-hidden="true"
                          >
                            <span
                              className="block h-full rounded-full bg-primary-500 transition-[width] duration-300"
                              style={{ width: `${barWidth}%` }}
                            />
                          </span>
                        )}
                      </span>

                      <span className={`shrink-0 text-xs tabular-nums ${t.duration}`}>
                        {formatDuration(lesson.duration)}
                      </span>
                    </>
                  );

                  const rowClass = `flex w-full items-center gap-3 px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 ${
                    isActive ? t.active : t.row
                  }`;

                  return (
                    <li key={lesson._id}>
                      {locked ? (
                        <div
                          className={`${rowClass} cursor-not-allowed opacity-60`}
                          aria-disabled="true"
                          title="Enroll in this course to unlock lessons"
                        >
                          {content}
                        </div>
                      ) : (
                        <Link
                          to={linkTo(courseId, lesson._id)}
                          aria-current={isActive ? 'true' : undefined}
                          className={rowClass}
                        >
                          {content}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
