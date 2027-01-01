import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  FolderCode,
  Gift,
  GraduationCap,
  Headset,
  KeyRound,
  MonitorPlay,
  Radio,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  TrendingUp,
  Trophy,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import Button from '../common/Button.jsx';
import { formatPrice } from '../../utils/course.js';
import { getCouponOffer, toErrorMessage, validateCoupon } from '../../api/client.js';

const LEFT_CARDS = [
  {
    id: 'interview-materials',
    title: 'Data Science, Data Engineering & Agentic AI Interview Materials',
    subtitle: 'Python, SQL, ML, GenAI, Agentic AI & more',
    color: '#2563EB',
    iconBg: 'linear-gradient(135deg, #3B82F6 0%, #1D4ED8 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #F0F6FF 100%)',
    border: '#D6E4FF',
    icon: Code2,
  },
  {
    id: 'live-sessions',
    title: 'Live Sessions from 5 to 10 Years Industry Standard Experts',
    subtitle: 'Learn from the best',
    color: '#22C55E',
    iconBg: 'linear-gradient(135deg, #34D399 0%, #16A34A 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #EFFBF4 100%)',
    border: '#CEF3DC',
    icon: Radio,
  },
  {
    id: 'direct-connect',
    title: 'Direct Connect with Data Engineers, Data Scientists & Business Consultants',
    subtitle: 'Get your doubts answered',
    color: '#7C3AED',
    iconBg: 'linear-gradient(135deg, #8B5CF6 0%, #6D28D9 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #F6F3FF 100%)',
    border: '#E3DAFF',
    icon: Users,
  },
  {
    id: 'hr-connect',
    title: 'Connect Directly with HRs for Placement Opportunities Across 11+ Sectors',
    subtitle: 'Explore industry-wide career opportunities',
    color: '#F59E0B',
    iconBg: 'linear-gradient(135deg, #FBBF24 0%, #D97706 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #FFF9EE 100%)',
    border: '#FDE7BE',
    icon: Briefcase,
  },
  {
    id: 'mentorship',
    title: 'One-to-One Mentorship with a Data Scientist',
    subtitle: '',
    color: '#0D9488',
    iconBg: 'linear-gradient(135deg, #2DD4BF 0%, #0F766E 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #EEFCFA 100%)',
    border: '#C9F0EA',
    icon: UserCheck,
  },
  {
    id: 'ai-job-portal',
    title: 'Access to AI Job Portal Connected with 15+ Search Engines',
    subtitle: '',
    color: '#2563EB',
    iconBg: 'linear-gradient(135deg, #3B82F6 0%, #1E40AF 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #EFF5FF 100%)',
    border: '#D6E4FF',
    icon: SearchCheck,
  },
];

const RIGHT_CARDS = [
  {
    id: 'mock-interview',
    title: 'AI Based Mock Interview',
    subtitle: 'Practice. Perform. Excel.',
    color: '#7C3AED',
    iconBg: 'linear-gradient(135deg, #8B5CF6 0%, #6D28D9 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #F6F3FF 100%)',
    border: '#E3DAFF',
    icon: MonitorPlay,
  },
  {
    id: 'projects-portal',
    title: "Access to Projects Portal Containing All the Experts' Projects",
    subtitle: 'Build real-world skills',
    color: '#22C55E',
    iconBg: 'linear-gradient(135deg, #34D399 0%, #16A34A 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #EFFBF4 100%)',
    border: '#CEF3DC',
    icon: FolderCode,
  },
  {
    id: 'raise-ticket',
    title: 'Raise Ticket, Get Resolved within 48 to 72 Hours',
    subtitle: 'Quick support always',
    color: '#F59E0B',
    iconBg: 'linear-gradient(135deg, #FBBF24 0%, #D97706 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #FFF9EE 100%)',
    border: '#FDE7BE',
    icon: Headset,
  },
  {
    id: 'three-certificates',
    title: 'Three Certificates',
    subtitle: 'Validate your skills',
    color: '#0D9488',
    iconBg: 'linear-gradient(135deg, #2DD4BF 0%, #0F766E 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #EEFCFA 100%)',
    border: '#C9F0EA',
    icon: Award,
  },
  {
    id: 'opportunities',
    title: 'Internship, Placement, and Freelancing Opportunities',
    subtitle: 'Kickstart your career',
    color: '#7C3AED',
    iconBg: 'linear-gradient(135deg, #8B5CF6 0%, #6D28D9 100%)',
    cardBg: 'linear-gradient(135deg, #FFFFFF 0%, #F6F3FF 100%)',
    border: '#E3DAFF',
    icon: TrendingUp,
  },
];

const BOTTOM_STRIP_ITEMS = [
  { label: 'Industry Experts', icon: Trophy, iconClass: 'text-[#F59E0B]' },
  { label: 'Hands-on Learning', icon: GraduationCap, iconClass: 'text-[#1E3A8A]' },
  { label: 'Career Growth', icon: TrendingUp, iconClass: 'text-[#2563EB]' },
  { label: 'Lifetime Access', icon: Star, iconClass: 'text-[#F59E0B]' },
];

const CONFETTI_PIECES = [
  { left: '6%', delay: '0s', duration: '5.6s', color: '#FBBF24', size: 8, rotate: '15deg' },
  { left: '14%', delay: '1.1s', duration: '6.2s', color: '#60A5FA', size: 7, rotate: '45deg' },
  { left: '23%', delay: '0.4s', duration: '5.1s', color: '#FDE68A', size: 9, rotate: '30deg' },
  { left: '34%', delay: '1.8s', duration: '6.5s', color: '#F59E0B', size: 6, rotate: '70deg' },
  { left: '46%', delay: '0.8s', duration: '5.8s', color: '#93C5FD', size: 8, rotate: '20deg' },
  { left: '58%', delay: '1.5s', duration: '6.0s', color: '#FBBF24', size: 7, rotate: '55deg' },
  { left: '69%', delay: '0.2s', duration: '5.4s', color: '#FDE68A', size: 9, rotate: '10deg' },
  { left: '79%', delay: '1.3s', duration: '6.4s', color: '#60A5FA', size: 7, rotate: '40deg' },
  { left: '89%', delay: '0.6s', duration: '5.7s', color: '#F59E0B', size: 8, rotate: '65deg' },
  { left: '94%', delay: '1.9s', duration: '6.1s', color: '#BFDBFE', size: 6, rotate: '25deg' },
];

function formatCountdown(remainingMs) {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${days}d : ${pad(hours)}h : ${pad(minutes)}m : ${pad(seconds)}s`;
}

function formatDurationPhrase(hours) {
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0) return '3 days';
  if (h % 24 === 0) {
    const days = h / 24;
    return `${days} ${days === 1 ? 'day' : 'days'}`;
  }
  return `${h} ${h === 1 ? 'hour' : 'hours'}`;
}

function formatIstEndTime(isoValue, preformattedIst) {
  if (preformattedIst) return preformattedIst;
  if (!isoValue) return '';
  const dt = new Date(isoValue);
  if (Number.isNaN(dt.getTime())) return '';
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(dt)} IST`;
}

function normalizeClientCouponCode(rawCode) {
  return String(rawCode || '').replace(/\s+/g, '').toUpperCase();
}

function DiagramCard({ card, side, dotRef, onClick }) {
  const Icon = card.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex w-full items-center gap-2.5 rounded-[16px] border px-2.5 py-2 text-left shadow-[0_8px_22px_-8px_rgba(36,88,230,0.16)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-8px_rgba(36,88,230,0.24)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
      style={{
        background: card.cardBg,
        borderColor: card.border,
      }}
    >
      {/* Connector anchor dot facing the center student */}
      {dotRef && (
        <span
          ref={dotRef}
          aria-hidden="true"
          className={`absolute top-1/2 z-10 h-2.5 w-2.5 -translate-y-1/2 rounded-full ring-2 ring-white ${
            side === 'left' ? '-right-[5px]' : '-left-[5px]'
          }`}
          style={{ backgroundColor: card.color }}
        />
      )}

      <span
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-white shadow-sm"
        style={{ background: card.iconBg }}
      >
        <Icon className="h-5 w-5" strokeWidth={2.2} />
      </span>

      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-bold leading-snug text-[#0F1B33]">
          {card.title}
        </span>
        {card.subtitle && (
          <span className="mt-0.5 block text-[10.5px] font-medium leading-tight text-[#475569]">
            {card.subtitle}
          </span>
        )}
      </span>

      <span
        aria-hidden="true"
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#CBD5E1] bg-white/90 text-[#64748B] transition group-hover:border-[#2563EB]/40 group-hover:text-[#1D4ED8]"
      >
        <ChevronRight className="h-3 w-3" />
      </span>
    </button>
  );
}

/**
 * Full LMS System Showcase Banner on Browse Courses.
 * Matches browse-design.png using HTML/CSS/SVG, dynamic curved connectors,
 * existing logo + /student.png assets, New Year 48h server-synced offer banner,
 * and Coupon Box handoff to Checkout.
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
  const navigate = useNavigate();
  const sectionRef = useRef(null);
  const stageRef = useRef(null);
  const studentTargetRef = useRef(null);
  const dotRefs = useRef({});

  const [useDesktopLayout, setUseDesktopLayout] = useState(false);
  const [connectorPaths, setConnectorPaths] = useState([]);
  const [studentImgMissing, setStudentImgMissing] = useState(false);

  // Server-backed NEWYEAR50 offer state (hidden before admin activation)
  const [offerData, setOfferData] = useState(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [copiedOffer, setCopiedOffer] = useState(false);

  // Coupon modal state (handles both NEWYEAR50/discount checkout preview & access coupons)
  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [validatedResult, setValidatedResult] = useState(null);
  const [validateError, setValidateError] = useState('');
  const [validateOfferEnded, setValidateOfferEnded] = useState(false);

  const logoSrc = `${import.meta.env.BASE_URL}logos/new analytics avenue logo.png`;
  const studentImgSrc = `${import.meta.env.BASE_URL}student.png`;

  useEffect(() => {
    setStudentImgMissing(false);
  }, [studentImgSrc]);

  const loadOffer = useCallback(async () => {
    try {
      const data = await getCouponOffer('NEWYEAR50');
      const receivedAt = Date.now();
      const parsedServerNow = data?.serverNow ? Date.parse(data.serverNow) : receivedAt;
      setServerOffsetMs(Number.isFinite(parsedServerNow) ? parsedServerNow - receivedAt : 0);
      setOfferData(data);
    } catch {
      // Non-fatal if offer endpoint unavailable
    }
  }, []);

  useEffect(() => {
    loadOffer();
    const pollId = setInterval(loadOffer, 30000);
    return () => clearInterval(pollId);
  }, [loadOffer]);

  useEffect(() => {
    if (!offerData?.expiresAt || offerData?.offerEnded) return undefined;
    if (!offerData?.showBanner && !couponModalOpen) return undefined;
    const tickId = setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => clearInterval(tickId);
  }, [offerData?.expiresAt, offerData?.showBanner, offerData?.offerEnded, couponModalOpen]);

  useEffect(() => {
    if (!couponModalOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !validatingCoupon && !activationSubmitting) {
        setCouponModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [couponModalOpen, validatingCoupon, activationSubmitting]);

  const effectiveServerNowMs = nowTickMs + serverOffsetMs;
  const remainingMs = offerData?.expiresAt
    ? Math.max(0, Date.parse(offerData.expiresAt) - effectiveServerNowMs)
    : 0;
  const countdownEnded = Boolean(offerData?.expiresAt && remainingMs <= 0);
  const isOfferEnded = Boolean(offerData?.offerEnded || countdownEnded);
  const isAllSpotsReserved = Boolean(!isOfferEnded && offerData?.allSpotsReserved);

  const isFullUnlocked = Boolean(student?.fullAccess || activatedPkgIdentifier === 'full-lms');
  const activeCouponInfo = activationData?.activeCoupon || null;
  const activePackageLabel =
    isFullUnlocked
      ? fullLmsPackage?.name || activationData?.packageName || 'Full LMS Access'
      : activeCouponInfo?.label ||
        (activationData?.isActivated && activationData?.packageName ? activationData.packageName : '');

  const dbFullPrice = useMemo(() => {
    if (fullLmsPackage?.price != null) return Number(fullLmsPackage.price);
    if (offerData?.originalPrice != null) return Number(offerData.originalPrice);
    return 0;
  }, [fullLmsPackage?.price, offerData?.originalPrice]);

  const offerValidityText = formatDurationPhrase(offerData?.durationHours ?? 72);
  const offerDiscountText =
    offerData?.discountType === 'flat'
      ? formatPrice(Number(offerData?.discountAmount ?? offerData?.discountValue ?? 0))
      : `${offerData?.discountPercent ?? offerData?.discountValue ?? 50}%`;
  const offerMaxUses = offerData?.maxUses != null ? Number(offerData.maxUses) : null;
  const bannerOriginalPrice = offerData?.originalPrice != null ? Number(offerData.originalPrice) : dbFullPrice;
  const bannerFinalPrice =
    !isOfferEnded && offerData?.finalPrice != null ? Number(offerData.finalPrice) : bannerOriginalPrice;
  const bannerSavings = Math.max(0, bannerOriginalPrice - bannerFinalPrice);

  const registerDotRef = useCallback(
    (cardId) => (el) => {
      if (el) dotRefs.current[cardId] = el;
      else delete dotRefs.current[cardId];
    },
    []
  );

  // Use 3-column hub diagram at >=860px content width; stack below and hide connectors
  useEffect(() => {
    const evaluateLayout = () => {
      const cw = sectionRef.current
        ? sectionRef.current.clientWidth
        : typeof window !== 'undefined'
        ? window.innerWidth
        : 1100;
      setUseDesktopLayout(cw >= 860);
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

    const studentLeftX = imgRect.left - stageRect.left + Math.min(20, imgRect.width * 0.1);
    const studentRightX = imgRect.right - stageRect.left - Math.min(20, imgRect.width * 0.1);
    const imgTop = imgRect.top - stageRect.top;

    const leftTargetRatios = [0.22, 0.34, 0.46, 0.57, 0.68, 0.8];
    const rightTargetRatios = [0.24, 0.38, 0.52, 0.66, 0.79];

    const nextPaths = [];
    const buildCurve = (card, idx, side) => {
      const dotEl = dotRefs.current[card.id];
      if (!dotEl) return;
      const dotRect = dotEl.getBoundingClientRect();
      const x1 = dotRect.left + dotRect.width / 2 - stageRect.left;
      const y1 = dotRect.top + dotRect.height / 2 - stageRect.top;
      const x2 = side === 'left' ? studentLeftX : studentRightX;
      const ratios = side === 'left' ? leftTargetRatios : rightTargetRatios;
      const y2 = imgTop + imgRect.height * (ratios[idx] ?? 0.5);
      const dx = (x2 - x1) * 0.52;
      nextPaths.push({
        id: card.id,
        color: card.color,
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

  const handleCopyOfferCode = async () => {
    const code = offerData?.code || 'NEWYEAR50';
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedOffer(true);
      setTimeout(() => setCopiedOffer(false), 1800);
    } catch {
      setCopiedOffer(false);
    }
  };

  const openCouponModal = (prefillCode = '') => {
    setValidateError('');
    setValidateOfferEnded(false);
    setValidatedResult(null);
    setCouponInput(prefillCode ? String(prefillCode).toUpperCase() : '');
    onActivationCodeChange?.(prefillCode ? String(prefillCode).toUpperCase() : '');
    setCouponModalOpen(true);
    loadOffer();
  };

  const runCouponValidation = async (rawCode) => {
    const clean = normalizeClientCouponCode(rawCode);
    if (!clean) {
      setValidatedResult(null);
      setValidateOfferEnded(false);
      setValidateError('Please enter a coupon code.');
      return null;
    }

    onActivationCodeChange?.(clean);
    setValidatingCoupon(true);
    setValidateError('');
    setValidateOfferEnded(false);

    try {
      const res = await validateCoupon({
        code: clean,
        targetType: 'full_lms',
        packageIdentifier: 'full-lms',
      });
      setValidatedResult(res);
      setValidateOfferEnded(false);
      return res;
    } catch (err) {
      setValidatedResult(null);
      const serverData = err?.response?.data || {};
      const serverMsg = toErrorMessage(err, 'Invalid or expired coupon code.');
      const temporarilyReserved = Boolean(
        serverData.temporarilyReserved || serverData.code === 'COUPON_TEMPORARILY_RESERVED'
      );
      const ended = Boolean(
        !temporarilyReserved &&
          (serverData.offerEnded || ['OFFER_ENDED', 'COUPON_EXPIRED', 'COUPON_EXHAUSTED'].includes(serverData.code))
      );
      setValidateOfferEnded(ended);
      setValidateError(
        serverMsg ||
          (temporarilyReserved
            ? 'All spots are currently reserved. Please try again shortly.'
            : ended
            ? 'Offer ended'
            : 'Invalid or expired coupon code.')
      );
      return null;
    } finally {
      setValidatingCoupon(false);
    }
  };

  const navigateToFullLmsCheckout = (couponCode = '') => {
    const couponQuery = couponCode ? `?coupon=${encodeURIComponent(couponCode)}` : '';
    const targetPath = `/enrol/full-lms${couponQuery}`;
    setCouponModalOpen(false);
    if (!isAuthenticated) {
      navigate(`/login?next=${encodeURIComponent(targetPath)}`);
      return;
    }
    navigate(targetPath);
  };

  const handleContinueToCheckout = () => {
    const couponCode =
      validatedResult && !validatedResult.isAccessCoupon && !validateOfferEnded
        ? validatedResult.code
        : '';
    navigateToFullLmsCheckout(couponCode);
  };

  const handleApplyAndCheckout = async (e) => {
    if (validatedResult?.isAccessCoupon) {
      onActivationCodeChange?.(validatedResult.code || couponInput);
      onActivateWithCoupon?.(e, validatedResult.code || couponInput);
      return;
    }

    const cleanInput = normalizeClientCouponCode(couponInput);
    if (
      validatedResult &&
      !validatedResult.isAccessCoupon &&
      !validateOfferEnded &&
      (!cleanInput || cleanInput === validatedResult.code)
    ) {
      navigateToFullLmsCheckout(validatedResult.code);
      return;
    }

    const targetCode = cleanInput || offerData?.code || 'NEWYEAR50';
    if (!cleanInput) {
      setCouponInput(targetCode);
    }
    const res = await runCouponValidation(targetCode);
    if (res && !res.isAccessCoupon) {
      navigateToFullLmsCheckout(res.code);
    }
  };

  const hasAppliedDiscount = Boolean(
    validatedResult && !validatedResult.isAccessCoupon && !validateOfferEnded
  );
  const canPreviewLiveNewYear = Boolean(
    !hasAppliedDiscount &&
      !validateOfferEnded &&
      !isOfferEnded &&
      offerData?.active &&
      offerData?.offerPhase === 'active' &&
      Number(offerData?.discountAmount || 0) > 0 &&
      (!couponInput.trim() ||
        normalizeClientCouponCode(couponInput) === (offerData?.code || 'NEWYEAR50'))
  );

  const displayedOriginal =
    validatedResult && !validatedResult.isAccessCoupon && validatedResult.originalAmount != null
      ? Number(validatedResult.originalAmount)
      : canPreviewLiveNewYear && offerData?.originalPrice != null
      ? Number(offerData.originalPrice)
      : dbFullPrice;
  const displayedDiscount = hasAppliedDiscount
    ? Number(validatedResult.discountAmount || 0)
    : canPreviewLiveNewYear
    ? Number(offerData.discountAmount || 0)
    : 0;
  const displayedFinal = hasAppliedDiscount
    ? Number(validatedResult.finalAmount ?? Math.max(0, displayedOriginal - displayedDiscount))
    : canPreviewLiveNewYear && offerData?.finalPrice != null
    ? Number(offerData.finalPrice)
    : displayedOriginal;
  const formattedIstExpiry = formatIstEndTime(offerData?.expiresAt, offerData?.expiresAtIst);

  const studentCenterVisual = (
    <div className="relative mx-auto flex h-[370px] w-full max-w-[300px] flex-col items-center justify-end sm:h-[405px]">
      {/* Concentric halo glow rings behind the student */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[44%] h-[290px] w-[290px] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          background:
            'radial-gradient(circle, rgba(191,219,254,0.65) 0%, rgba(219,234,254,0.38) 46%, rgba(255,255,255,0) 74%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[44%] h-[240px] w-[240px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#93C5FD]/45"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[44%] h-[190px] w-[190px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#60A5FA]/35"
      />

      {/* Glowing circular 3D platform beneath feet */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1 left-1/2 z-[1] h-11 w-[220px] -translate-x-1/2 rounded-[50%] border border-[#BAE6FD]/90 shadow-[0_8px_28px_rgba(37,99,235,0.28)]"
        style={{
          background:
            'radial-gradient(ellipse at 50% 40%, #FFFFFF 0%, #DBEAFE 52%, #93C5FD 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-2.5 left-1/2 z-[2] h-7 w-[176px] -translate-x-1/2 rounded-[50%] border border-white/80"
        style={{
          background:
            'radial-gradient(ellipse at 50% 45%, #EFF6FF 0%, #BFDBFE 70%, #60A5FA 100%)',
        }}
      />

      {/* Student asset */}
      {studentImgMissing ? (
        <div
          ref={studentTargetRef}
          aria-label="Student illustration placeholder"
          className="relative z-10 mb-4 aspect-[2/3] h-[340px] rounded-2xl border border-dashed border-[#93C5FD] bg-white/60"
        />
      ) : (
        <img
          key={studentImgSrc}
          ref={studentTargetRef}
          src={studentImgSrc}
          alt="Analytics Avenue mentor holding laptop"
          onLoad={() => {
            setStudentImgMissing(false);
            handleStudentImageLoad();
          }}
          onError={() => setStudentImgMissing(true)}
          className="relative z-10 mb-3 h-[340px] w-auto max-w-full object-contain object-bottom [filter:drop-shadow(0_14px_24px_rgba(15,27,51,0.16))] sm:h-[372px]"
        />
      )}

      {/* Centered "Your Complete Data & AI Career Platform" badge */}
      <div
        className="relative z-20 -mt-32 mb-16 rounded-[14px] border border-white/70 px-4 py-2 text-center shadow-[0_14px_30px_-8px_rgba(29,78,216,0.55)] backdrop-blur-sm"
        style={{
          background: 'linear-gradient(135deg, rgba(37,99,235,0.92) 0%, rgba(14,165,233,0.9) 100%)',
        }}
      >
        <p className="text-[11px] font-medium leading-tight text-blue-50">Your Complete</p>
        <p className="text-[13.5px] font-extrabold leading-tight tracking-tight text-white sm:text-[15px]">
          Data &amp; AI Career Platform
        </p>
      </div>
    </div>
  );

  return (
    <>
      <section
        ref={sectionRef}
        aria-label="Analytics Avenue Full LMS Overview"
        className="relative mx-auto w-full overflow-hidden rounded-[22px] border border-[#D8E5FB] px-4 py-5 shadow-[0_16px_42px_-16px_rgba(29,78,216,0.18)] sm:px-6 sm:py-6"
        style={{
          background:
            'radial-gradient(circle at 50% 0%, #FFFFFF 0%, #F4F8FF 52%, #EBF2FE 100%)',
        }}
      >
        {/* Subtle decorative dot accents matching reference header */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-4 top-4 hidden h-20 w-24 opacity-30 sm:block"
          style={{
            backgroundImage: 'radial-gradient(#93C5FD 1.4px, transparent 1.4px)',
            backgroundSize: '10px 10px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-4 top-4 hidden h-20 w-24 opacity-30 sm:block"
          style={{
            backgroundImage: 'radial-gradient(#93C5FD 1.4px, transparent 1.4px)',
            backgroundSize: '10px 10px',
          }}
        />

        {/* 1. Header: Existing Logo + Tagline, Headline & Subtitle */}
        <div className="relative z-10 mx-auto max-w-3xl text-center">
          <img
            src={logoSrc}
            alt="Analytics Avenue — Building Smarter Teams with AI and L&D"
            className="mx-auto h-14 w-auto object-contain sm:h-16"
          />

          <h2 className="mt-2.5 text-[22px] font-extrabold leading-tight tracking-tight text-[#0F1B33] sm:text-[28px] lg:text-[31px]">
            Giving our <span className="text-[#1D4ED8]">10+ years AI Knowledge</span> as{' '}
            <span className="text-[#1D4ED8]">one LMS</span>
          </h2>

          <p className="mt-1.5 text-[12px] font-medium text-[#334155] sm:text-[13.5px]">
            Your Complete Data &amp; AI Career Platform &bull; Learn | Practice | Grow &ndash; All in One Place
          </p>

          {activePackageLabel && (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>Active Package: {activePackageLabel}</span>
            </div>
          )}
        </div>

        {/* 2. Main Hub: 6 Left Cards + Center Person + 5 Right Cards (Stacked cleanly on mobile) */}
        {useDesktopLayout ? (
          <div
            ref={stageRef}
            className="relative mt-4 grid grid-cols-[minmax(250px,1fr)_270px_minmax(250px,1fr)] items-center gap-3 lg:grid-cols-[minmax(285px,1fr)_290px_minmax(285px,1fr)] lg:gap-4"
          >
            {/* Dynamic colored curved connector SVG lines */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-visible"
            >
              {connectorPaths.map((line) => (
                <path
                  key={line.id}
                  d={line.d}
                  fill="none"
                  stroke={line.color}
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeOpacity="0.88"
                />
              ))}
            </svg>

            {/* Left Column: 6 cards */}
            <div className="relative z-10 flex flex-col gap-2.5">
              {LEFT_CARDS.map((card) => (
                <DiagramCard
                  key={card.id}
                  card={card}
                  side="left"
                  dotRef={registerDotRef(card.id)}
                  onClick={() => openCouponModal()}
                />
              ))}
            </div>

            {/* Center Platform + Student + Badge */}
            <div className="relative z-10 flex items-center justify-center">{studentCenterVisual}</div>

            {/* Right Column: 5 cards */}
            <div className="relative z-10 flex flex-col gap-3">
              {RIGHT_CARDS.map((card) => (
                <DiagramCard
                  key={card.id}
                  card={card}
                  side="right"
                  dotRef={registerDotRef(card.id)}
                  onClick={() => openCouponModal()}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="relative z-10 mt-4 space-y-4">
            <div>{studentCenterVisual}</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {[...LEFT_CARDS, ...RIGHT_CARDS].map((card) => (
                <DiagramCard key={card.id} card={card} onClick={() => openCouponModal()} />
              ))}
            </div>
          </div>
        )}

        {/* 3. New Year Offer Banner above the bottom bar (hidden before admin first activates NEWYEAR50) */}
        {offerData?.showBanner && (
          <div
            role="region"
            aria-label="New Year Offer"
            className={`relative z-10 mt-4 rounded-[16px] border px-4 py-3 shadow-sm ${
              isOfferEnded
                ? 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                : 'border-[#F59E0B]/45 bg-gradient-to-r from-[#FFFBEB] via-[#FEF3C7]/75 to-[#EFF6FF] text-[#0F1B33]'
            }`}
          >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] sm:text-[13px] min-w-0">
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                    isOfferEnded
                      ? 'bg-[#E2E8F0] text-[#475569]'
                      : 'bg-[#1D4ED8] text-white'
                  }`}
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  {isOfferEnded ? 'Offer ended' : 'Limited Offer'}
                </span>
                <p className="font-semibold leading-snug text-[#0F1B33]">
                  Happy New Year 2027! Use coupon code{' '}
                  <span className="rounded bg-white/95 px-1.5 py-0.5 font-mono font-extrabold text-[#1D4ED8] ring-1 ring-[#BFDBFE]">
                    {offerData.code || 'NEWYEAR50'}
                  </span>{' '}
                  to get {offerDiscountText} off the full LMS. Valid for {offerValidityText}
                  {offerMaxUses ? `, first ${offerMaxUses} subscribers only` : ''}.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isOfferEnded ? (
                  <>
                    {bannerOriginalPrice > 0 && (
                      <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#F59E0B]/60 bg-white px-3.5 py-1.5 shadow-2xs">
                        <span className="text-[12px] font-semibold text-[#475569]">
                          Full LMS Price:
                        </span>
                        <span className="text-[16px] font-black tracking-tight text-[#0F1B33] tabular-nums sm:text-[17px]">
                          {formatPrice(bannerOriginalPrice)}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleCopyOfferCode}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-2.5 text-[11.5px] font-bold text-[#1D4ED8] shadow-2xs transition hover:bg-[#EFF6FF]"
                    >
                      {copiedOffer ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy {offerData.code || 'NEWYEAR50'}</span>
                        </>
                      )}
                    </button>

                    <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#F59E0B]/35 bg-white px-2.5 font-mono text-[11.5px] font-bold tabular-nums text-[#B45309]">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{formatCountdown(remainingMs)}</span>
                    </span>

                    {isAllSpotsReserved && (
                      <span
                        role="status"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                        <span>All spots are currently reserved. Please try again shortly.</span>
                      </span>
                    )}
                  </>
                ) : (
                  <span className="inline-flex h-8 items-center rounded-lg border border-red-200 bg-red-50 px-3 text-[12px] font-bold text-red-700">
                    Offer ended{dbFullPrice > 0 ? ` · Full LMS ${formatPrice(dbFullPrice)}` : ''}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 4. Bottom Strip Bar + "Apply Coupon Code" CTA */}
        <div className="relative z-10 mt-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid flex-1 grid-cols-2 gap-2 rounded-[16px] border border-[#D8E5FB] bg-white/95 px-4 py-2.5 shadow-[0_8px_22px_-12px_rgba(15,27,51,0.12)] sm:flex sm:flex-wrap sm:items-center sm:justify-between">
            {BOTTOM_STRIP_ITEMS.map(({ label, icon: Icon, iconClass }, idx) => (
              <div
                key={label}
                className={`flex items-center gap-2 text-[12.5px] font-bold text-[#0F1B33] ${
                  idx > 0 ? 'sm:border-l sm:border-[#E2E8F0] sm:pl-4' : ''
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
                <span>{label}</span>
              </div>
            ))}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openCouponModal()}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-[13.5px] font-bold text-white shadow-[0_10px_24px_-6px_rgba(29,78,216,0.55)] transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/50"
              style={{
                background: 'linear-gradient(135deg, #2B6BFF 0%, #1644B8 100%)',
              }}
            >
              <Tag className="h-4 w-4" aria-hidden="true" />
              <span>Apply Coupon Code</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            {(activePackageLabel || activationSuccess) && (
              <Link
                to="/my-courses"
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#CBD5E1] bg-white px-4 text-[12.5px] font-bold text-[#0F1B33] shadow-2xs transition hover:border-[#2563EB] hover:text-[#1D4ED8]"
              >
                <span>Go to My Courses</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Grand Festive New Year Coupon Pop-up */}
      {couponModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
            role="presentation"
          >
            <style>{`
              @keyframes aaConfettiFall {
                0% { transform: translateY(-16px) rotate(0deg); opacity: 0; }
                15% { opacity: 0.78; }
                85% { opacity: 0.65; }
                100% { transform: translateY(340px) rotate(240deg); opacity: 0; }
              }
              .aa-confetti-dot {
                animation-name: aaConfettiFall;
                animation-timing-function: linear;
                animation-iteration-count: infinite;
              }
              @media (prefers-reduced-motion: reduce) {
                .aa-confetti-dot { animation: none; opacity: 0.25; }
              }
            `}</style>

            {/* Backdrop */}
            <div
              className="fixed inset-0 bg-[#040B1F]/70 backdrop-blur-sm transition-opacity"
              aria-hidden="true"
              onClick={() => {
                if (!validatingCoupon && !activationSubmitting) setCouponModalOpen(false);
              }}
            />

            {/* Festive Blue & Gold Modal Container */}
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="ny-offer-heading"
              aria-describedby="ny-offer-subtext"
              className="relative z-10 flex max-h-[calc(100vh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-[26px] border-2 border-[#FBBF24]/55 bg-white shadow-[0_28px_80px_-14px_rgba(11,26,72,0.75)]"
            >
              {/* Festive Hero Top Section */}
              <div
                className="relative shrink-0 overflow-hidden px-5 pb-5 pt-5 text-white sm:px-7 sm:pb-6 sm:pt-6"
                style={{
                  background:
                    'radial-gradient(circle at 85% 15%, rgba(251,191,36,0.22) 0%, transparent 48%), linear-gradient(135deg, #091538 0%, #142F73 52%, #1E40AF 100%)',
                }}
              >
                {/* Light Confetti Layer */}
                <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                  {CONFETTI_PIECES.map((piece, idx) => (
                    <span
                      key={idx}
                      className="aa-confetti-dot absolute -top-3 rounded-sm"
                      style={{
                        left: piece.left,
                        width: `${piece.size}px`,
                        height: `${Math.max(4, Math.round(piece.size * 0.55))}px`,
                        backgroundColor: piece.color,
                        animationDelay: piece.delay,
                        animationDuration: piece.duration,
                        transform: `rotate(${piece.rotate})`,
                      }}
                    />
                  ))}
                </div>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={() => {
                    if (!validatingCoupon && !activationSubmitting) setCouponModalOpen(false);
                  }}
                  aria-label="Close coupon popup"
                  className="absolute right-3.5 top-3.5 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white transition hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-[#FDE68A]"
                >
                  <X className="h-4.5 w-4.5" aria-hidden="true" />
                </button>

                <div className="relative z-10 pr-9">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#FBBF24]/50 bg-[#FBBF24]/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-[#FDE68A]">
                    <Gift className="h-3.5 w-3.5 text-[#FBBF24]" aria-hidden="true" />
                    <span>New Year Celebration Offer</span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2
                      id="ny-offer-heading"
                      className="bg-gradient-to-r from-[#FFF7CC] via-[#FCD34D] to-[#F59E0B] bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl"
                    >
                      {offerData ? `${offerDiscountText} OFF` : '50% OFF'}
                    </h2>
                    <span className="text-base font-extrabold text-white/95 sm:text-xl">
                      Full LMS System
                    </span>
                  </div>

                  <p id="ny-offer-subtext" className="mt-1.5 text-xs font-medium text-blue-100 sm:text-sm">
                    Happy New Year 2027! Use coupon code {offerData?.code || 'NEWYEAR50'} to get {offerDiscountText}{' '}
                    off the full LMS. Valid for {offerValidityText}
                    {offerMaxUses ? `, first ${offerMaxUses} subscribers only` : ''}.
                  </p>

                  {/* Offer Rules Badges */}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-[#FEF3C7]">
                      <Clock className="h-3.5 w-3.5 text-[#FBBF24]" aria-hidden="true" />
                      <span>Valid for {offerValidityText} only</span>
                    </span>
                    {offerMaxUses && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-[#FEF3C7]">
                        <Users className="h-3.5 w-3.5 text-[#FBBF24]" aria-hidden="true" />
                        <span>Only for the first {offerMaxUses} subscribers</span>
                      </span>
                    )}
                  </div>

                  {/* Highlighted NEWYEAR50 Code Box + Copy */}
                  <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-[#FBBF24]/60 bg-[#071130]/75 p-3.5 shadow-inner sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-[#FDE68A]/85">
                        Official Promo Code
                      </p>
                      <div className="mt-1 inline-flex items-center gap-2 rounded-xl border-2 border-dashed border-[#FBBF24] bg-[#0B1C4C] px-4 py-1.5">
                        <Sparkles className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
                        <span className="font-mono text-xl font-black tracking-[0.18em] text-[#FDE68A] select-all sm:text-2xl">
                          {offerData?.code || 'NEWYEAR50'}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleCopyOfferCode}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FBBF24] to-[#F59E0B] px-4 text-xs font-extrabold text-[#0B1536] shadow-md transition hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-[#FDE68A]"
                    >
                      {copiedOffer ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          <span>Copy Code</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Server-Synced IST End Date, Live Countdown & Highlighted Price Box */}
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="rounded-xl border border-white/15 bg-white/[0.08] px-3 py-2">
                      <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-blue-200">
                        <CalendarClock className="h-3 w-3 text-[#FBBF24]" aria-hidden="true" />
                        <span>Ends (IST)</span>
                      </p>
                      <p className="mt-0.5 text-xs font-extrabold text-white">
                        {offerData?.offerPhase === 'unactivated'
                          ? 'Starts on admin activation'
                          : formattedIstExpiry || (offerData ? 'See countdown' : 'Loading…')}
                      </p>
                    </div>

                    <div className="rounded-xl border border-white/15 bg-white/[0.08] px-3 py-2">
                      <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-blue-200">
                        <Clock className="h-3 w-3 text-[#FBBF24]" aria-hidden="true" />
                        <span>Time Remaining</span>
                      </p>
                      <p className="mt-0.5 font-mono text-xs font-extrabold tabular-nums text-[#FDE68A]">
                        {isOfferEnded
                          ? 'Offer ended'
                          : offerData?.offerPhase === 'unactivated'
                          ? 'Not started yet'
                          : offerData?.expiresAt
                          ? formatCountdown(remainingMs)
                          : 'Loading…'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[#FBBF24]/55 bg-[#071130]/75 px-3 py-2">
                      <p className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[#FDE68A]">
                        <span>New Year Offer</span>
                        {!isOfferEnded && bannerSavings > 0 && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-300">
                            Save {formatPrice(bannerSavings)}
                          </span>
                        )}
                      </p>
                      {bannerOriginalPrice > 0 ? (
                        <div className="mt-0.5 space-y-0.5">
                          <p className="text-[11px] font-medium text-blue-200 line-through tabular-nums">
                            Full LMS Price: {formatPrice(bannerOriginalPrice)}
                          </p>
                          <p className="text-xs font-black text-white tabular-nums">
                            New Year Price: <span className="text-[#FDE68A]">{formatPrice(bannerFinalPrice)}</span>
                          </p>
                        </div>
                      ) : (
                        <p className="mt-0.5 text-xs font-extrabold text-white">Loading…</p>
                      )}
                    </div>
                  </div>

                  {isAllSpotsReserved && (
                    <div
                      role="status"
                      className="mt-2.5 flex items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-500/20 px-3 py-2 text-xs font-bold text-[#FEF3C7]"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 text-[#FBBF24]" aria-hidden="true" />
                      <span>All spots are currently reserved. Please try again shortly.</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-7 sm:py-5">
                {activePackageLabel && (
                  <div className="inline-flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-700">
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

                {/* Code Entry + Apply */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runCouponValidation(couponInput);
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label htmlFor="full-lms-coupon-input" className="block text-xs font-bold text-[#0F1B33]">
                      Enter or Paste Coupon Code
                    </label>
                    <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                      <input
                        id="full-lms-coupon-input"
                        type="text"
                        value={couponInput}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setCouponInput(nextVal);
                          onActivationCodeChange?.(normalizeClientCouponCode(nextVal));
                          setValidateError('');
                          setValidateOfferEnded(false);
                          setValidatedResult(null);
                        }}
                        disabled={validatingCoupon || activationSubmitting}
                        autoFocus
                        placeholder="Type NEWYEAR50 or paste your coupon code"
                        className="h-11 min-w-0 flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3.5 font-mono text-sm font-bold uppercase tracking-wider text-[#0F1B33] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        loading={validatingCoupon}
                        disabled={validatingCoupon || activationSubmitting}
                        className="h-11 shrink-0 rounded-xl bg-[#1D4ED8] px-6 font-bold text-white hover:bg-[#1E40AF]"
                      >
                        Apply
                      </Button>
                    </div>
                  </div>

                  {isAuthenticated && eligibleCouponsData?.eligibleCoupons?.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-[#52607A]">Your assigned access coupons:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {eligibleCouponsData.eligibleCoupons.slice(0, 4).map((ec) => (
                          <button
                            key={ec._id || ec.code}
                            type="button"
                            onClick={() => {
                              setCouponInput(ec.code);
                              runCouponValidation(ec.code);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[#2563EB]/25 bg-[#2563EB]/[0.06] px-2 py-1 font-mono text-[11px] font-bold text-[#1D4ED8] hover:bg-[#2563EB]/15"
                          >
                            <KeyRound className="h-3 w-3" aria-hidden="true" />
                            <span>{ec.code}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {validateError && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{validateError}</span>
                    </p>
                  )}

                  {activationError && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{activationError}</span>
                    </p>
                  )}

                  {activationSuccess && (
                    <div
                      role="status"
                      className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800"
                    >
                      <p className="flex items-start gap-1.5 font-semibold">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        <span>{activationSuccess}</span>
                      </p>
                      {activatedPackageResult?.grantedCourses?.length > 0 && (
                        <ul className="space-y-0.5 rounded-md bg-white/80 p-2 text-[11px] text-[#334155]">
                          {activatedPackageResult.grantedCourses.map((c) => (
                            <li key={c._id}>&bull; {c.title}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </form>

                {/* Price Breakdown */}
                {!validatedResult?.isAccessCoupon && (
                  <div className="space-y-2.5 rounded-2xl border border-[#DBEAFE] bg-gradient-to-br from-[#F8FAFF] to-[#EFF6FF] p-4">
                    {hasAppliedDiscount && (
                      <p role="status" className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        <span>Coupon {validatedResult.code} applied successfully!</span>
                      </p>
                    )}

                    <div className="flex items-center justify-between text-xs text-[#475569]">
                      <span className="font-medium">Original Price</span>
                      <span
                        className={`font-semibold tabular-nums ${
                          displayedDiscount > 0 ? 'line-through text-[#64748B]' : 'text-[#0F1B33]'
                        }`}
                      >
                        {displayedOriginal > 0 ? formatPrice(displayedOriginal) : '—'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-emerald-700">
                        Discount
                        {hasAppliedDiscount
                          ? ` (${validatedResult.code})`
                          : canPreviewLiveNewYear
                          ? ` (${offerData?.code || 'NEWYEAR50'} · ${offerDiscountText} OFF)`
                          : ''}
                      </span>
                      <span className="font-bold tabular-nums text-emerald-700">
                        {displayedDiscount > 0 ? `−${formatPrice(displayedDiscount)}` : formatPrice(0)}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between border-t border-[#CBD5E1] pt-2.5">
                      <span className="text-xs font-bold uppercase tracking-wide text-[#0F1B33]">
                        Final Price
                      </span>
                      <span className="text-2xl font-black tabular-nums text-[#0F1B33]">
                        {displayedOriginal > 0 ? formatPrice(displayedFinal) : '—'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Large CTA + Secondary Action */}
                <div className="space-y-2 pt-1">
                  {validatedResult?.isAccessCoupon ? (
                    <Button
                      type="button"
                      size="lg"
                      variant="primary"
                      loading={activationSubmitting}
                      disabled={activationSubmitting}
                      onClick={(e) => {
                        onActivationCodeChange?.(validatedResult.code || couponInput);
                        onActivateWithCoupon?.(e, validatedResult.code || couponInput);
                      }}
                      className="w-full rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] py-3.5 text-sm font-extrabold text-white shadow-lg hover:brightness-105"
                    >
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                      <span>Activate My Courses</span>
                    </Button>
                  ) : (
                    <button
                      type="button"
                      disabled={validatingCoupon}
                      onClick={handleApplyAndCheckout}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#FBBF24]/70 bg-gradient-to-r from-[#0F2A7A] via-[#1D4ED8] to-[#1E40AF] px-5 py-3.5 text-sm font-extrabold text-white shadow-[0_12px_28px_-8px_rgba(29,78,216,0.55)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 sm:text-base"
                    >
                      <Sparkles className="h-4.5 w-4.5 text-[#FDE68A]" aria-hidden="true" />
                      <span>
                        {validatingCoupon
                          ? 'Validating Coupon…'
                          : hasAppliedDiscount || canPreviewLiveNewYear
                          ? `Apply Coupon & Checkout (${displayedOriginal > 0 ? formatPrice(displayedFinal) : 'Full LMS'})`
                          : 'Apply Coupon & Checkout'}
                      </span>
                      <ArrowRight className="h-4.5 w-4.5 text-[#FDE68A]" aria-hidden="true" />
                    </button>
                  )}

                  {(validateOfferEnded || isOfferEnded) && (
                    <button
                      type="button"
                      onClick={handleContinueToCheckout}
                      className="w-full rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-bold text-[#334155] transition hover:bg-[#F8FAFC]"
                    >
                      Continue at Full Price ({displayedOriginal > 0 ? formatPrice(displayedOriginal) : 'Full LMS'})
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
