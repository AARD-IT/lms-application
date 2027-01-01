import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Banknote,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Hourglass,
  Info,
  Landmark,
  Lock,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  TriangleAlert,
  Wallet,
  X,
} from 'lucide-react';
import {
  abandonRazorpayOrder,
  createRazorpayOrder,
  enrol,
  getActivationStatus,
  getCourse,
  getPackage,
  reportRazorpayFailure,
  toErrorMessage,
  validateCoupon,
  verifyRazorpayPayment,
} from '../api/client';
import { useBranding } from '../context/BrandingContext.jsx';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import Badge from '../components/common/Badge.jsx';
import Button from '../components/common/Button.jsx';
import CourseThumbnail from '../components/courses/CourseThumbnail.jsx';
import {
  FULL_LMS_BENEFITS,
  FullLmsIllustration,
  benefitToneClass,
} from '../components/courses/FullLmsHighlights.jsx';
import { ErrorState, LoadingState } from '../components/States.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatHours, formatPrice } from '../utils/course.js';

const RAZORPAY_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${RAZORPAY_SRC}"]`);
    const script = existing || document.createElement('script');
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () =>
      reject(new Error('The payment window could not be loaded. Check your connection and try again.'))
    );
    if (!existing) {
      script.src = RAZORPAY_SRC;
      script.async = true;
      document.body.appendChild(script);
    }
  });
}

const ONLINE_METHOD = {
  value: 'razorpay',
  label: 'Pay online',
  hint: 'Card, UPI, net banking, wallets',
  icon: Wallet,
};

const METHODS = [
  { value: 'upi', label: 'UPI', hint: 'GPay, PhonePe, Paytm', icon: Smartphone },
  { value: 'card', label: 'Card', hint: 'Credit or debit', icon: CreditCard },
  { value: 'netbanking', label: 'Net banking', hint: 'All major banks', icon: Landmark },
  { value: 'bank-transfer', label: 'Bank transfer', hint: 'NEFT / IMPS', icon: Banknote },
];

export default function Checkout() {
  const { courseId, packageIdentifier: routePkgId } = useParams();
  const [searchParams] = useSearchParams();
  const isPackage = !courseId;
  const activePackageId = isPackage ? routePkgId || 'full-lms' : '';
  const isFullLms = activePackageId === 'full-lms';
  const initialCoupon = searchParams.get('coupon') || '';

  const { student } = useAuth();
  const { payments, branding } = useBranding();
  const navigate = useNavigate();
  const online = payments.gateway === 'razorpay';

  const [course, setCourse] = useState(null);
  const [fullLmsPkg, setFullLmsPkg] = useState(null);
  const [pkgCourses, setPkgCourses] = useState([]);
  const [activationData, setActivationData] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [method, setMethod] = useState(online ? 'razorpay' : 'upi');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

  const [couponInput, setCouponInput] = useState(initialCoupon);
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError('');

    if (isPackage) {
      getActivationStatus()
        .then((act) => {
          if (!cancelled) setActivationData(act);
        })
        .catch(() => {});
    }

    const loader = isPackage
      ? getPackage(activePackageId).then((data) => {
          if (cancelled) return;
          setFullLmsPkg(data.package);
          setPkgCourses(data.courses || []);
          setStatus('ready');
        })
      : getCourse(courseId).then((data) => {
          if (cancelled) return;
          setCourse(data);
          setStatus('ready');
        });

    loader.catch((err) => {
      if (cancelled) return;
      setError(toErrorMessage(err));
      setStatus('error');
    });

    return () => {
      cancelled = true;
    };
  }, [courseId, isPackage, activePackageId]);

  // Auto-validate prefilled coupon from URL (?coupon=...)
  useEffect(() => {
    if (status !== 'ready' || !initialCoupon || appliedCoupon) return;
    let cancelled = false;
    setCouponBusy(true);
    validateCoupon({
      code: initialCoupon,
      ...(courseId
        ? { courseId, targetType: 'course' }
        : { packageIdentifier: activePackageId, targetType: isFullLms ? 'full_lms' : 'package' }),
    })
      .then((res) => {
        if (!cancelled) {
          setAppliedCoupon(res);
          setCouponError('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAppliedCoupon(null);
          const msg = err?.response?.data?.offerEnded
            ? 'Offer ended — full price applies.'
            : toErrorMessage(err, 'Invalid coupon code.');
          setCouponError(msg);
        }
      })
      .finally(() => {
        if (!cancelled) setCouponBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, initialCoupon, courseId, activePackageId, isFullLms, appliedCoupon]);

  const itemTitle = isPackage ? fullLmsPkg?.name || 'Programme Package' : course?.title;
  usePageMeta(itemTitle ? `Enrol in ${itemTitle}` : 'Enrol', 'Review your package and confirm.');

  useEffect(() => {
    if (online) setMethod('razorpay');
  }, [online]);

  const features = useMemo(() => {
    if (isPackage) {
      return fullLmsPkg?.features?.length
        ? fullLmsPkg.features
        : [
            'Access to included programme courses',
            'Downloadable study materials & datasets',
            'Practical assessments & certificates',
            'Placement guidance & live mentor assist',
          ];
    }
    if (!course) return [];
    if (course.features?.length > 0) return course.features;
    return [
      `${course.lessonCount} on-demand video ${course.lessonCount === 1 ? 'lesson' : 'lessons'}`,
      'Lifetime access on any device',
      'Downloadable study material',
      ...(course.certificateIncluded !== false ? ['Certificate of completion'] : []),
    ];
  }, [course, fullLmsPkg, isPackage]);

  const handleApplyCoupon = async (e) => {
    e?.preventDefault();
    if (!couponInput.trim()) {
      setCouponError('Please enter a coupon code.');
      return;
    }
    setCouponBusy(true);
    setCouponError('');
    try {
      const res = await validateCoupon({
        code: couponInput.trim(),
        ...(courseId
          ? { courseId, targetType: 'course' }
          : { packageIdentifier: activePackageId, targetType: isFullLms ? 'full_lms' : 'package' }),
      });
      setAppliedCoupon(res);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(toErrorMessage(err, 'Invalid or expired coupon code.'));
    } finally {
      setCouponBusy(false);
    }
  };

  if (status === 'loading') return <LoadingState label="Loading package…" />;
  if (status === 'error') return <ErrorState message={error} />;

  const programDetails = appliedCoupon?.programDetails || null;
  const displayedPkgCourses =
    programDetails?.grantCourses?.length > 0 ? programDetails.grantCourses : pkgCourses;
  const basePrice = isPackage ? Number(fullLmsPkg?.price) || 0 : Number(course?.price) || 0;
  const displayBasePrice =
    appliedCoupon?.originalAmount != null ? Number(appliedCoupon.originalAmount) : basePrice;
  const price = appliedCoupon ? Number(appliedCoupon.finalAmount) : basePrice;
  const isFree = price <= 0;
  const originalPrice = isPackage ? displayBasePrice : Number(course?.originalPrice) || displayBasePrice;
  const totalSavings = appliedCoupon
    ? Number(appliedCoupon.discountAmount) || 0
    : originalPrice > basePrice
    ? originalPrice - basePrice
    : 0;

  const alreadyEnrolled = isPackage
    ? Boolean(student?.fullAccess) ||
      (Boolean(activationData?.isActivated) && activationData?.packageIdentifier === activePackageId)
    : course?.hasAccess === true;
  const awaitingPayment =
    !isFullLms &&
    !alreadyEnrolled &&
    course?.enrollmentStatus === 'pending' &&
    course?.enrollmentGateway !== 'razorpay';
  const lastPaymentFailed = !isFullLms && !alreadyEnrolled && course?.enrollmentStatus === 'failed';

  const hasManualDetails = Boolean(payments.upiId || payments.bankDetails || payments.instructions);
  const methods = online
    ? [ONLINE_METHOD, ...(hasManualDetails ? METHODS.filter((m) => m.value !== 'card') : [])]
    : METHODS;

  const payOnline = async () => {
    await loadRazorpay();
    const order = await createRazorpayOrder(
      isPackage ? null : course._id,
      {
        ...(isPackage ? { packageIdentifier: activePackageId } : {}),
        ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
      }
    );

    await new Promise((resolve) => {
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: order.name,
        description: order.description,
        order_id: order.orderId,
        prefill: order.prefill,
        notes: { transactionId: order.transactionId },
        theme: { color: '#2450eb' },
        handler: async (response) => {
          try {
            const verified = await verifyRazorpayPayment({
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            });
            if (verified.reservationLost) {
              setResult({
                granted: false,
                reservationLost: true,
                refundInitiated: Boolean(verified.refundInitiated),
                refundReference: verified.refundReference || '',
                flaggedForAdmin: Boolean(verified.flaggedForAdmin),
                message: verified.message,
                transactionId: verified.transactionId,
              });
            } else {
              setResult({ granted: verified.granted, paid: true, transactionId: verified.transactionId });
              if (verified.granted) {
                setTimeout(() => navigate(isPackage ? '/my-courses' : `/my-courses/${course._id}`), 1800);
              }
            }
          } catch (err) {
            setError(toErrorMessage(err));
          }
          resolve();
        },
        modal: {
          ondismiss: () => {
            abandonRazorpayOrder(order.orderId).catch(() => {});
            resolve();
          },
        },
      });

      checkout.on('payment.failed', (response) => {
        const reason = response?.error?.description || 'The payment was declined';
        reportRazorpayFailure({
          orderId: order.orderId,
          paymentId: response?.error?.metadata?.payment_id,
          reason,
        }).catch(() => {});
        setError(`Payment failed: ${reason}. You can try again.`);
      });

      checkout.open();
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    if (!isFree && method === 'razorpay') {
      try {
        await payOnline();
      } catch (err) {
        setError(toErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    try {
      const response = await enrol(
        isPackage ? null : course._id,
        isFree ? 'free' : method,
        {
          ...(isPackage ? { packageIdentifier: activePackageId } : {}),
          ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
        }
      );
      setResult(response);

      if (response.granted) {
        setTimeout(() => navigate(isPackage ? '/my-courses' : `/my-courses/${course._id}`), 1200);
      }
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (result?.reservationLost) {
    return (
      <div className="mx-auto max-w-xl">
        <section className="card p-8 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-600">
            <TriangleAlert className="h-7 w-7" aria-hidden="true" />
          </span>
          <h2 className="mt-5 text-xl font-bold text-ink-900">
            {result.refundInitiated ? 'Offer Ended — Automatic Refund Initiated' : 'Offer Ended — Flagged for Priority Refund'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-600">{result.message}</p>
          {result.refundReference && (
            <p className="mt-3 font-mono text-[12px] text-ink-500">Refund ID: {result.refundReference}</p>
          )}
          {result.transactionId && (
            <p className="mt-1 font-mono text-[12px] text-ink-500">Transaction {result.transactionId}</p>
          )}
          <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Button
              type="button"
              onClick={() => {
                setResult(null);
                setAppliedCoupon(null);
                setCouponInput('');
                setCouponError('');
                if (isPackage) {
                  navigate(`/enrol/package/${activePackageId}`, { replace: true });
                } else {
                  navigate(`/courses/${course._id}/enrol`, { replace: true });
                }
              }}
            >
              Continue at Full Price ({formatPrice(basePrice)})
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button to="/courses" variant="secondary">
              Back to Browse Courses
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (result) {
    const granted = result.granted || result.alreadyEnrolled;
    return (
      <div className="mx-auto max-w-xl">
        <section className="card p-8 text-center">
          <span
            className={`mx-auto grid h-14 w-14 place-items-center rounded-full ${
              granted ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
            }`}
          >
            {granted ? (
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            ) : (
              <Hourglass className="h-7 w-7" aria-hidden="true" />
            )}
          </span>

          <h2 className="mt-5 text-xl font-bold text-ink-900">
            {granted
              ? result.paid
                ? "Payment successful — you're enrolled"
                : "You're enrolled"
              : result.paid
              ? 'Payment received'
              : 'Enrolment received'}
          </h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-ink-600">
            {granted
              ? `"${itemTitle}" is unlocked and ready. Taking you there now…`
              : result.paid
              ? `Your payment for "${itemTitle}" is confirmed. Access unlocks shortly — you'll get a notification.`
              : `We've recorded your enrolment in "${itemTitle}". Your access opens as soon as the payment is confirmed.`}
          </p>
          {result.transactionId && (
            <p className="mt-3 font-mono text-[12px] text-ink-500">Transaction {result.transactionId}</p>
          )}
          {!granted && !result.paid && !isFree && hasManualDetails && (
            <ManualPaymentDetails
              payments={payments}
              amount={formatPrice(price)}
              className="mx-auto mt-5 max-w-sm text-left"
            />
          )}

          <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Button to={granted && !isPackage ? `/my-courses/${course._id}` : '/my-courses'}>
              {granted ? 'Start learning' : 'Go to My Courses'}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button to="/courses" variant="secondary">
              Browse more courses
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (alreadyEnrolled || awaitingPayment) {
    return (
      <div className="mx-auto max-w-xl">
        <section className="card p-8 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-primary-50 text-primary-600">
            {alreadyEnrolled ? (
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            ) : (
              <Hourglass className="h-7 w-7" aria-hidden="true" />
            )}
          </span>
          <h2 className="mt-5 text-xl font-bold text-ink-900">
            {alreadyEnrolled
              ? isFullLms
                ? 'You already have Full LMS Access'
                : isPackage
                ? `You already have ${itemTitle}`
                : 'You already have this course'
              : 'Payment is being confirmed'}
          </h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-ink-600">
            {alreadyEnrolled
              ? `"${itemTitle}" is already active on your account.`
              : `We have your enrolment for "${itemTitle}". We'll notify you when it unlocks.`}
          </p>
          <div className="mt-7">
            <Button to={alreadyEnrolled && !isPackage ? `/my-courses/${course._id}` : '/my-courses'}>
              Go to My Courses
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Link
        to={isPackage ? '/courses?tab=packages' : `/courses/${course._id}`}
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-600 hover:text-ink-900"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {isPackage ? 'Back to Browse Courses' : 'Back to course details'}
      </Link>

      {error && <ErrorState message={error} />}

      {lastPaymentFailed && !error && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Your last payment for this course did not go through. You can try again below.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="min-w-0 space-y-6">
          <section className="card overflow-hidden border-[#E2E8F0] bg-[#FFFFFF]">
            {isPackage ? (
              <div>
                {isFullLms && (
                  <div
                    className="h-1.5 w-full"
                    style={{
                      background: 'linear-gradient(90deg, #4361EE 0%, #7C3AED 55%, #06B6D4 100%)',
                    }}
                  />
                )}
                <div className="p-6 space-y-5">
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                    {isFullLms && (
                      <div className="shrink-0">
                        <FullLmsIllustration className="sm:mx-0" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="primary">Tier {fullLmsPkg?.tier || (isFullLms ? 3 : 1)} Package</Badge>
                        <Badge tone="success">
                          {fullLmsPkg?.tier === 1
                            ? 'Class B'
                            : fullLmsPkg?.tier === 2
                            ? 'Class A'
                            : 'Full LMS'}
                        </Badge>
                        {isFullLms && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#06B6D4]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#0891B2]">
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            Complete Career Program
                          </span>
                        )}
                      </div>
                      <div>
                        <h1 className="text-xl font-extrabold tracking-tight text-[#101827] sm:text-2xl">
                          {programDetails?.programName ||
                            (isFullLms ? 'Full LMS System' : fullLmsPkg?.name || 'Programme Package')}
                        </h1>
                        {(programDetails?.programName || (isFullLms && fullLmsPkg?.name)) && (
                          <p className="mt-0.5 text-xs font-semibold text-[#4361EE]">
                            {programDetails?.programDomains?.length
                              ? programDetails.programDomains.join(' · ')
                              : fullLmsPkg?.name}
                          </p>
                        )}
                      </div>
                      <p className="text-sm leading-relaxed text-[#475569]">
                        {programDetails && appliedCoupon?.description
                          ? appliedCoupon.description
                          : fullLmsPkg?.description ||
                            'Complete data & analytics learning experience combining structured curriculum, sectorwise industrial projects, live mentoring, placement drives, and AI job & project portals.'}
                      </p>
                    </div>
                  </div>

                  {programDetails ? (
                    <div className="rounded-xl border border-[#4361EE]/20 bg-[#4361EE]/[0.05] p-3.5 text-xs leading-relaxed text-[#1E293B] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="font-bold text-[#101827]">
                          Program Configured via Coupon {appliedCoupon.code}
                        </strong>
                        <div className="flex flex-wrap gap-1.5">
                          {programDetails.hasInternship && (
                            <span className="rounded-md bg-[#06B6D4]/15 px-2 py-0.5 font-semibold text-[#0E7490]">
                              {programDetails.internshipDurationDays
                                ? `${programDetails.internshipDurationDays}-Day Internship`
                                : 'Internship Opportunity'}
                            </span>
                          )}
                          {programDetails.hasPlacementSupport && (
                            <span className="rounded-md bg-[#7C3AED]/12 px-2 py-0.5 font-semibold text-[#7C3AED]">
                              Placement Opportunities
                            </span>
                          )}
                        </div>
                      </div>
                      {programDetails.hasPlacementSupport && (
                        <p className="text-[11.5px] text-[#475569]">
                          Placement opportunities are offered according to the existing LMS placement policy based on program completion and partner openings (no guaranteed job placement).
                        </p>
                      )}
                    </div>
                  ) : isFullLms ? (
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/80 p-3.5 text-xs leading-relaxed text-[#1E293B]">
                      <strong className="font-semibold text-[#101827]">Program Summary:</strong>{' '}
                      Enrolling unlocks all {pkgCourses.length > 0 ? `${pkgCourses.length} included` : 'published'} analytics courses, study materials, hands-on industrial projects, placement drives, and career portal access under one complete plan.
                    </div>
                  ) : null}

                  {displayedPkgCourses.length > 0 && (
                    <div className="pt-1">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#64748B] mb-2.5">
                        Included Courses ({displayedPkgCourses.length})
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {displayedPkgCourses.map((c) => (
                          <span
                            key={c._id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-1 text-xs font-medium text-[#1E293B]"
                          >
                            <Sparkles className="h-3 w-3 text-[#4361EE]" aria-hidden="true" />
                            {c.title}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-5 p-5 sm:flex-row">
                <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden rounded-lg bg-ink-100 sm:w-48">
                  <CourseThumbnail course={course} />
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {course.category && <Badge tone="primary">{course.category}</Badge>}
                    <Badge tone="neutral">{course.level}</Badge>
                  </div>
                  <h2 className="mt-2.5 text-lg font-bold leading-snug text-ink-900">{course.title}</h2>
                  <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-ink-600">
                    {course.summary || course.description}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-500">
                    <span className="inline-flex items-center gap-1.5">
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      {course.lessonCount} lessons
                    </span>
                    {formatHours(course.hours) && (
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatHours(course.hours)}
                      </span>
                    )}
                    {course.certificateIncluded !== false && (
                      <span className="inline-flex items-center gap-1.5">
                        <Award className="h-3.5 w-3.5" aria-hidden="true" />
                        Certificate
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className="card p-6 border-[#E2E8F0] bg-[#FFFFFF]">
            {programDetails ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#101827]">
                      {programDetails.programName || 'Included Program Benefits'}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      Configured benefits &amp; access unlocked upon verified enrollment
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-[#4361EE]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#4361EE]">
                    {appliedCoupon?.code}
                  </span>
                </div>

                {programDetails.programBenefits?.length > 0 && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {programDetails.programBenefits.map((benefit) => (
                      <div
                        key={benefit}
                        className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/60 p-3 text-xs font-medium text-[#101827]"
                      >
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        <span>{benefit}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 text-xs">
                  {(programDetails.hasAiJobPortal || programDetails.portalAccess?.jobPortal) && (
                    <span className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-800">
                      AI Job Portal Access Included
                    </span>
                  )}
                  {(programDetails.hasProjectPortal || programDetails.portalAccess?.projectPortal) && (
                    <span className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 font-semibold text-teal-800">
                      Project Portal Access Included
                    </span>
                  )}
                  {programDetails.hasDoubtSupport && (
                    <span className="rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-1 font-semibold text-[#1E293B]">
                      Doubt Clarification Support Included
                    </span>
                  )}
                  {programDetails.hasCertificates && (
                    <span className="rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-1 font-semibold text-[#1E293B]">
                      Certificates Included
                    </span>
                  )}
                  {programDetails.hasInternship && (
                    <span className="rounded-lg border border-[#06B6D4]/30 bg-[#06B6D4]/10 px-2.5 py-1 font-semibold text-[#0E7490]">
                      {programDetails.internshipDurationDays
                        ? `Internship Opportunity: ${programDetails.internshipDurationDays} Days`
                        : 'Internship Opportunity Included'}
                    </span>
                  )}
                  {programDetails.hasPlacementSupport && (
                    <span className="rounded-lg border border-[#7C3AED]/25 bg-[#7C3AED]/10 px-2.5 py-1 font-semibold text-[#7C3AED]">
                      Placement Opportunities (LMS Placement Policy)
                    </span>
                  )}
                </div>
              </div>
            ) : isFullLms ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#101827]">Program Benefits</h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      Everything included with your Full LMS System enrollment
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-[#4361EE]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#4361EE]">
                    {FULL_LMS_BENEFITS.length} Key Benefits
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {FULL_LMS_BENEFITS.map(({ label, description, icon: Icon, tone }) => (
                    <div
                      key={label}
                      className="flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/55 p-3.5 transition hover:border-[#4361EE]/30 hover:bg-[#F1F5F9]"
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ${benefitToneClass(
                          tone
                        )}`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-[13px] font-bold text-[#101827]">{label}</h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">
                          {description}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {features.length > 0 && (
                  <div className="border-t border-[#E2E8F0] pt-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                      Curriculum &amp; Platform Coverage
                    </h3>
                    <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
                      {features.map((feature) => (
                        <li key={feature} className="flex gap-2 text-xs leading-relaxed text-[#1E293B]">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <>
                <h2 className="text-base font-semibold text-ink-900">What you get</h2>
                <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                  {features.map((feature) => (
                    <li key={feature} className="flex gap-2.5 text-sm leading-relaxed text-ink-700">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      {feature}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {!isFree && (
            <section className="card p-6">
              <h2 className="text-base font-semibold text-ink-900">Payment method</h2>
              <p className="mt-1 text-[13px] text-ink-500">
                {online
                  ? 'Pay securely online and access unlocks the moment the payment succeeds.'
                  : "Pick how you'd like to pay. Use the details below, and access unlocks once the payment is confirmed."}
              </p>

              <fieldset className="mt-4 grid gap-3 sm:grid-cols-2">
                <legend className="sr-only">Payment method</legend>
                {methods.map(({ value, label, hint, icon: Icon }) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3.5 transition ${
                      method === value
                        ? 'border-primary-500 bg-primary-50/60 ring-1 ring-primary-500/20'
                        : 'border-ink-200 hover:border-ink-300 hover:bg-ink-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment-method"
                      value={value}
                      checked={method === value}
                      onChange={() => setMethod(value)}
                      className="h-4 w-4 border-ink-300 text-primary-600 focus:ring-primary-500/30"
                    />
                    <Icon className="h-5 w-5 shrink-0 text-ink-500" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink-900">{label}</span>
                      <span className="block truncate text-xs text-ink-500">{hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              {method !== 'razorpay' && hasManualDetails && (
                <ManualPaymentDetails payments={payments} amount={formatPrice(price)} className="mt-5" />
              )}
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-20">
          <form onSubmit={handleSubmit} className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-card">
            <div className="flex items-center justify-between bg-[#101827] px-5 py-3.5 text-white">
              <h2 className="text-sm font-bold tracking-wide">Order Summary</h2>
              {isPackage && (
                <span className="inline-flex items-center rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#06B6D4]">
                  {isFullLms ? 'Full LMS System' : `Tier ${fullLmsPkg?.tier || 1}`}
                </span>
              )}
            </div>

            <div className="p-5 space-y-4">
              {/* Highlighted Pricing Card */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/85 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-[#64748B]">Original Program Price</span>
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      totalSavings > 0 ? 'text-[#64748B] line-through' : 'text-[#1E293B]'
                    }`}
                  >
                    {formatPrice(displayBasePrice)}
                  </span>
                </div>

                {totalSavings > 0 && (
                  <>
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-medium text-emerald-700">
                        Coupon Discount {appliedCoupon ? `(${appliedCoupon.code})` : ''}
                      </span>
                      <span className="font-bold tabular-nums text-emerald-700">
                        −{formatPrice(totalSavings)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                      <span>Amount Saved</span>
                      <span className="tabular-nums">{formatPrice(totalSavings)}</span>
                    </div>
                  </>
                )}

                <div className="border-t border-[#CBD5E1] pt-3 flex items-baseline justify-between gap-3">
                  <div>
                    <span className="block text-xs font-bold uppercase tracking-wider text-[#1E293B]">
                      Final Payable
                    </span>
                    <span className="text-[11px] text-[#64748B]">
                      {isFree ? 'Zero payment required' : 'One-time enrollment fee'}
                    </span>
                  </div>
                  <span className="text-2xl font-extrabold tracking-tight tabular-nums text-[#101827]">
                    {formatPrice(price)}
                  </span>
                </div>
              </div>

              {/* Coupon Code Box */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3 space-y-2">
                <label className="text-xs font-bold text-[#1E293B] flex items-center gap-1.5">
                  <Tag className="h-3.5 w-3.5 text-[#4361EE]" />
                  Apply Coupon Code
                </label>
                {appliedCoupon ? (
                  <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-emerald-800">{appliedCoupon.code}</span>
                      <span className="ml-1.5 text-emerald-700">
                        (−{formatPrice(appliedCoupon.discountAmount)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setCouponInput('');
                        setCouponError('');
                      }}
                      className="text-emerald-700 hover:text-emerald-900"
                      aria-label="Remove coupon"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => {
                        setCouponInput(e.target.value.toUpperCase());
                        if (couponError) setCouponError('');
                      }}
                      placeholder="Enter coupon code"
                      className="min-w-0 flex-1 rounded-lg border border-[#CBD5E1] bg-[#F1F5F9]/60 px-2.5 py-1.5 text-xs uppercase text-[#101827] placeholder:normal-case placeholder:text-[#64748B] focus:border-[#4361EE] focus:bg-white focus:outline-none"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={handleApplyCoupon}
                      loading={couponBusy}
                      disabled={couponBusy}
                    >
                      Apply
                    </Button>
                  </div>
                )}
                {couponError && <p className="text-[11px] font-medium text-red-600">{couponError}</p>}
              </div>

              <p className="text-xs leading-relaxed text-[#475569]">
                Enrolling as <strong className="font-semibold text-[#101827]">{student?.name}</strong>{' '}
                ({student?.email}).
              </p>

              <Button
                type="submit"
                size="lg"
                fullWidth
                loading={submitting}
                disabled={submitting}
                className="bg-[#4361EE] font-bold text-white shadow-sm hover:bg-[#3651D4]"
              >
                {isFree
                  ? 'Enrol for Free'
                  : method === 'razorpay'
                  ? `Pay ${formatPrice(price)} securely`
                  : `Confirm & pay ${formatPrice(price)}`}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>

              <p className="flex items-start gap-2 text-xs leading-relaxed text-[#64748B]">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {isFree
                  ? 'Access is granted immediately.'
                  : method === 'razorpay'
                  ? `Payments are processed by Razorpay for ${branding.platformName}. You'll be enrolled automatically.`
                  : 'Your enrolment is recorded now and access unlocks as soon as payment is confirmed.'}
              </p>

              {!isFree && method === 'razorpay' && payments.razorpayKeyId?.startsWith('rzp_test_') && (
                <p
                  role="note"
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800"
                >
                  Online payment is in test mode, so no real money can be taken yet — a UPI app will not accept
                  this checkout&apos;s QR code.
                </p>
              )}

              <div className="flex items-start gap-2 border-t border-[#E2E8F0] pt-4 text-xs leading-relaxed text-[#64748B]">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                Lessons stream from private storage through our own API — no shareable video link ever
                reaches the browser.
              </div>
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
}

function ManualPaymentDetails({ payments, amount, className = '' }) {
  return (
    <div className={`rounded-xl border border-primary-100 bg-primary-50/50 p-4 ${className}`}>
      <p className="flex items-center gap-2 text-sm font-semibold text-ink-900">
        <Info className="h-4 w-4 text-primary-600" aria-hidden="true" />
        How to pay {amount}
      </p>
      <dl className="mt-3 space-y-2 text-[13px]">
        {payments.upiId && (
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">UPI ID</dt>
            <dd className="font-mono text-ink-900">{payments.upiId}</dd>
          </div>
        )}
        {payments.bankDetails && (
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Bank transfer</dt>
            <dd className="whitespace-pre-line text-ink-900">{payments.bankDetails}</dd>
          </div>
        )}
        {payments.instructions && <p className="whitespace-pre-line text-ink-700">{payments.instructions}</p>}
      </dl>
    </div>
  );
}
