import { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, CheckCircle2, Sparkles, Tag } from 'lucide-react';
import Modal from '../common/Modal.jsx';
import Button from '../common/Button.jsx';
import { formatPrice } from '../../utils/course.js';

/**
 * Subtle one-shot confetti pieces using the Analytics Avenue palette.
 * Strictly decorative (`aria-hidden`) and skipped under reduced-motion preferences.
 */
const CONFETTI_PIECES = [
  { id: 1, x: -96, y: -18, r: -28, color: '#4361EE', w: 6, h: 9, delay: 0.02 },
  { id: 2, x: -64, y: -42, r: 36, color: '#7C3AED', w: 5, h: 6, delay: 0.05 },
  { id: 3, x: -28, y: -52, r: -20, color: '#06B6D4', w: 7, h: 4, delay: 0.03 },
  { id: 4, x: 18, y: -54, r: 28, color: '#10B981', w: 6, h: 8, delay: 0.06 },
  { id: 5, x: 58, y: -40, r: -34, color: '#4361EE', w: 6, h: 5, delay: 0.04 },
  { id: 6, x: 92, y: -20, r: 24, color: '#06B6D4', w: 5, h: 8, delay: 0.07 },
  { id: 7, x: -78, y: 10, r: 18, color: '#10B981', w: 5, h: 6, delay: 0.08 },
  { id: 8, x: 80, y: 12, r: -22, color: '#7C3AED', w: 5, h: 6, delay: 0.08 },
];

/**
 * Compact celebratory gift & coupon vector illustration matching Analytics Avenue colors.
 */
function CelebrationGiftIllustration() {
  return (
    <svg
      viewBox="0 0 96 76"
      className="h-16 w-20"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="48" cy="40" r="32" fill="url(#giftHaloCompact)" />
      <path d="M16 20L17.6 24.4L22 26L17.6 27.6L16 32L14.4 27.6L10 26L14.4 24.4L16 20Z" fill="#06B6D4" />
      <path d="M80 16L81.3 19.7L85 21L81.3 22.3L80 26L78.7 22.3L75 21L78.7 19.7L80 16Z" fill="#7C3AED" />
      <rect x="24" y="36" width="48" height="30" rx="6" fill="#101827" />
      <rect x="43" y="36" width="10" height="30" fill="#06B6D4" />
      <rect x="20" y="26" width="56" height="12" rx="4.5" fill="#4361EE" />
      <rect x="43" y="26" width="10" height="12" fill="#06B6D4" />
      <path d="M48 26C42 16 30 15 31.5 23C32.5 27.5 42 26 48 26Z" fill="#7C3AED" />
      <path d="M48 26C54 16 66 15 64.5 23C63.5 27.5 54 26 48 26Z" fill="#06B6D4" />
      <circle cx="48" cy="25.5" r="3.5" fill="#FFFFFF" />
      <g transform="translate(61, 41) rotate(-7)">
        <rect x="0" y="0" width="23" height="17" rx="4" fill="#FFFFFF" stroke="#4361EE" strokeWidth="1.75" />
        <circle cx="7" cy="6" r="1.5" fill="#4361EE" />
        <circle cx="16" cy="11" r="1.5" fill="#7C3AED" />
        <path d="M15 5.5L8 11.5" stroke="#101827" strokeWidth="1.6" strokeLinecap="round" />
      </g>
      <defs>
        <radialGradient
          id="giftHaloCompact"
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(48 40) rotate(90) scale(32)"
        >
          <stop stopColor="#4361EE" stopOpacity="0.16" />
          <stop offset="0.65" stopColor="#7C3AED" stopOpacity="0.06" />
          <stop offset="1" stopColor="#06B6D4" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

/**
 * Compact celebratory modal shown after applying a valid coupon code on Browse Courses.
 */
export default function CouponSuccessModal({
  open,
  coupon,
  packageName = '',
  onClose,
  onContinue,
}) {
  const prefersReducedMotion = useReducedMotion();
  const continueBtnRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => {
      continueBtnRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [open]);

  if (!coupon) {
    return (
      <Modal
        open={false}
        onClose={onClose}
        label="Coupon Applied Confirmation"
        panelClassName="max-w-[430px] p-0 overflow-hidden"
      >
        <div />
      </Modal>
    );
  }

  const originalAmount = Math.max(0, Number(coupon.originalAmount) || 0);
  const finalAmount = Math.max(0, Number(coupon.finalAmount) || 0);
  const savingsAmount = Math.max(
    0,
    coupon.discountAmount != null
      ? Number(coupon.discountAmount) || 0
      : originalAmount - finalAmount
  );
  const program = coupon.programDetails || null;
  const displayProgramTitle = program?.programName || packageName;

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Coupon applied confirmation"
      panelClassName="max-w-[430px] p-0 overflow-hidden border border-[#E2E8F0] bg-white shadow-pop"
    >
      {/* 1–4. Compact Celebration Header */}
      <div className="relative overflow-hidden bg-gradient-to-b from-[#4361EE]/[0.07] via-[#7C3AED]/[0.03] to-white px-5 pt-5 pb-3 text-center sm:px-6">
        {!prefersReducedMotion && (
          <div
            className="pointer-events-none absolute inset-x-0 top-12 flex justify-center"
            aria-hidden="true"
          >
            {CONFETTI_PIECES.map((piece) => (
              <motion.span
                key={piece.id}
                initial={{ opacity: 0, x: 0, y: 8, scale: 0.4, rotate: 0 }}
                animate={{
                  opacity: [0, 1, 1, 0],
                  x: piece.x,
                  y: [8, piece.y, piece.y + 28],
                  scale: [0.4, 1, 0.85],
                  rotate: piece.r,
                }}
                transition={{
                  duration: 1.05,
                  delay: piece.delay,
                  ease: [0.16, 1, 0.3, 1],
                }}
                style={{
                  position: 'absolute',
                  width: piece.w,
                  height: piece.h,
                  backgroundColor: piece.color,
                  borderRadius: 2,
                }}
              />
            ))}
          </div>
        )}

        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.84, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="relative mx-auto flex w-fit items-center justify-center"
        >
          <CelebrationGiftIllustration />
        </motion.div>

        <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-[#101827]">
          Congratulations! 🎉
        </h2>
        <p className="mt-0.5 text-[13px] font-medium text-[#475569]">
          You saved a huge amount!
        </p>

        {displayProgramTitle && (
          <div className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 py-1 text-[11px] font-semibold text-[#1E293B]">
            <Sparkles className="h-3 w-3 shrink-0 text-[#7C3AED]" aria-hidden="true" />
            <span className="truncate">{displayProgramTitle}</span>
          </div>
        )}
      </div>

      {/* 5–7. Coupon Confirmation, Compact Pricing Summary & Primary CTA */}
      <div className="space-y-3 px-5 pb-5 pt-1 sm:px-6">
        {/* Coupon Applied Confirmation */}
        <div className="flex items-center justify-between rounded-xl border border-[#4361EE]/20 bg-[#4361EE]/[0.05] px-3.5 py-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <Tag className="h-3.5 w-3.5 text-[#4361EE]" aria-hidden="true" />
            <span>Coupon Applied:</span>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-0.5 font-mono text-xs font-bold tracking-wider text-[#4361EE] ring-1 ring-[#4361EE]/25">
            <CheckCircle2 className="h-3 w-3 text-emerald-600" aria-hidden="true" />
            <span>{coupon.code}</span>
          </span>
        </div>

        {/* Optional concise program highlights strip for program-mapped coupons */}
        {(program?.programDomains?.length > 0 || program?.hasInternship || program?.hasPlacementSupport) && (
          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10.5px]">
            {program.programDomains?.map((domain) => (
              <span
                key={domain}
                className="rounded-md border border-[#E2E8F0] bg-[#F1F5F9] px-2 py-0.5 font-semibold text-[#1E293B]"
              >
                {domain}
              </span>
            ))}
            {program.hasInternship && (
              <span className="rounded-md bg-[#06B6D4]/12 px-2 py-0.5 font-semibold text-[#0891B2]">
                {program.internshipDurationDays
                  ? `${program.internshipDurationDays}-Day Internship`
                  : 'Internship Included'}
              </span>
            )}
            {program.hasPlacementSupport && (
              <span className="rounded-md bg-[#7C3AED]/10 px-2 py-0.5 font-semibold text-[#7C3AED]">
                Placement Opportunities
              </span>
            )}
          </div>
        )}

        {/* Compact 3-Row Pricing & Savings Summary */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/75 p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between text-[#64748B]">
            <span>Original Price</span>
            <span className="font-medium tabular-nums line-through">
              {formatPrice(originalAmount)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[#101827]">
            <span className="font-semibold">Discounted Price</span>
            <span className="text-sm font-extrabold tabular-nums text-[#101827]">
              {formatPrice(finalAmount)}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-emerald-800">
            <span className="font-bold">You Saved</span>
            <span className="text-sm font-extrabold tabular-nums text-emerald-700">
              {formatPrice(savingsAmount)}
            </span>
          </div>
        </div>

        <Button
          ref={continueBtnRef}
          type="button"
          variant="primary"
          size="md"
          onClick={onContinue}
          className="h-10 w-full justify-center rounded-xl bg-[#4361EE] text-xs font-bold text-white shadow-xs hover:bg-[#3651D4]"
        >
          <span>Great! Continue Enrollment</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </Modal>
  );
}
