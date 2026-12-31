import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Heart,
  Hourglass,
  Key,
  Lock,
  PlayCircle,
  Tag,
  X,
} from 'lucide-react';
import Badge from '../common/Badge.jsx';
import ProgressBar from '../common/ProgressBar.jsx';
import CourseThumbnailPreview from './CourseThumbnailPreview.jsx';
import { formatHours, formatPrice } from '../../utils/course.js';
import { COURSE_ACCESS_STATUS } from '../../constants';
import { toErrorMessage, validateCoupon } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';

/**
 * Course Card used in Browse Courses, Home, and My Courses.
 * Responsive, equal height (`h-full`), and supports inline coupon application
 * before proceeding to Checkout for locked courses.
 */
export default function CourseCard({
  course,
  variant = 'catalogue',
  to,
  saved = false,
  onToggleSave,
}) {
  const { isAuthenticated } = useAuth();
  const isEnrolled = variant === 'enrolled';
  const isComplete = course.progress >= 100;
  const isSuspended = Boolean(course.isSuspended);

  const [couponOpen, setCouponOpen] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');

  const status =
    course.accessStatus ||
    (isSuspended
      ? COURSE_ACCESS_STATUS.SUSPENDED
      : course.hasAccess
      ? COURSE_ACCESS_STATUS.ACCESS_GRANTED
      : COURSE_ACCESS_STATUS.LOCKED);

  const defaultHref =
    status === COURSE_ACCESS_STATUS.ACTIVATION_PENDING
      ? '/activate'
      : isEnrolled || status === COURSE_ACCESS_STATUS.ACCESS_GRANTED
      ? `/my-courses/${course._id}`
      : `/courses/${course._id}`;

  const href = to || defaultHref;

  const enrolPath = `/courses/${course._id}/enrol${
    appliedCoupon?.code ? `?coupon=${encodeURIComponent(appliedCoupon.code)}` : ''
  }`;
  const enrolHref = isAuthenticated
    ? enrolPath
    : `/register?next=${encodeURIComponent(enrolPath)}`;

  const duration = formatHours(course.hours);
  const displayedPrice = appliedCoupon ? appliedCoupon.finalAmount : course.price;

  const handleApplyCoupon = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!couponCode.trim()) {
      setCouponError('Enter a coupon code');
      return;
    }
    setCouponLoading(true);
    setCouponError('');
    try {
      const res = await validateCoupon({
        code: couponCode.trim(),
        courseId: course._id,
        targetType: 'course',
      });
      setAppliedCoupon(res);
      setCouponOpen(false);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(toErrorMessage(err, 'Invalid or expired coupon'));
    } finally {
      setCouponLoading(false);
    }
  };

  return (
    <article className="card-interactive group relative flex h-full min-w-0 flex-col overflow-hidden bg-white">
      <CourseThumbnailPreview course={course} href={href} isEnrolled={isEnrolled}>
        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          {course.category ? (
            <Badge tone="overlay">{course.category}</Badge>
          ) : (
            <Badge tone="overlay">{course.level || 'Course'}</Badge>
          )}

          {onToggleSave && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSave(course._id);
              }}
              aria-pressed={saved}
              aria-label={saved ? `Remove ${course.title} from wishlist` : `Save ${course.title} to wishlist`}
              className="relative z-10 grid h-8 w-8 place-items-center rounded-lg bg-white/90 text-ink-600
                         backdrop-blur transition hover:bg-white hover:text-red-600"
            >
              <Heart className={`h-4 w-4 ${saved ? 'fill-red-500 text-red-500' : ''}`} />
            </button>
          )}
        </div>

        {isSuspended || status === COURSE_ACCESS_STATUS.SUSPENDED ? (
          <span className="absolute bottom-3 left-3">
            <Badge tone="error" icon={Lock}>
              Access Suspended
            </Badge>
          </span>
        ) : status === COURSE_ACCESS_STATUS.ACTIVATION_PENDING ? (
          <span className="absolute bottom-3 left-3">
            <Badge tone="warning" icon={Key}>
              Activation Pending
            </Badge>
          </span>
        ) : status === COURSE_ACCESS_STATUS.PAYMENT_PENDING ? (
          <span className="absolute bottom-3 left-3">
            <Badge tone="warning" icon={Hourglass}>
              Payment Verification Pending
            </Badge>
          </span>
        ) : status === COURSE_ACCESS_STATUS.ACCESS_GRANTED ? (
          <span className="absolute bottom-3 left-3">
            {isComplete ? (
              <Badge tone="success" icon={CheckCircle2}>
                Completed
              </Badge>
            ) : (
              <Badge tone="success" icon={CheckCircle2}>
                Access Granted
              </Badge>
            )}
          </span>
        ) : (
          <span className="absolute bottom-3 left-3">
            <Badge tone="overlay" icon={Lock}>
              Access Restricted
            </Badge>
          </span>
        )}
      </CourseThumbnailPreview>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[15.5px] font-bold leading-snug text-ink-900 line-clamp-2">
            <Link to={href} className="hover:text-primary-700 transition-colors">
              {course.title}
            </Link>
          </h3>
          {status !== COURSE_ACCESS_STATUS.ACCESS_GRANTED && !isEnrolled && (
            <span className="shrink-0 text-right">
              <span className="block text-base font-extrabold tabular-nums text-primary-700">
                {formatPrice(displayedPrice)}
              </span>
              {(appliedCoupon || course.originalPrice > course.price) && (
                <span className="block text-[11px] tabular-nums text-ink-400 line-through">
                  {formatPrice(appliedCoupon ? course.price : course.originalPrice)}
                </span>
              )}
            </span>
          )}
        </div>

        <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-ink-600">
          {course.summary || course.description}
        </p>

        <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium text-ink-500">
          {course.lessonCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              {course.lessonCount} {course.lessonCount === 1 ? 'lesson' : 'lessons'}
            </span>
          )}
          {course.studyMaterialCount !== undefined && course.studyMaterialCount !== null && (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <FileText className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              {course.studyMaterialCount} {course.studyMaterialCount === 1 ? 'study material' : 'study materials'}
            </span>
          )}
          {duration && (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              {duration}
            </span>
          )}
        </div>

        {/* Inline Restricted Course Notice for locked courses */}
        {status === COURSE_ACCESS_STATUS.LOCKED && !isEnrolled && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200/80 bg-amber-50/75 px-2.5 py-2 text-[11.5px] text-amber-900">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium leading-snug">
                {course.restrictionMessage || 'Upgrade your learning package to access this course.'}
              </p>
              <Link
                to="/courses?tab=packages"
                className="inline-flex items-center gap-1 font-semibold text-[#4361EE] hover:underline"
              >
                <span>Upgrade Package</span>
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          </div>
        )}

        {/* Applied Coupon Pill */}
        {appliedCoupon && status === COURSE_ACCESS_STATUS.LOCKED && !isEnrolled && (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
            <span className="flex items-center gap-1">
              <Tag className="h-3 w-3 text-emerald-600" />
              <strong className="font-mono">{appliedCoupon.code}</strong> · You Saved{' '}
              <strong>{formatPrice(appliedCoupon.discountAmount)}!</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setAppliedCoupon(null);
                setCouponCode('');
              }}
              className="text-emerald-700 hover:text-emerald-950"
              aria-label="Remove coupon"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Inline Coupon Input when Apply Coupon clicked */}
        {couponOpen && status === COURSE_ACCESS_STATUS.LOCKED && !isEnrolled && (
          <form onSubmit={handleApplyCoupon} className="mt-3 space-y-1.5">
            <div className="flex gap-1.5">
              <input
                type="text"
                value={couponCode}
                onChange={(e) => {
                  setCouponCode(e.target.value.toUpperCase());
                  if (couponError) setCouponError('');
                }}
                placeholder="Enter coupon code"
                className="min-w-0 flex-1 rounded-lg border border-ink-200 bg-surface-muted px-2.5 py-1.5 text-xs uppercase text-ink-900 placeholder:normal-case placeholder:text-ink-400 focus:border-primary-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={couponLoading}
                className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
              >
                {couponLoading ? '…' : 'Apply'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCouponOpen(false);
                  setCouponError('');
                }}
                className="rounded-lg border border-ink-200 px-2 py-1.5 text-xs text-ink-500 hover:bg-ink-50"
                aria-label="Close coupon input"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {couponError && <p className="text-[11px] font-medium text-red-600">{couponError}</p>}
          </form>
        )}

        {/* Pinned action footer */}
        <div className="mt-auto pt-4">
          {status === COURSE_ACCESS_STATUS.SUSPENDED ? (
            <p className="inline-flex items-center gap-1.5 border-t border-ink-100 pt-3.5 w-full text-[13px] font-semibold text-red-600">
              <Lock className="h-4 w-4" aria-hidden="true" />
              Access Suspended
            </p>
          ) : status === COURSE_ACCESS_STATUS.ACTIVATION_PENDING ? (
            <div className="space-y-2 border-t border-ink-100 pt-3.5">
              <p className="text-[12px] font-medium leading-snug text-amber-800">
                Authorized — enter your 4-digit PIN to unlock access.
              </p>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                  <Key className="h-3.5 w-3.5" /> PIN Required
                </span>
                <Link
                  to="/activate"
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                >
                  Activate Access <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ) : status === COURSE_ACCESS_STATUS.PAYMENT_PENDING ? (
            <div className="space-y-2 border-t border-ink-100 pt-3.5">
              <p className="text-[12px] font-medium leading-snug text-amber-800">
                Payment received. Awaiting verification.
              </p>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                  <Hourglass className="h-3.5 w-3.5" /> Under Review
                </span>
                <Link
                  to={`/courses/${course._id}`}
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary-700 hover:text-primary-800"
                >
                  View Status <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ) : status === COURSE_ACCESS_STATUS.ACCESS_GRANTED ? (
            isEnrolled ? (
              <>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-ink-600">
                    {course.completedLessons ?? 0} of {course.lessonCount ?? 0} lessons
                  </span>
                  <span className="font-semibold tabular-nums text-ink-900">{course.progress}%</span>
                </div>
                <ProgressBar
                  value={course.progress}
                  tone={isComplete ? 'success' : 'primary'}
                  label={`${course.title} progress`}
                />
                <Link
                  to={`/my-courses/${course._id}`}
                  className="mt-3.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary-700 hover:text-primary-800"
                >
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  {isComplete ? 'Review course' : course.progress > 0 ? 'Continue learning' : 'Start course'}
                </Link>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-ink-100 pt-3.5">
                <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                  Access Granted
                </span>
                <Link
                  to={`/my-courses/${course._id}`}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                >
                  Continue Learning <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )
          ) : (
            <div className="grid grid-cols-2 gap-2.5 border-t border-ink-100 pt-3.5">
              <button
                type="button"
                onClick={() => setCouponOpen((v) => !v)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs font-semibold text-ink-700 transition hover:border-primary-300 hover:bg-primary-50/40 hover:text-primary-700"
              >
                <Tag className="h-3.5 w-3.5" />
                Apply Coupon
              </button>
              <Link
                to={enrolHref}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary-600 px-3 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700"
              >
                Enroll Now
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
