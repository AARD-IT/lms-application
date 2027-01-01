import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Laptop, ShieldCheck, Tag } from 'lucide-react';
import AuthLayout from '../components/layout/AuthLayout.jsx';
import Button from '../components/common/Button.jsx';
import Input from '../components/common/Input.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { activateWithCoupon, getActivationStatus, getEligibleCoupons, toErrorMessage } from '../api/client.js';

const points = [
  'Verified coupon code issued after company Razorpay payment confirmation',
  'Instantly unlocks all courses permitted by your package tier',
  'No additional payment or checkout required inside the LMS',
];

export default function StudentActivation() {
  const { isAuthenticated, student } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [couponCode, setCouponCode] = useState(() => (searchParams.get('code') || '').toUpperCase());
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activatedSuccess, setActivatedSuccess] = useState(null);
  const [existingActivation, setExistingActivation] = useState(null);
  const [eligibleCoupons, setEligibleCoupons] = useState([]);

  useEffect(() => {
    if (!isAuthenticated) return;
    getActivationStatus()
      .then((status) => {
        if (status?.isActivated || status?.effectiveAccessStatus === 'Active') {
          setExistingActivation(status);
        }
      })
      .catch(() => {});

    getEligibleCoupons()
      .then((res) => {
        const list = (res?.eligibleCoupons || []).filter((c) => c.isAccessCoupon !== false);
        setEligibleCoupons(list);
      })
      .catch(() => {});
  }, [isAuthenticated]);

  const onSubmit = async (event) => {
    event.preventDefault();
    setSubmitError('');

    if (!isAuthenticated) {
      navigate(`/login?next=${encodeURIComponent('/activate')}`);
      return;
    }

    const cleanCode = couponCode.trim().toUpperCase();
    if (!cleanCode) {
      setSubmitError('Enter your verified coupon code.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await activateWithCoupon({ code: cleanCode });
      setActivatedSuccess(result);
    } catch (err) {
      setSubmitError(toErrorMessage(err, 'Activation failed. Please verify your coupon code and try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (existingActivation) {
    return (
      <AuthLayout
        title="Course Access Already Active"
        subtitle="Your LMS package access is already active on your account."
        points={points}
      >
        <div className="space-y-6 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 shadow-inner">
            <CheckCircle2 className="h-10 w-10" />
          </div>

          <div>
            <h2 className="text-2xl font-bold tracking-tight text-surface-900">
              Your Courses Are Unlocked
            </h2>
            <p className="mt-2 text-sm text-surface-600">
              {existingActivation.effectiveAccessPackage || existingActivation.packageName
                ? `Active Package: "${existingActivation.effectiveAccessPackage || existingActivation.packageName}". `
                : ''}
              You can open your learning dashboard right away.
            </p>
          </div>

          {(existingActivation.portalAccess?.jobPortal || existingActivation.portalAccess?.projectPortal) && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-left">
              <span className="block text-xs font-semibold uppercase tracking-wider text-indigo-800">
                Included Portals
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {existingActivation.portalAccess?.jobPortal && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-indigo-800 border border-indigo-200">
                    <CheckCircle2 className="h-3.5 w-3.5 text-indigo-600" />
                    AI Job Portal Access
                  </span>
                )}
                {existingActivation.portalAccess?.projectPortal && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 border border-teal-200">
                    <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                    Project Portal Access
                  </span>
                )}
              </div>
              <p className="mt-2 text-[11px] text-indigo-900/80">
                Validity:{' '}
                {existingActivation.activeCoupon?.expiresAt
                  ? `Until ${new Date(existingActivation.activeCoupon.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
                  : 'Lifetime access'}
              </p>
            </div>
          )}

          <Button
            type="button"
            variant="primary"
            size="lg"
            className="w-full flex items-center justify-center gap-2"
            onClick={() => navigate('/my-courses', { replace: true })}
          >
            <span>Go to My Courses</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (activatedSuccess) {
    return (
      <AuthLayout
        title="Course Access Activated"
        subtitle="Your verified package courses have been unlocked."
        points={points}
      >
        <div className="space-y-6 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 shadow-inner">
            <CheckCircle2 className="h-10 w-10" />
          </div>

          <div>
            <h2 className="text-2xl font-bold tracking-tight text-surface-900">
              {activatedSuccess.packageName} Activated!
            </h2>
            <p className="mt-2 text-sm text-surface-600">
              Coupon <span className="font-mono font-bold">{activatedSuccess.code}</span> has been redeemed. Your permitted courses are now active in My Courses.
            </p>
          </div>

          {activatedSuccess.grantedCourses?.length > 0 && (
            <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 text-left">
              <span className="block text-xs font-semibold uppercase tracking-wider text-surface-500">
                Unlocked Courses ({activatedSuccess.grantedCourses.length})
              </span>
              <ul className="mt-3 space-y-2">
                {activatedSuccess.grantedCourses.map((course) => (
                  <li key={course._id || course.id} className="flex items-center gap-2.5 text-sm font-medium text-surface-900">
                    <span className="h-2 w-2 rounded-full bg-primary-600" />
                    <span>{course.title || 'Course'}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(activatedSuccess.portalAccess?.jobPortal || activatedSuccess.portalAccess?.projectPortal) && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-left">
              <span className="block text-xs font-semibold uppercase tracking-wider text-indigo-800">
                Unlocked Portals
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {activatedSuccess.portalAccess?.jobPortal && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-indigo-800 border border-indigo-200">
                    <CheckCircle2 className="h-3.5 w-3.5 text-indigo-600" />
                    AI Job Portal Access
                  </span>
                )}
                {activatedSuccess.portalAccess?.projectPortal && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 border border-teal-200">
                    <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                    Project Portal Access
                  </span>
                )}
              </div>
              <p className="mt-2 text-[11px] text-indigo-900/80">
                Validity:{' '}
                {activatedSuccess.expiresAt
                  ? `Until ${new Date(activatedSuccess.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
                  : 'Lifetime access'}
              </p>
            </div>
          )}

          <Button
            type="button"
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => navigate('/my-courses', { replace: true })}
          >
            Start Learning Now
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Activate Courses with Coupon Code"
      subtitle="Enter the verified access coupon code issued after external payment verification."
      points={points}
      footer={
        <div className="text-center text-sm text-surface-600">
          Need to sign in first?{' '}
          <Link to="/login?next=/activate" className="font-semibold text-primary-600 hover:text-primary-700">
            Sign in to your LMS account
          </Link>
        </div>
      }
    >
      <form onSubmit={onSubmit} className="space-y-6">
        {submitError && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-relaxed text-red-900">
            <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-600" />
            <div className="flex-1">
              <p className="font-semibold">Activation Failed</p>
              <p className="mt-0.5">{submitError}</p>
            </div>
          </div>
        )}

        {!isAuthenticated ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-2">
            <p className="font-semibold">Sign in required for coupon activation</p>
            <p>Sign in with the LMS email used for your company Razorpay payment verification so we can unlock your courses.</p>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => navigate(`/login?next=${encodeURIComponent('/activate')}`)}
            >
              Sign In to Continue
            </Button>
          </div>
        ) : (
          <div className="rounded-xl border border-surface-200 bg-surface-50 px-4 py-3 text-xs text-surface-700">
            Signed in as <strong className="text-surface-900">{student?.email}</strong>
          </div>
        )}

        <div>
          <Input
            id="coupon-code"
            name="couponCode"
            type="text"
            label="Verified Access Coupon Code"
            placeholder="Enter your coupon code"
            value={couponCode}
            onChange={(e) => {
              setCouponCode(e.target.value.toUpperCase());
              if (submitError) setSubmitError('');
            }}
            icon={Tag}
            disabled={submitting}
          />
        </div>

        {eligibleCoupons.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-surface-700">Available access codes for your account:</p>
            <div className="flex flex-wrap gap-2">
              {eligibleCoupons.map((ec) => {
                const hasJob = Boolean(ec.programDetails?.hasAiJobPortal || ec.programDetails?.portalAccess?.jobPortal);
                const hasProj = Boolean(ec.programDetails?.hasProjectPortal || ec.programDetails?.portalAccess?.projectPortal);
                return (
                  <button
                    key={ec._id || ec.code}
                    type="button"
                    onClick={() => setCouponCode(ec.code)}
                    className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-primary-200 bg-primary-50 px-3 py-1.5 text-xs font-bold text-primary-700 hover:bg-primary-100"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span className="font-mono">{ec.code}</span>
                    {hasJob && (
                      <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                        AI Job Portal
                      </span>
                    )}
                    {hasProj && (
                      <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                        Project Portal
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="rounded-xl border border-primary-100 bg-primary-50/50 p-4">
          <div className="flex items-start gap-3">
            <Laptop className="h-5 w-5 flex-shrink-0 text-primary-600 mt-0.5" />
            <div className="text-xs text-primary-950 leading-relaxed">
              <span className="font-semibold block text-primary-900 mb-0.5">
                Coupon-Based Course Activation
              </span>
              Each verified access coupon unlocks the exact courses in your authorized package immediately with no extra payment inside the LMS.
            </div>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          loading={submitting}
          disabled={submitting || !couponCode.trim()}
        >
          <ShieldCheck className="mr-2 h-4 w-4" />
          Activate My Courses
        </Button>
      </form>
    </AuthLayout>
  );
}
