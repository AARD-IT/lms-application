import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle2,
  FolderGit2,
  KeyRound,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import Button from '../common/Button.jsx';
import { formatPrice } from '../../utils/course.js';
import { FULL_LMS_BENEFITS, FullLmsIllustration } from './FullLmsHighlights.jsx';

const BOTTOM_STRIP_PILLARS = [
  { label: 'Industry-Relevant Learning', icon: Layers },
  { label: 'Real-World Projects', icon: FolderGit2 },
  { label: 'Recognized Certificates', icon: Award },
  { label: 'Internship & Placement Support', icon: Briefcase },
];

const BENEFIT_ICON_TONES = {
  blue: 'bg-[#4361EE]/10 text-[#4361EE]',
  purple: 'bg-[#7C3AED]/10 text-[#7C3AED]',
  cyan: 'bg-[#06B6D4]/15 text-[#0891B2]',
};

/**
 * Main Full LMS System enrollment banner for Browse Courses:
 * - Left: educational illustration, active status, headline, summary & 10-item benefits grid
 * - Right: Full LMS Package pricing, dynamic coupon validation, checkout CTA, 4-digit PIN & Activate CTA
 * - Bottom strip: 4 core program trust pillars
 */
export default function FullLmsBanner({
  isAuthenticated,
  student,
  activationData,
  activatedPkgIdentifier,
  fullLmsPackage,
  eligibleCouponsData,
  activationCode,
  onActivationCodeChange,
  onActivateWithCoupon,
  activationSubmitting,
  activationError,
  activationSuccess,
  activatedPackageResult,
}) {
  const isFullUnlocked = Boolean(student?.fullAccess || activatedPkgIdentifier === 'full-lms');
  const activeCouponInfo = activationData?.activeCoupon || null;
  const activePackageLabel =
    isFullUnlocked
      ? fullLmsPackage?.name || activationData?.packageName || 'Full LMS Access'
      : activeCouponInfo?.label ||
        (activationData?.isActivated && activationData?.packageName ? activationData.packageName : '');

  return (
    <section
      aria-label="Full LMS System Enrollment"
      className="mx-auto w-full overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_10px_32px_-8px_rgba(16,24,39,0.08)]"
    >
      {/* Brand accent top rule */}
      <div
        className="h-1.5 w-full"
        style={{ background: 'linear-gradient(90deg, #4361EE 0%, #7C3AED 52%, #06B6D4 100%)' }}
      />

      <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_384px]">
        {/* Left Main Area: Banner Intro + 10 Benefits Grid */}
        <div className="flex flex-col justify-between gap-6 p-5 sm:p-7 lg:p-8">
          {/* Header Row with Educational Image + Headline + Status */}
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="flex shrink-0 justify-center sm:justify-start">
              <FullLmsIllustration className="h-32 w-40 sm:h-36 sm:w-44 rounded-2xl border border-[#E2E8F0]" />
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#4361EE]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">
                  <Sparkles className="h-3 w-3 text-[#7C3AED]" aria-hidden="true" />
                  Full LMS System
                </span>

                {activePackageLabel ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#06B6D4]/30 bg-[#06B6D4]/12 px-3 py-1 text-[11px] font-bold text-[#0E7490]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#06B6D4]" aria-hidden="true" />
                    Active Package: {activePackageLabel}
                  </span>
                ) : isAuthenticated ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F1F5F9] px-3 py-1 text-[11px] font-semibold text-[#1E293B]">
                    Status: Ready to Enroll or Activate
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F1F5F9] px-3 py-1 text-[11px] font-semibold text-[#1E293B]">
                    Complete All-Access Program
                  </span>
                )}
              </div>

              <h2 className="text-xl font-extrabold tracking-tight text-[#101827] sm:text-2xl">
                Get Access to the Full LMS System
              </h2>

              <p className="max-w-2xl text-sm leading-relaxed text-[#475569]">
                Unlock every Analytics Avenue course, structured study materials, sector-based industrial projects,
                placement drive opportunities, and dedicated career portals in one unified program.
              </p>
            </div>
          </div>

          {/* 10-Item Benefits Grid */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                What You Get Inside Full LMS
              </p>
              <span className="text-[11px] font-semibold text-[#4361EE]">
                {FULL_LMS_BENEFITS.length} Included Benefits
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {FULL_LMS_BENEFITS.map(({ label, icon: Icon, tone }) => {
                const isProjectPortal = label === 'Project Portal';
                const isJobPortal = label === 'AI Job Portal';
                const isAdditionalService = [
                  'Placement Guidance',
                  'Live Mentor Assist',
                  'Sectorwise Industrial Projects',
                  'Placement Drive Access',
                ].includes(label);

                const projectUnlocked = Boolean(
                  student?.fullAccess || activationData?.portalAccess?.projectPortal
                );
                const jobUnlocked = Boolean(
                  student?.fullAccess || activationData?.portalAccess?.jobPortal
                );

                const isPortalRestricted =
                  (isProjectPortal && !projectUnlocked) ||
                  (isJobPortal && isAuthenticated && !jobUnlocked);

                return (
                  <div
                    key={label}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition ${
                      isPortalRestricted
                        ? 'border-amber-200/80 bg-amber-50/50'
                        : 'border-[#E2E8F0] bg-[#F1F5F9]/60 hover:border-[#4361EE]/35 hover:bg-[#FFFFFF] hover:shadow-2xs'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                          BENEFIT_ICON_TONES[tone] || BENEFIT_ICON_TONES.blue
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="truncate text-[13px] font-semibold leading-snug text-[#101827]">
                        {label}
                      </span>
                    </div>
                    {isPortalRestricted ? (
                      <span
                        title="Separate authorized entitlement required — not automatically included in course coupons."
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                      >
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        Restricted
                      </span>
                    ) : isAdditionalService && !student?.fullAccess ? (
                      <span
                        title="Managed separately from learning course package coupons."
                        className="inline-flex shrink-0 items-center rounded-md bg-[#E2E8F0]/70 px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]"
                      >
                        Separate Service
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right-Side Program Status & Coupon Activation Card */}
        <aside
          aria-label="Program Access and Coupon Activation"
          className="flex flex-col justify-between gap-4 border-t border-[#E2E8F0] bg-[#F1F5F9]/85 p-5 sm:p-6 lg:border-l lg:border-t-0"
        >
          {/* Card 1: Full LMS Package Fee & Verified Package Authorization */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 shadow-xs space-y-3.5">
            <div className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] pb-3">
              <div className="min-w-0">
                <span className="inline-block rounded-md bg-[#7C3AED]/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#7C3AED]">
                  Company-Verified Access
                </span>
                <h3 className="mt-1.5 text-base font-bold text-[#101827]">
                  LMS Package Authorization
                </h3>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Payments are verified externally through the company&apos;s Razorpay account before an activation coupon is issued.
                </p>
              </div>
              {fullLmsPackage?.price != null && (
                <div className="shrink-0 text-right">
                  <span className="block text-2xl font-extrabold tracking-tight tabular-nums text-[#101827]">
                    {formatPrice(fullLmsPackage.price)}
                  </span>
                  <span className="block text-[10.5px] font-medium text-[#64748B]">
                    Full LMS fee
                  </span>
                </div>
              )}
            </div>

            {activePackageLabel ? (
              <div className="space-y-2.5">
                <div className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{activePackageLabel} Active</span>
                </div>
                <Link
                  to="/my-courses"
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[#101827] px-4 text-xs font-semibold text-[#FFFFFF] transition hover:bg-[#1E293B]"
                >
                  <span>Go to My Courses</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/60 p-3 text-xs text-[#1E293B] space-y-1.5">
                <p className="font-semibold text-[#101827]">How activation works:</p>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#475569]">
                  <li>Select your learning package with our admissions team.</li>
                  <li>Complete payment using the official company Razorpay payment link.</li>
                  <li>After payment verification, receive your package coupon code from the admin.</li>
                  <li>Enter your coupon code below to unlock your authorized courses.</li>
                </ol>
              </div>
            )}

            {isAuthenticated && eligibleCouponsData && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] pt-0.5">
                {eligibleCouponsData.eligibleCoupons?.length > 0 ? (
                  <span>
                    Assigned Package Coupons:{' '}
                    <strong className="text-[#101827]">{eligibleCouponsData.eligibleCoupons.length} Ready</strong>
                  </span>
                ) : (
                  <span>
                    Status:{' '}
                    <strong className="text-[#101827]">
                      {activationData?.effectiveAccessStatus || 'Awaiting Coupon Activation'}
                    </strong>
                  </span>
                )}
                {activationData?.effectiveAccessStatus && (
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                    {activationData.effectiveAccessStatus}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Card 2: Activate Courses with Coupon Code */}
          <form
            onSubmit={onActivateWithCoupon}
            className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 shadow-xs space-y-3"
          >
            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#4361EE]/10 text-[#4361EE]">
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div>
                <span className="block text-xs font-bold text-[#101827]">
                  Activate Courses with Coupon Code
                </span>
                <span className="block text-[10.5px] text-[#64748B]">
                  Enter the package coupon code provided by your admissions team.
                </span>
              </div>
            </div>

            <div>
              <label htmlFor="coupon-activate-input" className="sr-only">
                Coupon code
              </label>
              <input
                id="coupon-activate-input"
                type="text"
                value={activationCode}
                onChange={(e) => onActivationCodeChange(e.target.value.toUpperCase())}
                disabled={activationSubmitting}
                placeholder="Enter your coupon code"
                className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F1F5F9]/75 px-3 font-mono text-xs font-bold uppercase tracking-wider text-[#101827] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[#64748B] transition focus:border-[#4361EE] focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20 disabled:opacity-50"
              />
            </div>

            {isAuthenticated && eligibleCouponsData?.eligibleCoupons?.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10.5px] font-medium text-[#64748B]">Your assigned coupon:</p>
                <div className="flex flex-wrap gap-1.5">
                  {eligibleCouponsData.eligibleCoupons
                    .slice(0, 4)
                    .map((ec) => (
                      <button
                        key={ec._id || ec.code}
                        type="button"
                        onClick={() => onActivationCodeChange(ec.code)}
                        title={ec.programDetails?.programName || ec.description || ec.code}
                        className="inline-flex items-center gap-1 rounded-md border border-[#4361EE]/25 bg-[#4361EE]/[0.06] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#4361EE] transition hover:bg-[#4361EE]/15"
                      >
                        <KeyRound className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>{ec.code}</span>
                        {ec.programDetails?.couponTierLabel && (
                          <span className="font-sans font-medium text-[#64748B]">
                            ({ec.programDetails.couponTierLabel})
                          </span>
                        )}
                      </button>
                    ))}
                </div>
              </div>
            )}

            {activationError && (
              <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-red-50 px-2.5 py-2 text-[11px] font-medium text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{activationError}</span>
              </p>
            )}
            {activationSuccess && (
              <div role="status" className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] font-medium text-emerald-800">
                <p className="flex items-start gap-1.5 font-semibold">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>{activationSuccess}</span>
                </p>
                {activatedPackageResult?.grantedCourses?.length > 0 && (
                  <div className="rounded-md bg-white/80 p-2 text-[10.5px] text-[#101827] space-y-1">
                    <p className="font-bold text-emerald-800">
                      Unlocked Package: {activatedPackageResult.packageName}
                    </p>
                    <ul className="space-y-0.5 text-[#334155]">
                      {activatedPackageResult.grantedCourses.map((c) => (
                        <li key={c._id}>• {c.title}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <Link
                  to="/my-courses"
                  className="inline-flex items-center gap-1 font-bold text-emerald-800 underline hover:text-emerald-950"
                >
                  Open My Courses <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            )}

            <Button
              type="submit"
              size="sm"
              variant="primary"
              loading={activationSubmitting}
              disabled={activationSubmitting}
              className="h-10 w-full rounded-xl bg-[#4361EE] text-xs font-bold text-[#FFFFFF] hover:bg-[#3651D4]"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Activate My Courses</span>
            </Button>
          </form>
        </aside>
      </div>

      {/* Bottom Benefits Strip */}
      <div className="border-t border-[#1E293B] bg-[#101827] px-5 py-3.5 sm:px-7">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {BOTTOM_STRIP_PILLARS.map(({ label, icon: Icon }) => (
            <div key={label} className="flex items-center gap-2.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#FFFFFF]/10 text-[#06B6D4]">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="text-xs font-semibold tracking-wide text-[#FFFFFF]">{label}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
