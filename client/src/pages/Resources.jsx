import { useMemo, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCode,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Link as LinkIcon,
  Lock,
  Loader2,
  Presentation,
  Search,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import Skeleton from '../components/common/Skeleton.jsx';
import { ErrorState } from '../components/States.jsx';
import { getMyResources, toErrorMessage } from '../api/client';
import { openProtectedColabNotebook } from '../utils/colab.js';
import { groupCourseResourcesByTopic } from '../utils/resourceTopics.js';

const TYPE_CONFIG = {
  pdf: {
    icon: FileText,
    label: 'PDF',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80',
    iconBg: 'bg-rose-100/70 text-rose-600',
  },
  doc: {
    icon: FileSpreadsheet,
    label: 'Document',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    iconBg: 'bg-sky-100/70 text-sky-600',
  },
  slides: {
    icon: Presentation,
    label: 'Slides',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80',
    iconBg: 'bg-amber-100/70 text-amber-600',
  },
  link: {
    icon: LinkIcon,
    label: 'Link',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    iconBg: 'bg-indigo-100/70 text-indigo-600',
  },
  video: {
    icon: Video,
    label: 'Video',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    iconBg: 'bg-emerald-100/70 text-emerald-600',
  },
};

/**
 * Single resource item row rendered inside a topic folder's Notes or Materials group.
 */
function ResourceItemRow({ resource }) {
  const conf = TYPE_CONFIG[resource.type] || TYPE_CONFIG.pdf;
  const Icon = conf.icon;
  const itemAuthorized = Boolean(resource.resourcePath) && !resource.restricted;
  const maskedPath = itemAuthorized ? resource.resourcePath : null;
  const isColabDirect = Boolean(itemAuthorized && resource.openInColab && resource.colabLaunchPath);
  const [colabLaunching, setColabLaunching] = useState(false);
  const [colabFeedback, setColabFeedback] = useState(null);

  const handleOpenColab = async () => {
    if (colabLaunching || !resource.colabLaunchPath) return;
    setColabLaunching(true);
    setColabFeedback(null);
    try {
      const result = await openProtectedColabNotebook({ colabPath: resource.colabLaunchPath });
      if (result.popupBlocked && result.colabUrl) {
        setColabFeedback({ type: 'popup', url: result.colabUrl, message: result.message });
      }
    } catch (err) {
      setColabFeedback({ type: 'error', message: err.message });
    } finally {
      setColabLaunching(false);
    }
  };

  return (
    <div
      className={`flex flex-col justify-between gap-2.5 rounded-xl border p-4 transition ${
        itemAuthorized
          ? 'border-ink-200/80 bg-white hover:border-primary-300 hover:shadow-xs'
          : 'border-ink-200/60 bg-white/70 opacity-90'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        {/* Left: Type Icon, Title, Description, Type badge */}
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl font-bold ${conf.iconBg}`}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h4 className="text-sm font-semibold text-ink-900 break-words">{resource.title}</h4>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${conf.badgeClass}`}
              >
                {isColabDirect ? 'Google Colab' : conf.label}
              </span>
            </div>
            {resource.description && (
              <p className="text-xs text-ink-500 leading-relaxed line-clamp-2">{resource.description}</p>
            )}
          </div>
        </div>

        {/* Right: Open in Colab (for Colab resources), Open Document Link Button (Authorized), or Locked Status */}
        <div className="flex items-center gap-2 shrink-0 sm:self-center">
          {isColabDirect ? (
            <button
              type="button"
              onClick={handleOpenColab}
              disabled={colabLaunching}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 active:bg-primary-800 disabled:opacity-60"
            >
              {colabLaunching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{colabLaunching ? 'Opening Colab…' : 'Open in Colab'}</span>
            </button>
          ) : itemAuthorized && maskedPath ? (
            <Link
              to={maskedPath}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 active:bg-primary-800"
            >
              <span>Open {conf.label}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : itemAuthorized ? (
            <span className="text-xs text-ink-400 italic">No link available</span>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-ink-50 px-3 py-1.5 text-xs font-medium text-ink-600"
              title="Course access required to open this resource"
            >
              <Lock className="h-3.5 w-3.5 text-ink-400" />
              <span>Locked</span>
            </span>
          )}
        </div>
      </div>

      {colabFeedback && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            colabFeedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-primary-200 bg-primary-50 text-primary-800'
          }`}
        >
          <span>{colabFeedback.message}</span>
          {colabFeedback.url && (
            <a
              href={colabFeedback.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-700"
            >
              Launch Colab <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Single Course Resources Section (rendered in a responsive vertical stack)
 */
function CourseResourcesSection({ group, defaultOpen, typeFilter, searchQuery }) {
  const [open, setOpen] = useState(defaultOpen);
  // Folders start closed by default; clicking one opens only that topic's files
  const [openTopicKey, setOpenTopicKey] = useState(null);
  const { course, lessons = [], resources, isAuthorized, restriction } = group;

  // Filter resources by type and search query
  const filteredResources = useMemo(() => {
    return (resources || []).filter((res) => {
      if (typeFilter && typeFilter !== 'all' && res.type !== typeFilter) {
        return false;
      }
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const matchesTitle = res.title?.toLowerCase().includes(query);
        const matchesDesc = res.description?.toLowerCase().includes(query);
        const matchesTopic = res.topicTitle?.toLowerCase().includes(query);
        const matchesCourse = course.title?.toLowerCase().includes(query);
        if (!matchesTitle && !matchesDesc && !matchesTopic && !matchesCourse) {
          return false;
        }
      }
      return true;
    });
  }, [resources, typeFilter, searchQuery, course.title]);

  const topicFolders = useMemo(
    () => groupCourseResourcesByTopic(filteredResources),
    [filteredResources]
  );

  // In search/filter mode, hide course if neither course title nor any resource matches
  if (searchQuery) {
    const courseMatches = course.title?.toLowerCase().includes(searchQuery.toLowerCase());
    if (!courseMatches && filteredResources.length === 0) {
      return null;
    }
  } else if (typeFilter && typeFilter !== 'all' && filteredResources.length === 0) {
    return null;
  }

  const coursePriceText =
    course.price !== undefined && course.price !== null
      ? course.price > 0
        ? `₹${Number(course.price).toLocaleString('en-IN')}`
        : 'Free'
      : '';

  // Show admin-configured count when unfiltered; reflect matching filter results when searching/filtering.
  const isFiltering = Boolean(searchQuery?.trim() || (typeFilter && typeFilter !== 'all'));
  const configuredMaterialsCount =
    course.studyMaterialCount !== undefined && course.studyMaterialCount !== null
      ? Math.max(0, Math.floor(Number(course.studyMaterialCount) || 0))
      : filteredResources.length;
  const visibleMaterialsCount = isFiltering ? filteredResources.length : configuredMaterialsCount;

  return (
    <div className="card overflow-hidden border border-ink-100 shadow-xs transition hover:border-ink-200">
      {/* Course Heading / Header */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-4 p-5 text-left transition hover:bg-ink-50/70"
      >
        <div className="flex min-w-0 items-start sm:items-center gap-3.5">
          <span
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl font-bold ${
              isAuthorized
                ? 'bg-primary-100/80 text-primary-700'
                : 'bg-amber-100/80 text-amber-700'
            }`}
          >
            {isAuthorized ? <BookOpen className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-base font-bold text-ink-900">{course.title}</h3>

              {course.category && (
                <span className="hidden sm:inline-block rounded-md bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-600">
                  {course.category}
                </span>
              )}

              {course.level && (
                <span className="hidden sm:inline-block rounded-md border border-ink-200 bg-ink-50 px-2 py-0.5 text-[11px] font-medium text-ink-500">
                  {course.level}
                </span>
              )}

              {!isAuthorized ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  <Lock className="h-3 w-3 text-amber-600" />
                  Access Restricted
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  Enrolled
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-500">
              <span>
                {visibleMaterialsCount} {visibleMaterialsCount === 1 ? 'interview activity' : 'interview activities'}
              </span>
              {topicFolders.length > 0 && (
                <span>
                  {topicFolders.length} {topicFolders.length === 1 ? 'topic' : 'topics'}
                </span>
              )}
              {coursePriceText && <span>{coursePriceText}</span>}
              {!isAuthorized && (
                <span className="text-amber-700 font-medium">Enrollment required to open files</span>
              )}
            </div>

            {course.description && (
              <p className="mt-1.5 text-xs text-ink-500 line-clamp-1 max-w-2xl">{course.description}</p>
            )}
          </div>
        </div>

        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white border border-ink-200 text-ink-500 transition hover:bg-ink-50 shrink-0">
          {open ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
      </button>

      {/* Expanded Course Container */}
      {open && (
        <div className="border-t border-ink-100 bg-ink-50/40 p-5 space-y-4">
          {/* Restricted Course Professional Notice & Enrollment CTA */}
          {!isAuthorized && (
            <div className="flex flex-col gap-3 rounded-xl border border-amber-200/90 bg-amber-50/90 p-4 sm:flex-row sm:items-center sm:justify-between shadow-2xs">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white shadow-xs">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-amber-950 uppercase tracking-wider">
                    Access Restricted
                  </h4>
                  <p className="mt-0.5 text-xs text-amber-900 leading-relaxed">
                    {restriction?.message ||
                      'Complete the course enrollment and payment to unlock the interview activities.'}
                  </p>
                </div>
              </div>
              <Link
                to={restriction?.ctaLink || `/courses/${course.slug || course._id}`}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700 active:bg-amber-800 shrink-0"
              >
                <span>{restriction?.ctaLabel || 'Enroll Now'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {/* Lesson Study Material Counts (when configured by admin) */}
          {course.hasConfiguredStudyMaterialCounts && lessons.length > 0 && !isFiltering && (
            <div className="rounded-xl border border-ink-200/80 bg-white p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-ink-600">
                  Interview Activities by Lesson
                </h4>
                <span className="text-xs font-semibold text-primary-700 tabular-nums">
                  {configuredMaterialsCount} {configuredMaterialsCount === 1 ? 'interview activity' : 'interview activities'} total
                </span>
              </div>
              <ul className="divide-y divide-ink-100">
                {lessons.map((lesson) => {
                  const count = Math.max(0, Math.floor(Number(lesson.studyMaterialCount) || 0));
                  return (
                    <li
                      key={lesson._id}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <span className="min-w-0 truncate font-medium text-ink-800">
                        <span className="mr-1.5 tabular-nums text-ink-400">
                          {String(lesson.order || 0).padStart(2, '0')}
                        </span>
                        {lesson.title}
                      </span>
                      <span className="shrink-0 rounded-md bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700 tabular-nums">
                        {count} {count === 1 ? 'interview activity' : 'interview activities'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Topic Folders List */}
          {topicFolders.length === 0 ? (
            <p className="text-xs text-ink-500 italic py-2">
              No interview activities have been uploaded for this course yet.
            </p>
          ) : (
            <div className="flex flex-col space-y-2.5">
              {topicFolders.map((folder) => {
                const isFolderOpen = openTopicKey === folder.topicKey;
                return (
                  <div
                    key={folder.topicKey}
                    className={`overflow-hidden rounded-xl border transition ${
                      isFolderOpen
                        ? 'border-primary-300 bg-white shadow-xs'
                        : 'border-ink-200/80 bg-white hover:border-primary-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setOpenTopicKey((prev) => (prev === folder.topicKey ? null : folder.topicKey))
                      }
                      aria-expanded={isFolderOpen}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-ink-50/60"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                            isFolderOpen
                              ? 'bg-primary-600 text-white shadow-xs'
                              : 'bg-primary-50 text-primary-600'
                          }`}
                        >
                          {isFolderOpen ? (
                            <FolderOpen className="h-[18px] w-[18px]" aria-hidden="true" />
                          ) : (
                            <Folder className="h-[18px] w-[18px]" aria-hidden="true" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <h4 className="truncate text-sm font-semibold text-ink-900">
                            {folder.topicTitle}
                          </h4>
                          <p className="text-xs text-ink-500 tabular-nums">
                            {folder.totalCount} {folder.totalCount === 1 ? 'file' : 'files'}
                          </p>
                        </div>
                      </div>

                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-500">
                        {isFolderOpen ? (
                          <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    {isFolderOpen && (
                      <div className="border-t border-ink-100 bg-ink-50/35 p-4 space-y-4">
                        {folder.notes.length > 0 && (
                          <div className="space-y-2">
                            <h5 className="text-xs font-bold uppercase tracking-wider text-ink-600">
                              Notes ({folder.notes.length})
                            </h5>
                            <div className="space-y-2">
                              {folder.notes.map((resource) => (
                                <ResourceItemRow
                                  key={resource.id || resource._id}
                                  resource={resource}
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        {folder.materials.length > 0 && (
                          <div className="space-y-2">
                            <h5 className="text-xs font-bold uppercase tracking-wider text-ink-600">
                              Materials ({folder.materials.length})
                            </h5>
                            <div className="space-y-2">
                              {folder.materials.map((resource) => (
                                <ResourceItemRow
                                  key={resource.id || resource._id}
                                  resource={resource}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function Resources() {
  const [courses, setCourses] = useState(null);
  const [placementChecklist, setPlacementChecklist] = useState(null);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');

  usePageMeta('Course Resources', 'Interview activities, exercises, slides, and links across all LMS courses.');

  useEffect(() => {
    getMyResources()
      .then((data) => {
        if (Array.isArray(data)) {
          setCourses(data);
          setPlacementChecklist(null);
        } else {
          setCourses(data.courses || []);
          setPlacementChecklist(data.placementChecklist || null);
        }
      })
      .catch((err) => setError(toErrorMessage(err)));
  }, []);

  // Compute total counts across courses using admin-configured totals when set
  const totalResourcesCount = useMemo(() => {
    if (!courses) return 0;
    return courses.reduce(
      (sum, g) => sum + (g.course?.studyMaterialCount ?? g.resources?.length ?? 0),
      0
    );
  }, [courses]);

  const authorizedCoursesCount = useMemo(() => {
    if (!courses) return 0;
    return courses.filter((g) => g.isAuthorized).length;
  }, [courses]);

  const restrictedCoursesCount = useMemo(() => {
    if (!courses) return 0;
    return courses.filter((g) => !g.isAuthorized).length;
  }, [courses]);

  if (error) return <ErrorState message={error} />;

  if (!courses) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64 rounded-xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
        <div className="space-y-4">
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-20 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Platform-Wide Placement Preparation Checklist Card */}
      {placementChecklist && (
        <div className="relative overflow-hidden rounded-2xl border border-primary-200 bg-gradient-to-r from-primary-900 via-primary-800 to-indigo-900 p-5 sm:p-6 text-white shadow-md">
          <div className="pointer-events-none absolute right-0 top-0 -mt-10 -mr-10 h-48 w-48 rounded-full bg-white/5 blur-2xl" />
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between relative z-10">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white shadow-inner ring-1 ring-white/20">
                <Briefcase className="h-6 w-6 text-primary-200" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">
                    {placementChecklist.title || 'Placement Preparation Checklist'}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary-100 ring-1 ring-white/20">
                    <CheckCircle2 className="h-3 w-3 text-emerald-300" />
                    Platform-Wide · All Learners
                  </span>
                </div>
                <p className="text-xs sm:text-[13px] text-primary-100/90 leading-relaxed max-w-3xl">
                  {placementChecklist.description ||
                    'Get job-ready with a structured placement preparation checklist covering resume preparation, technical skills, interview practice, portfolio building, communication skills and career readiness.'}
                </p>
              </div>
            </div>

            {placementChecklist.resourcePath && (
              <Link
                to={placementChecklist.resourcePath}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-primary-900 shadow-sm transition hover:bg-primary-50 active:scale-[0.98] shrink-0"
              >
                <span>Open Placement Checklist</span>
                <ArrowRight className="h-4 w-4 text-primary-700" />
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Page Title & Search/Filter Bar */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-xl font-bold text-ink-900">Course Resources</h2>
          <p className="mt-0.5 text-xs text-ink-500">
            {totalResourcesCount} {totalResourcesCount === 1 ? 'interview activity' : 'interview activities'} across {courses.length}{' '}
            {courses.length === 1 ? 'course' : 'courses'}
            {restrictedCoursesCount > 0 &&
              ` (${authorizedCoursesCount} enrolled, ${restrictedCoursesCount} restricted)`}
            .
          </p>
        </div>

        {/* Search and Filters */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          {/* Search Input */}
          <div className="relative min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-400" />
            <input
              type="text"
              placeholder="Search resources..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-xl border border-ink-200 bg-white pl-9 pr-8 py-1.5 text-xs text-ink-800 placeholder:text-ink-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Type Filter Select */}
          <div className="flex items-center gap-1 rounded-xl border border-ink-200 bg-white p-1 text-xs">
            {['all', 'pdf', 'doc', 'slides', 'link', 'video'].map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setTypeFilter(type)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold capitalize transition ${
                  typeFilter === type
                    ? 'bg-primary-600 text-white shadow-2xs'
                    : 'text-ink-600 hover:bg-ink-50'
                }`}
              >
                {type === 'all' ? 'All Types' : type}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Courses & Resources List */}
      {courses.length === 0 ? (
        <div className="rounded-2xl border border-ink-100 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-50 text-primary-600">
            <FileText className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-bold text-ink-900">
            No course interview activities available yet
          </h3>
          <p className="mt-2 text-xs text-ink-500 max-w-md mx-auto leading-relaxed">
            Course interview activities, PDFs, documents, and reference links will appear here once published.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/courses"
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Explore Courses
            </Link>
            <Link
              to="/my-courses"
              className="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-50"
            >
              <BookOpen className="h-3.5 w-3.5" />
              My Courses
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {courses.map((group, index) => (
            <CourseResourcesSection
              key={group.course._id || group.course.id}
              group={group}
              defaultOpen={index === 0}
              typeFilter={typeFilter}
              searchQuery={searchQuery}
            />
          ))}
        </div>
      )}
    </div>
  );
}
