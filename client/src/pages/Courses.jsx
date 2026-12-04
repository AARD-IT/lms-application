import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Headphones,
  KeyRound,
  Layers,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import Button from '../components/common/Button.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CourseGrid from '../components/courses/CourseGrid.jsx';
import { ErrorState } from '../components/States.jsx';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useCourses from '../hooks/useCourses.js';
import useWishlist from '../hooks/useWishlist.js';
import { getActivationStatus, getOrCreateDeviceId, getPackages, toErrorMessage, validateCoupon } from '../api/client.js';
import { formatPrice } from '../utils/course.js';
import Modal from '../components/common/Modal.jsx';

const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

const TABS = [
  { id: 'all', label: 'All Courses' },
  { id: 'packages', label: 'Programme Packages' },
  { id: 'individual', label: 'Individual Courses' },
];

const FULL_LMS_BENEFITS = [
  { label: 'All Courses', icon: BookOpen },
  { label: 'Study Materials', icon: FileText },
  { label: 'Practical Assessments', icon: ClipboardCheck },
  { label: 'Certificates', icon: Award },
  { label: 'Placement Guidance', icon: Briefcase },
  { label: 'Live Mentor Assist', icon: Headphones },
];

/** Clean vector illustration of laptop, books, and graduation cap. */
function LearningBannerIllustration() {
  return (
    <div className="relative flex h-36 w-full max-w-[180px] items-center justify-center rounded-2xl bg-gradient-to-br from-primary-50 via-white to-primary-100/70 p-4 ring-1 ring-primary-100 shadow-xs mx-auto lg:mx-0">
      <svg
        viewBox="0 0 160 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-full w-full"
        aria-hidden="true"
      >
        {/* Background soft glow */}
        <circle cx="80" cy="60" r="46" fill="#DBE8FE" fillOpacity="0.6" />
        {/* Stacked books */}
        <rect x="20" y="76" width="44" height="10" rx="3" fill="#1D3ED8" />
        <rect x="24" y="65" width="38" height="10" rx="3" fill="#3B6DF6" />
        <rect x="28" y="68" width="26" height="4" rx="1.5" fill="#DBE8FE" />
        {/* Laptop base & screen */}
        <rect x="52" y="34" width="76" height="48" rx="6" fill="#0F1B33" />
        <rect x="57" y="39" width="66" height="38" rx="3" fill="#EFF5FF" />
        <rect x="64" y="47" width="32" height="5" rx="2.5" fill="#2450EB" />
        <rect x="64" y="56" width="50" height="4" rx="2" fill="#93B8FD" />
        <rect x="64" y="64" width="38" height="4" rx="2" fill="#BFD6FE" />
        <path d="M44 82H136L142 90H38L44 82Z" fill="#364865" />
        <rect x="78" y="84" width="24" height="3" rx="1.5" fill="#A6B6CE" />
        {/* Graduation cap */}
        <path d="M114 20L140 31L114 42L88 31L114 20Z" fill="#2450EB" />
        <path d="M98 36V47C98 50.5 105.2 54 114 54C122.8 54 130 50.5 130 47V36L114 42.5L98 36Z" fill="#1E35AF" />
        <line x1="138" y1="32" x2="138" y2="48" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="138" cy="49" r="3" fill="#F59E0B" />
      </svg>
    </div>
  );
}

export default function Courses() {
  const { student, isAuthenticated, activateWithPin } = useAuth();
  const { courses, status, error, reload } = useCourses();
  const { ids: wishlist, toggle: toggleWishlist } = useWishlist();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const [showFilters, setShowFilters] = useState(false);
  const [packages, setPackages] = useState([]);
  const [packagesLoading, setPackagesLoading] = useState(true);

  // Option 1: Coupon & Full LMS state
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');

  // Per-package Coupon state in Programme Packages tab
  const [pkgCouponOpen, setPkgCouponOpen] = useState({});
  const [pkgCouponInput, setPkgCouponInput] = useState({});
  const [pkgAppliedCoupon, setPkgAppliedCoupon] = useState({});
  const [pkgCouponLoading, setPkgCouponLoading] = useState({});
  const [pkgCouponError, setPkgCouponError] = useState({});

  // Option 2: 4-Digit PIN Activation state
  const [pinDigits, setPinDigits] = useState(['', '', '', '']);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');
  const digitRefs = [useRef(null), useRef(null), useRef(null), useRef(null)];

  // Activation status & Package-specific PIN modal state
  const [activationData, setActivationData] = useState(null);
  const [pkgPinModal, setPkgPinModal] = useState({ open: false, pkg: null });
  const [pkgPin, setPkgPin] = useState('');
  const [pkgPinSubmitting, setPkgPinSubmitting] = useState(false);
  const [pkgPinError, setPkgPinError] = useState('');

  usePageMeta('Browse Courses', 'Explore and enroll in our data & analytics programs.');

  useEffect(() => {
    let cancelled = false;
    setPackagesLoading(true);
    getPackages()
      .then((data) => {
        if (!cancelled) setPackages(Array.isArray(data) ? data : []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPackagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!isAuthenticated) {
      setActivationData(null);
      return;
    }
    getActivationStatus()
      .then((data) => {
        if (!cancelled) setActivationData(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const query = params.get('q') || '';
  const level = params.get('level') || '';
  const categoryFilter = params.get('category') || '';
  const activeTab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'all';

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const categories = useMemo(() => {
    const set = new Set();
    for (const c of courses) {
      if (c.category) set.add(c.category);
    }
    return Array.from(set);
  }, [courses]);

  const fullLmsPackage = useMemo(
    () => packages.find((p) => p.identifier === 'full-lms' || p.isFullAccess || p.tier === 3) || null,
    [packages]
  );

  const fullLmsBasePrice = fullLmsPackage?.price ?? null;
  const fullLmsFinalPrice = appliedCoupon ? appliedCoupon.finalAmount : fullLmsBasePrice;

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return courses.filter((course) => {
      if (level && course.level !== level) return false;
      if (categoryFilter && course.category !== categoryFilter) return false;
      if (!needle) return true;

      return [course.title, course.description, course.summary, course.instructor, course.category]
        .filter(Boolean)
        .some((field) => field.toLowerCase().includes(needle));
    });
  }, [courses, query, level, categoryFilter]);

  const filteredPackages = useMemo(() => {
    const sorted = [...packages].sort((a, b) => (Number(a.tier) || 0) - (Number(b.tier) || 0));
    const needle = query.trim().toLowerCase();
    if (!needle) return sorted;
    return sorted.filter((pkg) =>
      [pkg.name, pkg.description, ...(pkg.courses || []).map((c) => c.title)]
        .filter(Boolean)
        .some((field) => field.toLowerCase().includes(needle))
    );
  }, [packages, query]);

  const handleApplyPkgCoupon = async (pkg, e) => {
    e.preventDefault();
    const id = pkg.identifier;
    const rawCode = (pkgCouponInput[id] || '').trim();
    if (!rawCode) {
      setPkgCouponError((prev) => ({ ...prev, [id]: 'Please enter a coupon code.' }));
      return;
    }
    setPkgCouponLoading((prev) => ({ ...prev, [id]: true }));
    setPkgCouponError((prev) => ({ ...prev, [id]: '' }));
    try {
      const res = await validateCoupon({
        code: rawCode,
        packageIdentifier: id,
        targetType: id === 'full-lms' ? 'full_lms' : 'package',
      });
      setPkgAppliedCoupon((prev) => ({ ...prev, [id]: res }));
      setPkgCouponOpen((prev) => ({ ...prev, [id]: false }));
    } catch (err) {
      setPkgAppliedCoupon((prev) => ({ ...prev, [id]: null }));
      setPkgCouponError((prev) => ({
        ...prev,
        [id]: toErrorMessage(err, 'Invalid or expired coupon code.'),
      }));
    } finally {
      setPkgCouponLoading((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleRemovePkgCoupon = (identifier) => {
    setPkgAppliedCoupon((prev) => ({ ...prev, [identifier]: null }));
    setPkgCouponInput((prev) => ({ ...prev, [identifier]: '' }));
    setPkgCouponError((prev) => ({ ...prev, [identifier]: '' }));
  };

  const hasFilters = Boolean(query || level || categoryFilter);

  const handleApplyFullLmsCoupon = async (e) => {
    e.preventDefault();
    if (!couponInput.trim()) {
      setCouponError('Please enter a coupon code.');
      return;
    }
    setCouponLoading(true);
    setCouponError('');
    try {
      const res = await validateCoupon({
        code: couponInput.trim(),
        packageIdentifier: 'full-lms',
        targetType: 'full_lms',
      });
      setAppliedCoupon(res);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(toErrorMessage(err, 'Invalid or expired coupon code.'));
    } finally {
      setCouponLoading(false);
    }
  };

  const fullLmsEnrolPath = `/enrol/full-lms${
    appliedCoupon?.code ? `?coupon=${encodeURIComponent(appliedCoupon.code)}` : ''
  }`;
  const fullLmsEnrolHref = isAuthenticated
    ? fullLmsEnrolPath
    : `/register?next=${encodeURIComponent(fullLmsEnrolPath)}`;

  const handlePinDigitChange = (index, value) => {
    const sanitized = value.replace(/\D/g, '').slice(-1);
    const next = [...pinDigits];
    next[index] = sanitized;
    setPinDigits(next);
    setPinError('');
    setPinSuccess('');
    if (sanitized && index < 3) {
      digitRefs[index + 1]?.current?.focus();
    }
  };

  const handlePinKeyDown = (index, event) => {
    if (event.key === 'Backspace' && !pinDigits[index] && index > 0) {
      digitRefs[index - 1]?.current?.focus();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      digitRefs[index - 1]?.current?.focus();
    } else if (event.key === 'ArrowRight' && index < 3) {
      digitRefs[index + 1]?.current?.focus();
    }
  };

  const handlePinPaste = (event) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 4);
    if (!pasted) return;
    const next = ['', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setPinDigits(next);
    setPinError('');
    setPinSuccess('');
    digitRefs[Math.min(pasted.length, 3)]?.current?.focus();
  };

  const fullPin = pinDigits.join('');

  const handleActivatePin = async (e) => {
    e.preventDefault();
    setPinError('');
    setPinSuccess('');

    if (fullPin.length !== 4) {
      setPinError('Enter all 4 digits of your PIN.');
      return;
    }

    if (!isAuthenticated || !student?.email) {
      navigate('/activate');
      return;
    }

    setPinSubmitting(true);
    try {
      const deviceId = getOrCreateDeviceId();
      const deviceInfo = {
        userAgent: navigator.userAgent,
        platform: navigator.platform || '',
        screen: `${window.screen.width}x${window.screen.height}`,
      };
      const res = await activateWithPin({
        email: student.email,
        pin: fullPin,
        deviceId,
        deviceInfo,
      });
      setPinSuccess(res.message || 'Category access activated! Your authorized courses are now unlocked.');
      setPinDigits(['', '', '', '']);
      try {
        const freshStatus = await getActivationStatus();
        setActivationData(freshStatus);
      } catch {
        // Ignore non-fatal status refresh error
      }
      reload();
    } catch (err) {
      setPinError(toErrorMessage(err, 'Activation failed. Please verify your PIN or onboarding status.'));
    } finally {
      setPinSubmitting(false);
    }
  };

  const openPkgPinModal = (pkg) => {
    if (!isAuthenticated || !student?.email) {
      navigate('/register');
      return;
    }
    setPkgPin('');
    setPkgPinError('');
    setPkgPinModal({ open: true, pkg });
  };

  const handleActivatePackagePin = async (e) => {
    e.preventDefault();
    setPkgPinError('');
    const cleanPin = pkgPin.replace(/\D/g, '');
    if (cleanPin.length !== 4) {
      setPkgPinError('Enter your 4-digit category PIN.');
      return;
    }
    if (!isAuthenticated || !student?.email || !pkgPinModal.pkg) {
      navigate('/register');
      return;
    }
    setPkgPinSubmitting(true);
    try {
      const deviceId = getOrCreateDeviceId();
      const deviceInfo = {
        userAgent: navigator.userAgent,
        platform: navigator.platform || '',
        screen: `${window.screen.width}x${window.screen.height}`,
      };
      const res = await activateWithPin({
        email: student.email,
        pin: cleanPin,
        packageIdentifier: pkgPinModal.pkg.identifier,
        deviceId,
        deviceInfo,
      });
      setPinSuccess(res.message || `${pkgPinModal.pkg.name} activated! Your courses are now unlocked.`);
      setPkgPinModal({ open: false, pkg: null });
      setPkgPin('');
      try {
        const freshStatus = await getActivationStatus();
        setActivationData(freshStatus);
      } catch {
        // Ignore non-fatal status refresh error
      }
      reload();
    } catch (err) {
      setPkgPinError(toErrorMessage(err, 'Activation failed. Please verify your PIN matches this package.'));
    } finally {
      setPkgPinSubmitting(false);
    }
  };

  const activatedPkgIdentifier = activationData?.isActivated ? activationData?.packageIdentifier : null;

  if (status === 'error') {
    return (
      <div className="py-12">
        <ErrorState message={error} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header Section */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
            Browse Courses
          </h1>
          <p className="mt-1.5 text-sm text-ink-600 sm:text-[15px]">
            Explore and enroll in our data &amp; analytics programs.
          </p>
        </div>

        {/* Top search bar */}
        <div className="flex items-center gap-2.5 sm:w-80">
          <div className="relative flex-1">
            <label htmlFor="course-search" className="sr-only">
              Search courses
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <input
              id="course-search"
              type="search"
              value={query}
              onChange={(e) => setParam('q', e.target.value)}
              placeholder="Search courses or topics…"
              className="h-10 w-full rounded-xl border border-ink-200 bg-white pl-10 pr-4 text-sm
                         shadow-2xs transition placeholder:text-ink-400 focus:border-primary-500
                         focus:outline-none focus:ring-2 focus:ring-primary-500/20"
            />
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="sm:hidden h-10"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </section>

      {/* Prominent Full LMS Important Note Banner */}
      <section
        aria-label="Full LMS Access and Enrollment Options"
        className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-card"
      >
        <div
          className="h-1.5 w-full"
          style={{ background: 'linear-gradient(90deg, #4361EE 0%, #7C3AED 55%, #06B6D4 100%)' }}
        />
        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[auto_1.2fr_1fr] lg:items-center">
          {/* Left: Illustration */}
          <div className="hidden sm:block lg:block">
            <LearningBannerIllustration />
          </div>

          {/* Center: Important Note & Benefits */}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#4361EE]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">
                <Sparkles className="h-3.5 w-3.5 text-[#7C3AED]" aria-hidden="true" />
                Important Note
              </div>
              {activationData?.isActivated && activationData?.packageName && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[#06B6D4]/15 px-3 py-1 text-[11px] font-bold text-[#0E7490]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Active: {activationData.packageName}
                </div>
              )}
            </div>
            <h2 className="text-xl font-bold tracking-tight text-[#101827] sm:text-2xl">
              Get Access to the Full LMS System
            </h2>
            <p className="text-sm leading-relaxed text-[#475569]">
              {isAuthenticated
                ? 'Enroll in the Complete Program or activate instantly with your 4-Digit PIN if you are an enrolled candidate.'
                : 'Enroll in the Complete Program for structured access to all courses, study materials, assessments, and placement guidance.'}
            </p>

            {/* Horizontal benefits row */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {FULL_LMS_BENEFITS.map(({ label, icon: Icon }) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#1E293B]"
                >
                  <Icon className="h-3.5 w-3.5 text-[#4361EE]" aria-hidden="true" />
                  {label}
                </span>
              ))}
            </div>
          </div>

          {/* Right: Dual Options (Coupon + Full LMS Enroll OR 4-Digit PIN Activation) */}
          <div className="flex flex-col gap-4 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/70 p-4 sm:flex-row sm:items-stretch lg:flex-col xl:flex-row">
            {/* Option 1: New Learners - Coupon & Full LMS */}
            <div className="flex flex-1 flex-col justify-between space-y-3 rounded-lg bg-[#FFFFFF] p-3.5 shadow-2xs border border-[#E2E8F0]/70">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="full-lms-coupon" className="text-xs font-bold text-ink-800 flex items-center gap-1">
                    <Tag className="h-3.5 w-3.5 text-primary-600" />
                    Apply Coupon Code
                  </label>
                  {fullLmsBasePrice !== null && (
                    <div className="text-right">
                      <span className="text-sm font-extrabold tabular-nums text-primary-700">
                        {formatPrice(fullLmsFinalPrice)}
                      </span>
                      {appliedCoupon && (
                        <span className="ml-1.5 text-[11px] tabular-nums text-ink-400 line-through">
                          {formatPrice(fullLmsBasePrice)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {appliedCoupon ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-emerald-900">
                        <span className="font-mono">{appliedCoupon.code}</span> applied
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedCoupon(null);
                          setCouponInput('');
                          setCouponError('');
                        }}
                        className="text-emerald-700 hover:text-emerald-950"
                        aria-label="Remove coupon"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-emerald-800">
                      <span>Original Price</span>
                      <span className="line-through tabular-nums">{formatPrice(appliedCoupon.originalAmount)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-emerald-800">
                      <span>Coupon Discount</span>
                      <span className="tabular-nums">−{formatPrice(appliedCoupon.discountAmount)}</span>
                    </div>
                    <div className="flex items-center justify-between border-t border-emerald-200/80 pt-1 text-[11px] font-bold text-emerald-900">
                      <span>You Saved {formatPrice(appliedCoupon.discountAmount)}!</span>
                      <span className="tabular-nums text-sm">{formatPrice(appliedCoupon.finalAmount)}</span>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleApplyFullLmsCoupon} className="flex gap-1.5">
                    <input
                      id="full-lms-coupon"
                      type="text"
                      value={couponInput}
                      onChange={(e) => {
                        setCouponInput(e.target.value.toUpperCase());
                        if (couponError) setCouponError('');
                      }}
                      placeholder="Coupon code"
                      className="min-w-0 flex-1 rounded-lg border border-ink-200 bg-surface-muted px-2.5 py-1.5 text-xs uppercase text-ink-900 placeholder:normal-case placeholder:text-ink-400 focus:border-primary-500 focus:bg-white focus:outline-none"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="secondary"
                      loading={couponLoading}
                      disabled={couponLoading}
                    >
                      Apply
                    </Button>
                  </form>
                )}

                {couponError && (
                  <p className="text-[11px] font-medium text-red-600">{couponError}</p>
                )}
              </div>

              {student?.fullAccess ? (
                <div className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="h-4 w-4" />
                  Full LMS Access Active
                </div>
              ) : (
                <Link
                  to={fullLmsEnrolHref}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700"
                >
                  <GraduationCap className="h-4 w-4" />
                  <span>Enroll in Full LMS</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>

            {isAuthenticated && (
              <>
                {/* Responsive OR Divider */}
                <div className="relative flex items-center justify-center sm:flex-col lg:flex-row xl:flex-col">
                  <div className="h-px w-full bg-ink-200 sm:h-full sm:w-px lg:h-px lg:w-full xl:h-full xl:w-px" />
                  <span className="absolute rounded-full border border-ink-200 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
                    OR
                  </span>
                </div>

                {/* Option 2: Already Enrolled Candidates - 4-Digit PIN (Authenticated Learners Only) */}
                <form
                  onSubmit={handleActivatePin}
                  className="flex flex-1 flex-col justify-between space-y-3 rounded-lg bg-[#FFFFFF] p-3.5 shadow-2xs border border-[#E2E8F0]/70"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 text-[#7C3AED]" />
                      <span className="text-xs font-bold text-[#101827]">Enter 4-Digit PIN</span>
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-0.5">For Program Enrolled Candidates</p>

                    <div className="mt-2.5 grid grid-cols-4 gap-2" onPaste={handlePinPaste}>
                      {pinDigits.map((digit, idx) => (
                        <input
                          key={idx}
                          ref={digitRefs[idx]}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={1}
                          value={digit}
                          onChange={(e) => handlePinDigitChange(idx, e.target.value)}
                          onKeyDown={(e) => handlePinKeyDown(idx, e)}
                          disabled={pinSubmitting}
                          aria-label={`Activation PIN digit ${idx + 1}`}
                          className="h-10 w-full rounded-lg border border-ink-200 bg-surface-muted text-center font-mono text-base font-bold text-ink-900 transition focus:border-primary-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:opacity-50"
                        />
                      ))}
                    </div>

                    {pinError && (
                      <p className="mt-1.5 flex items-start gap-1 text-[11px] font-medium text-red-600">
                        <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>{pinError}</span>
                      </p>
                    )}
                    {pinSuccess && (
                      <p className="mt-1.5 flex items-start gap-1 text-[11px] font-medium text-emerald-700">
                        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>{pinSuccess}</span>
                      </p>
                    )}
                  </div>

                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    loading={pinSubmitting}
                    disabled={pinSubmitting}
                    className="w-full border border-primary-200 bg-primary-50/70 text-primary-800 hover:bg-primary-100"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Activate &amp; Enroll</span>
                  </Button>
                </form>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Tabs & Filters */}
      <section className="space-y-5">
        <div className="flex flex-col gap-4 border-b border-ink-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          {/* Tabs: All Courses / Programme Packages / Individual Courses */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-ink-100/70 p-1">
            {TABS.map((t) => {
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setParam('tab', t.id === 'all' ? '' : t.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition sm:text-[13px] ${
                    selected
                      ? 'bg-white text-primary-700 shadow-2xs'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 text-sm text-ink-600">
            <span aria-live="polite">
              {activeTab === 'packages'
                ? `${filteredPackages.length} ${filteredPackages.length === 1 ? 'package' : 'packages'}`
                : status === 'loading'
                ? 'Loading courses…'
                : `${results.length} ${results.length === 1 ? 'course' : 'courses'}`}
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={() => setParams(activeTab !== 'all' ? { tab: activeTab } : {}, { replace: true })}
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline"
              >
                <X className="h-3.5 w-3.5" />
                Clear filters
              </button>
            )}
          </div>
        </div>

        {/* Category & Level Filters (for All Courses & Individual Courses) */}
        {activeTab !== 'packages' && (
          <div className={`${showFilters ? 'block' : 'hidden'} space-y-3 sm:block`}>
            <div className="flex flex-wrap items-center gap-2">
              {categories.length > 0 && (
                <>
                  <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-ink-500">
                    Category
                  </span>
                  <button
                    type="button"
                    onClick={() => setParam('category', '')}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                      !categoryFilter
                        ? 'bg-primary-600 text-white'
                        : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
                    }`}
                  >
                    All
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setParam('category', cat)}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                        categoryFilter === cat
                          ? 'bg-primary-600 text-white'
                          : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                  <span className="mx-1 hidden h-4 w-px bg-ink-200 sm:inline-block" />
                </>
              )}

              <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-ink-500">
                Level
              </span>
              <button
                type="button"
                onClick={() => setParam('level', '')}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  !level
                    ? 'bg-primary-600 text-white'
                    : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
                }`}
              >
                All
              </button>
              {LEVELS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setParam('level', item)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                    level === item
                      ? 'bg-primary-600 text-white'
                      : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Tab Content: Programme Packages OR Course Grid */}
        {activeTab === 'packages' ? (
          packagesLoading ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="card h-80 animate-pulse bg-ink-100/60" />
              ))}
            </div>
          ) : filteredPackages.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No matching packages"
              description="Clear your search filter to view all programme packages."
              action={
                <Button variant="secondary" onClick={() => setParam('q', '')}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {filteredPackages.map((pkg) => {
                const isFull = pkg.isFullAccess || pkg.identifier === 'full-lms';
                const pkgCourses = pkg.courses || [];
                const pkgApplied = pkgAppliedCoupon[pkg.identifier] || null;
                const pkgOpen = Boolean(pkgCouponOpen[pkg.identifier]);
                const pkgInputVal = pkgCouponInput[pkg.identifier] || '';
                const pkgBusy = Boolean(pkgCouponLoading[pkg.identifier]);
                const pkgErr = pkgCouponError[pkg.identifier] || '';
                const pkgBasePrice = Number(pkg.price) || 0;
                const pkgFinalPrice = pkgApplied ? Number(pkgApplied.finalAmount) : pkgBasePrice;

                const pkgCheckoutPath = `/enrol/package/${pkg.identifier}${
                  pkgApplied?.code ? `?coupon=${encodeURIComponent(pkgApplied.code)}` : ''
                }`;
                const pkgCheckoutHref = isAuthenticated
                  ? pkgCheckoutPath
                  : `/register?next=${encodeURIComponent(pkgCheckoutPath)}`;

                const allCoursesUnlocked =
                  pkgCourses.length > 0 &&
                  pkgCourses.every((pc) => {
                    const pcId = String(pc._id || pc.id || pc);
                    const matched = courses.find((c) => String(c._id || c.id) === pcId);
                    return matched?.accessStatus === 'ACCESS_GRANTED';
                  });
                const isUnlocked =
                  Boolean(student?.fullAccess) ||
                  activatedPkgIdentifier === pkg.identifier ||
                  allCoursesUnlocked;

                const tierBadgeClass =
                  pkg.tier === 3
                    ? 'bg-[#7C3AED]/10 text-[#7C3AED]'
                    : pkg.tier === 2
                    ? 'bg-[#06B6D4]/15 text-[#0E7490]'
                    : 'bg-[#4361EE]/10 text-[#4361EE]';

                return (
                  <article
                    key={pkg._id || pkg.identifier}
                    className={`card flex h-full flex-col overflow-hidden border bg-[#FFFFFF] p-6 transition hover:shadow-card-hover ${
                      isFull
                        ? 'border-[#4361EE]/40 ring-1 ring-[#4361EE]/20'
                        : 'border-[#E2E8F0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${tierBadgeClass}`}>
                          Tier {pkg.tier}
                        </span>
                        <span className="rounded-lg bg-[#F1F5F9] px-2 py-1 text-[11px] font-semibold text-[#1E293B]">
                          {pkgCourses.length} {pkgCourses.length === 1 ? 'Course' : 'Courses'}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-lg font-extrabold tabular-nums text-[#101827]">
                          {formatPrice(pkgFinalPrice)}
                        </span>
                        {pkgApplied && (
                          <span className="block text-xs tabular-nums text-[#64748B] line-through">
                            {formatPrice(pkgBasePrice)}
                          </span>
                        )}
                      </div>
                    </div>

                    <h3 className="mt-3 text-lg font-bold text-[#101827]">{pkg.name}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">{pkg.description}</p>

                    <div className="mt-4 space-y-2 border-t border-[#E2E8F0] pt-4">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                        Included Courses ({pkgCourses.length})
                      </p>
                      <ul className="space-y-1.5">
                        {pkgCourses.map((c) => (
                          <li key={c._id || c.id} className="flex items-center gap-2 text-xs text-[#1E293B]">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            <span className="truncate">{c.title}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Package Coupon Display & Apply Input */}
                    {!isUnlocked && (
                      <div className="mt-4 space-y-2">
                        {pkgApplied ? (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-emerald-900">
                                <span className="font-mono">{pkgApplied.code}</span> applied
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemovePkgCoupon(pkg.identifier)}
                                className="text-emerald-700 hover:text-emerald-950"
                                aria-label="Remove coupon"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="flex justify-between text-[11px] text-emerald-800">
                              <span>Original Price:</span>
                              <span className="line-through tabular-nums">{formatPrice(pkgApplied.originalAmount)}</span>
                            </div>
                            <div className="flex justify-between text-[11px] text-emerald-800">
                              <span>Coupon Discount:</span>
                              <span className="tabular-nums">−{formatPrice(pkgApplied.discountAmount)}</span>
                            </div>
                            <div className="flex justify-between border-t border-emerald-200 pt-1 text-[11px] font-bold text-emerald-900">
                              <span>You Saved {formatPrice(pkgApplied.discountAmount)}!</span>
                              <span className="tabular-nums text-xs">
                                Payable: {formatPrice(pkgApplied.finalAmount)}
                              </span>
                            </div>
                          </div>
                        ) : pkgOpen ? (
                          <form onSubmit={(e) => handleApplyPkgCoupon(pkg, e)} className="space-y-1.5">
                            <div className="flex gap-1.5">
                              <input
                                type="text"
                                value={pkgInputVal}
                                onChange={(e) => {
                                  const v = e.target.value.toUpperCase();
                                  setPkgCouponInput((prev) => ({ ...prev, [pkg.identifier]: v }));
                                  if (pkgErr) setPkgCouponError((prev) => ({ ...prev, [pkg.identifier]: '' }));
                                }}
                                placeholder="Enter coupon code"
                                className="min-w-0 flex-1 rounded-lg border border-ink-200 bg-surface-muted px-2.5 py-1.5 text-xs uppercase text-ink-900 placeholder:normal-case focus:border-[#4361EE] focus:bg-white focus:outline-none"
                              />
                              <Button type="submit" size="sm" variant="primary" loading={pkgBusy} disabled={pkgBusy}>
                                Apply
                              </Button>
                              <button
                                type="button"
                                onClick={() => setPkgCouponOpen((prev) => ({ ...prev, [pkg.identifier]: false }))}
                                className="rounded-lg border border-ink-200 px-2 text-ink-500 hover:text-ink-800"
                                aria-label="Close coupon input"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            {pkgErr && <p className="text-[11px] font-medium text-red-600">{pkgErr}</p>}
                          </form>
                        ) : null}
                      </div>
                    )}

                    <div className="mt-auto space-y-2 pt-5">
                      {isUnlocked ? (
                        <div className="flex flex-col gap-2">
                          <div className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Package Activated</span>
                          </div>
                          <Link
                            to="/my-courses"
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#4361EE] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#3651D4]"
                          >
                            <span>Go to My Courses</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      ) : (
                        <>
                          <div className="flex gap-2">
                            {!pkgOpen && !pkgApplied && (
                              <button
                                type="button"
                                onClick={() => setPkgCouponOpen((prev) => ({ ...prev, [pkg.identifier]: true }))}
                                className="inline-flex items-center justify-center gap-1 rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs font-semibold text-ink-700 transition hover:border-[#4361EE] hover:text-[#4361EE]"
                              >
                                <Tag className="h-3.5 w-3.5" />
                                <span>Coupon</span>
                              </button>
                            )}
                            <Link
                              to={pkgCheckoutHref}
                              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#4361EE] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#3651D4]"
                            >
                              <GraduationCap className="h-3.5 w-3.5" />
                              <span>{isFull ? 'Enroll in Full LMS' : 'Enroll Now'}</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          </div>

                          {isAuthenticated && (
                            <button
                              type="button"
                              onClick={() => openPkgPinModal(pkg)}
                              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-2 text-xs font-semibold text-[#1E293B] transition hover:border-[#4361EE] hover:bg-[#4361EE]/5 hover:text-[#4361EE]"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              <span>Activate Package with PIN</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : status !== 'loading' && results.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No courses match those filters"
            description="Try a different search term, or clear the filters to see the whole catalogue."
            action={
              <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <CourseGrid
            courses={results}
            loading={status === 'loading'}
            skeletonCount={6}
            columns={3}
            wishlist={wishlist}
            onToggleSave={toggleWishlist}
          />
        )}
      </section>

      {/* Modal: Activate Selected Programme Package via 4-Digit PIN */}
      <Modal
        open={pkgPinModal.open}
        onClose={() => {
          if (!pkgPinSubmitting) setPkgPinModal({ open: false, pkg: null });
        }}
        title={pkgPinModal.pkg ? `Activate ${pkgPinModal.pkg.name}` : 'Activate Package'}
        description="Enter your 4-digit category activation PIN to unlock the courses included in this package immediately."
        panelClassName="max-w-md p-6"
      >
        <form onSubmit={handleActivatePackagePin} className="space-y-4">
          {pkgPinModal.pkg && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-3 text-xs text-[#1E293B]">
              <div className="flex items-center justify-between font-bold text-[#101827]">
                <span>{pkgPinModal.pkg.name}</span>
                <span>Tier {pkgPinModal.pkg.tier}</span>
              </div>
              <p className="mt-1 text-[#475569]">
                Unlocks {pkgPinModal.pkg.courses?.length || 0} included courses right away after PIN verification.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="package-pin-input" className="block text-xs font-bold text-[#101827]">
              4-Digit Activation PIN
            </label>
            <input
              id="package-pin-input"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              value={pkgPin}
              onChange={(e) => {
                setPkgPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                if (pkgPinError) setPkgPinError('');
              }}
              placeholder="••••"
              autoFocus
              disabled={pkgPinSubmitting}
              className="mt-1.5 h-12 w-full rounded-xl border border-[#CBD5E1] bg-white text-center font-mono text-xl font-bold tracking-[0.5em] text-[#101827] transition focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20 disabled:opacity-60"
            />
          </div>

          {pkgPinError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{pkgPinError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={pkgPinSubmitting}
              onClick={() => setPkgPinModal({ open: false, pkg: null })}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={pkgPinSubmitting} disabled={pkgPinSubmitting}>
              <ShieldCheck className="h-4 w-4" />
              <span>Activate Now</span>
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
