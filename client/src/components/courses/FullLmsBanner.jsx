import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';
import { formatPrice } from '../../utils/course.js';

const LEFT_CARDS = [
  {
    id: 'courses-materials',
    title: 'Courses and materials',
    color: '#2458E6',
    rows: [
      { label: 'All courses', separate: false },
      { label: 'Study materials', separate: false },
    ],
  },
  {
    id: 'assessments-certificates',
    title: 'Assessments and certificates',
    color: '#0F9F8F',
    rows: [
      { label: 'Practical assessments', separate: false },
      { label: 'Certificates', separate: false },
    ],
  },
  {
    id: 'industry-projects',
    title: 'Industry projects',
    color: '#7A4EE0',
    rows: [
      { label: 'Sectorwise industrial projects', separate: true },
      { label: 'Project portal', separate: false },
    ],
  },
];

const RIGHT_CARDS = [
  {
    id: 'mentorship',
    title: 'Mentorship',
    color: '#E08A1E',
    rows: [{ label: 'Live mentor assistance', separate: true }],
  },
  {
    id: 'placement-support',
    title: 'Placement support',
    color: '#D9467A',
    rows: [
      { label: 'Placement guidance', separate: true },
      { label: 'Placement drive', separate: true },
    ],
  },
  {
    id: 'jobs',
    title: 'Jobs',
    color: '#2458E6',
    rows: [{ label: 'AI job portal', separate: false }],
  },
];

const ACTIVATION_STEPS = [
  'Select your package with our admissions team',
  'Pay using the official company Razorpay link',
  'After verification, receive your coupon code from the admin',
  'Enter the code to unlock your courses',
];

function FeatureCard({ card, side, dotRef, fullWidth = false }) {
  return (
    <div
      className={`relative rounded-[16px] border border-[#DBE3F5] bg-[#FBFCFF] p-[12px] shadow-[0_10px_28px_-8px_rgba(36,88,230,0.12)] ${
        fullWidth ? 'w-full' : 'w-[260px]'
      }`}
    >
      {/* Blue dot where the curved SVG connector meets the card on 3-column layout */}
      {dotRef && (
        <span
          ref={dotRef}
          aria-hidden="true"
          className={`absolute top-1/2 z-10 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-[#2458E6] ${
            side === 'left' ? '-right-[5px]' : '-left-[5px]'
          }`}
        />
      )}

      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-[14px] w-[14px] shrink-0 rounded-[4px]"
          style={{ backgroundColor: card.color }}
        />
        <h3 className="text-[14px] font-bold leading-snug text-[#0F1B33]">{card.title}</h3>
      </div>

      <div className="mt-2 space-y-1.5">
        {card.rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-2 rounded-[10px] border border-[#E6EBF6] bg-[#FFFFFF] px-[10px] py-[6px]"
          >
            <span className="min-w-0 flex-1 text-[12.5px] font-medium leading-tight text-[#0F1B33]">
              {row.label}
            </span>
            {row.separate && (
              <span className="shrink-0 whitespace-nowrap rounded-full border border-[#E2E8F0] bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[#52607A]">
                Separate service
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Full LMS System section on the learner-side Browse Courses page.
 * Sized to fit comfortably inside a 1366 x 650 laptop viewport beside the sidebar,
 * with dynamically redrawn curved SVG connectors anchored close to /student.png.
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
  const sectionRef = useRef(null);
  const stageRef = useRef(null);
  const studentTargetRef = useRef(null);
  const dotRefs = useRef({});

  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [studentImgMissing, setStudentImgMissing] = useState(false);
  const [useDesktopLayout, setUseDesktopLayout] = useState(false);
  const [connectorPaths, setConnectorPaths] = useState([]);

  const studentImgSrc = `${import.meta.env.BASE_URL}student.png`;

  useEffect(() => {
    setStudentImgMissing(false);
  }, [studentImgSrc]);

  const isFullUnlocked = Boolean(student?.fullAccess || activatedPkgIdentifier === 'full-lms');
  const activeCouponInfo = activationData?.activeCoupon || null;
  const activePackageLabel =
    isFullUnlocked
      ? fullLmsPackage?.name || activationData?.packageName || 'Full LMS Access'
      : activeCouponInfo?.label ||
        (activationData?.isActivated && activationData?.packageName ? activationData.packageName : '');

  const dynamicPriceText =
    fullLmsPackage?.price != null ? formatPrice(fullLmsPackage.price) : '—';

  const registerDotRef = useCallback(
    (cardId) => (el) => {
      if (el) dotRefs.current[cardId] = el;
      else delete dotRefs.current[cardId];
    },
    []
  );

  // Keep 3-column layout while content width is 850px or more; stack cleanly below 850px.
  useEffect(() => {
    const evaluateLayout = () => {
      const cw = sectionRef.current
        ? sectionRef.current.clientWidth
        : typeof window !== 'undefined'
          ? window.innerWidth
          : 1000;
      setUseDesktopLayout(cw >= 850);
    };

    evaluateLayout();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(evaluateLayout) : null;
    if (ro && sectionRef.current) ro.observe(sectionRef.current);
    window.addEventListener('resize', evaluateLayout);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', evaluateLayout);
    };
  }, []);

  const recomputeConnectors = useCallback(() => {
    if (!useDesktopLayout || !stageRef.current || !studentTargetRef.current) {
      setConnectorPaths([]);
      return;
    }

    const stageRect = stageRef.current.getBoundingClientRect();
    const imgRect = studentTargetRef.current.getBoundingClientRect();
    if (!stageRect.width || !imgRect.width || !imgRect.height) return;

    // Anchor curve endpoints close to the rendered student image silhouette with no large gap.
    const studentLeftX = imgRect.left - stageRect.left + Math.min(18, imgRect.width * 0.08);
    const studentRightX = imgRect.right - stageRect.left - Math.min(18, imgRect.width * 0.08);
    const targetYs = [
      imgRect.top - stageRect.top + imgRect.height * 0.24,
      imgRect.top - stageRect.top + imgRect.height * 0.48,
      imgRect.top - stageRect.top + imgRect.height * 0.72,
    ];

    const nextPaths = [];
    const buildCurve = (card, idx, side) => {
      const dotEl = dotRefs.current[card.id];
      if (!dotEl) return;
      const dotRect = dotEl.getBoundingClientRect();
      const x1 = dotRect.left + dotRect.width / 2 - stageRect.left;
      const y1 = dotRect.top + dotRect.height / 2 - stageRect.top;
      const x2 = side === 'left' ? studentLeftX : studentRightX;
      const y2 = targetYs[idx];
      const dx = (x2 - x1) * 0.55;
      nextPaths.push({
        id: card.id,
        d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
      });
    };

    LEFT_CARDS.forEach((c, i) => buildCurve(c, i, 'left'));
    RIGHT_CARDS.forEach((c, i) => buildCurve(c, i, 'right'));
    setConnectorPaths(nextPaths);
  }, [useDesktopLayout]);

  useLayoutEffect(() => {
    recomputeConnectors();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recomputeConnectors) : null;
    if (ro && stageRef.current) ro.observe(stageRef.current);
    if (ro && studentTargetRef.current) ro.observe(studentTargetRef.current);
    return () => ro?.disconnect();
  }, [recomputeConnectors, studentImgMissing]);

  const handleStudentImageLoad = useCallback(() => {
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => recomputeConnectors());
    } else {
      recomputeConnectors();
    }
  }, [recomputeConnectors]);

  const studentVisual = (
    <div className="relative mx-auto flex h-[340px] max-h-[400px] w-full items-end justify-center sm:h-[380px]">
      {/* Pale blue-lavender radial glow behind the student */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[105%] w-[115%] max-w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(196, 208, 255, 0.55) 0%, rgba(224, 231, 255, 0.32) 44%, rgba(255, 255, 255, 0) 74%)',
        }}
      />

      {studentImgMissing ? (
        <div
          ref={studentTargetRef}
          aria-label="Student illustration placeholder"
          className="relative z-10 h-full max-h-[400px] aspect-[2/3] rounded-2xl border border-dashed border-[#CBD5E1]/75 bg-[#FBFCFF]/40"
        />
      ) : (
        <img
          key={studentImgSrc}
          ref={studentTargetRef}
          src={studentImgSrc}
          alt="Analytics Avenue student holding a laptop"
          onLoad={() => {
            setStudentImgMissing(false);
            handleStudentImageLoad();
          }}
          onError={() => setStudentImgMissing(true)}
          className="relative z-10 h-full max-h-[400px] w-auto max-w-full object-contain object-bottom [filter:drop-shadow(0_14px_22px_rgba(15,27,51,0.14))]"
        />
      )}
    </div>
  );

  return (
    <>
      <section
        ref={sectionRef}
        aria-label="Full LMS System Enrollment"
        className="mx-auto w-full max-w-[1000px] overflow-hidden rounded-[20px] border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-4 shadow-[0_12px_34px_-10px_rgba(15,27,51,0.08)] sm:px-6 sm:py-5"
      >
        {/* 1. Centered heading and subtitle */}
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-[28px] font-bold leading-tight tracking-tight text-[#0F1B33]">
            Get access to the full LMS system
          </h2>
          <p className="mt-1 text-[14px] leading-snug text-[#52607A]">
            Courses, study materials, industry projects and career portals in one program
          </p>

          {activePackageLabel && (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>Active Package: {activePackageLabel}</span>
            </div>
          )}
        </div>

        {/* 2, 3, 4. Hub Diagram (>=850px content width) OR Stacked Layout (<850px) */}
        {useDesktopLayout ? (
          <div
            ref={stageRef}
            className="relative mt-3.5 grid grid-cols-[260px_minmax(0,1fr)_260px] items-center gap-4"
          >
            {/* Curved SVG lines from each card dot toward the student */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-visible"
            >
              {connectorPaths.map((line) => (
                <path
                  key={line.id}
                  d={line.d}
                  fill="none"
                  stroke="#6B8EE8"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              ))}
            </svg>

            {/* Left Column Cards */}
            <div className="relative z-10 flex flex-col gap-[12px]">
              {LEFT_CARDS.map((card) => (
                <FeatureCard
                  key={card.id}
                  card={card}
                  side="left"
                  dotRef={registerDotRef(card.id)}
                />
              ))}
            </div>

            {/* Center Student Visual */}
            <div className="relative z-10 flex items-center justify-center">{studentVisual}</div>

            {/* Right Column Cards */}
            <div className="relative z-10 flex flex-col gap-[12px]">
              {RIGHT_CARDS.map((card) => (
                <FeatureCard
                  key={card.id}
                  card={card}
                  side="right"
                  dotRef={registerDotRef(card.id)}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div>{studentVisual}</div>
            <div className="grid grid-cols-1 gap-[12px] sm:grid-cols-2">
              {[...LEFT_CARDS, ...RIGHT_CARDS].map((card) => (
                <FeatureCard key={card.id} card={card} fullWidth />
              ))}
            </div>
          </div>
        )}

        {/* 5. Dark Bottom Bar */}
        <div className="mt-4 rounded-[18px] bg-[#0F1B33] px-[20px] py-[14px] text-[#FFFFFF]">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            {/* Left: Price + Package name */}
            <div className="shrink-0">
              <div className="text-[24px] font-bold leading-none tracking-tight tabular-nums text-[#FFFFFF]">
                {dynamicPriceText}
              </div>
              <p className="mt-1 text-xs font-medium text-[#CBD5E1]">Full LMS package</p>
            </div>

            {/* Middle: 4 numbered steps */}
            <ol className="grid flex-1 grid-cols-1 gap-x-4 gap-y-1.5 text-[12px] leading-snug text-[#E2E8F0] sm:grid-cols-2 lg:px-3">
              {ACTIVATION_STEPS.map((step, index) => (
                <li key={step} className="flex items-start gap-1.5">
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#FFFFFF]/12 text-[10px] font-bold text-[#FFFFFF]">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>

            {/* Right: Activate CTA + Go to My Courses if unlocked */}
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCouponModalOpen(true)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#2458E6] px-3.5 text-[12.5px] font-semibold text-[#FFFFFF] shadow-sm transition hover:bg-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#6B8EE8]"
              >
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Activate with coupon code</span>
              </button>

              {(activePackageLabel || activationSuccess) && (
                <Link
                  to="/my-courses"
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-[#FFFFFF]/25 bg-[#FFFFFF]/10 px-3 text-[12px] font-semibold text-[#FFFFFF] transition hover:bg-[#FFFFFF]/20"
                >
                  <span>Go to My Courses</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Coupon Activation Modal */}
      <Modal
        open={couponModalOpen}
        onClose={() => {
          if (!activationSubmitting) setCouponModalOpen(false);
        }}
        title="Activate Courses with Coupon Code"
        description="Enter the package coupon code provided by your admissions team after Razorpay verification."
        panelClassName="max-w-md p-6"
      >
        <form onSubmit={onActivateWithCoupon} className="space-y-4">
          {activePackageLabel && (
            <div className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-700">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Active Package: {activePackageLabel}</span>
              </span>
              <Link
                to="/my-courses"
                onClick={() => setCouponModalOpen(false)}
                className="inline-flex items-center gap-1 underline hover:text-emerald-900"
              >
                Go to My Courses
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}

          <div>
            <label htmlFor="coupon-activate-input" className="block text-xs font-bold text-[#0F1B33]">
              Verified Coupon Code
            </label>
            <input
              id="coupon-activate-input"
              type="text"
              value={activationCode}
              onChange={(e) => onActivationCodeChange(e.target.value.toUpperCase())}
              disabled={activationSubmitting}
              autoFocus
              placeholder="Enter your coupon code"
              className="mt-1.5 h-11 w-full rounded-xl border border-[#CBD5E1] bg-[#F1F5F9]/75 px-3.5 font-mono text-sm font-bold uppercase tracking-wider text-[#0F1B33] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[#64748B] transition focus:border-[#2458E6] focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#2458E6]/20 disabled:opacity-50"
            />
          </div>

          {isAuthenticated && eligibleCouponsData?.eligibleCoupons?.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-[#52607A]">Your assigned coupon:</p>
              <div className="flex flex-wrap gap-1.5">
                {eligibleCouponsData.eligibleCoupons.slice(0, 4).map((ec) => (
                  <button
                    key={ec._id || ec.code}
                    type="button"
                    onClick={() => onActivationCodeChange(ec.code)}
                    title={ec.programDetails?.programName || ec.description || ec.code}
                    className="inline-flex items-center gap-1 rounded-md border border-[#2458E6]/25 bg-[#2458E6]/[0.06] px-2 py-1 font-mono text-[11px] font-bold text-[#2458E6] transition hover:bg-[#2458E6]/15"
                  >
                    <KeyRound className="h-3 w-3" aria-hidden="true" />
                    <span>{ec.code}</span>
                    {ec.programDetails?.couponTierLabel && (
                      <span className="font-sans font-medium text-[#52607A]">
                        ({ec.programDetails.couponTierLabel})
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activationError && (
            <p
              role="alert"
              className="flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{activationError}</span>
            </p>
          )}

          {activationSuccess && (
            <div
              role="status"
              className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800"
            >
              <p className="flex items-start gap-1.5 font-semibold">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>{activationSuccess}</span>
              </p>
              {activatedPackageResult?.grantedCourses?.length > 0 && (
                <div className="space-y-1 rounded-md bg-white/80 p-2 text-[11px] text-[#0F1B33]">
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
                onClick={() => setCouponModalOpen(false)}
                className="inline-flex items-center gap-1 font-bold text-emerald-800 underline hover:text-emerald-950"
              >
                Open My Courses <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={activationSubmitting}
              onClick={() => setCouponModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              loading={activationSubmitting}
              disabled={activationSubmitting}
              className="bg-[#2458E6] font-semibold text-white hover:bg-[#1D4ED8]"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Activate My Courses</span>
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
