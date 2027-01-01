import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Layers,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import Button from '../components/common/Button.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CourseGrid from '../components/courses/CourseGrid.jsx';
import { ErrorState } from '../components/States.jsx';
import { useIsDashboard, usePageMeta } from '../components/layout/DashboardLayout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useCourses from '../hooks/useCourses.js';
import useWishlist from '../hooks/useWishlist.js';
import { activateWithCoupon, getActivationStatus, getEligibleCoupons, getPackages, toErrorMessage } from '../api/client.js';
import { formatPrice } from '../utils/course.js';
import Modal from '../components/common/Modal.jsx';
import FullLmsBanner from '../components/courses/FullLmsBanner.jsx';

const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

const TABS = [
  { id: 'all', label: 'All Courses' },
  { id: 'packages', label: 'Programme Packages' },
  { id: 'individual', label: 'Individual Courses' },
];

export default function Courses() {
  const { student, isAuthenticated } = useAuth();
  const inDashboard = useIsDashboard();
  const { courses, status, error, reload } = useCourses();
  const { ids: wishlist, toggle: toggleWishlist } = useWishlist();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const [showFilters, setShowFilters] = useState(false);
  const [packages, setPackages] = useState([]);

  // Coupon-based Course Activation state
  const [activationCode, setActivationCode] = useState('');
  const [activationSubmitting, setActivationSubmitting] = useState(false);
  const [activationError, setActivationError] = useState('');
  const [activationSuccess, setActivationSuccess] = useState('');
  const [activatedPackageResult, setActivatedPackageResult] = useState(null);

  // Activation status & Package-specific Coupon Activation modal state
  const [activationData, setActivationData] = useState(null);
  const [eligibleCouponsData, setEligibleCouponsData] = useState(null);
  const [pkgCouponModal, setPkgCouponModal] = useState({ open: false, pkg: null });
  const [pkgActivationCode, setPkgActivationCode] = useState('');
  const [pkgActivationSubmitting, setPkgActivationSubmitting] = useState(false);
  const [pkgActivationError, setPkgActivationError] = useState('');

  usePageMeta('Browse Courses', 'Explore and activate our data & analytics programs.');

  const loadPackages = useCallback(async (cancelledRef) => {
    try {
      const data = await getPackages();
      if (!cancelledRef?.current) setPackages(Array.isArray(data) ? data : []);
    } catch {
      // ignore non-fatal package load errors
    }
  }, []);

  useEffect(() => {
    const cancelledRef = { current: false };
    loadPackages(cancelledRef);
    return () => {
      cancelledRef.current = true;
    };
  }, [loadPackages]);

  useEffect(() => {
    let cancelled = false;
    if (!isAuthenticated) {
      setActivationData(null);
      setEligibleCouponsData(null);
      return;
    }
    getActivationStatus()
      .then((data) => {
        if (!cancelled) setActivationData(data);
      })
      .catch(() => {});
    getEligibleCoupons()
      .then((data) => {
        if (!cancelled) setEligibleCouponsData(data);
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

  const hasFilters = Boolean(query || level || categoryFilter);

  const refreshPostActivation = async () => {
    try {
      const [freshStatus, freshEligible] = await Promise.all([
        getActivationStatus(),
        getEligibleCoupons(),
      ]);
      setActivationData(freshStatus);
      setEligibleCouponsData(freshEligible);
    } catch {
      // Non-fatal refresh
    }
    reload();
  };

  const handleActivateWithCoupon = async (e, overrideCode = '') => {
    e?.preventDefault?.();
    setActivationError('');
    setActivationSuccess('');

    const cleanCode = String(overrideCode || activationCode).trim().toUpperCase();
    if (!cleanCode) {
      setActivationError('Please enter your verified coupon code.');
      return;
    }

    if (!isAuthenticated || !student?.email) {
      navigate(`/login?next=${encodeURIComponent('/courses')}`);
      return;
    }

    setActivationSubmitting(true);
    try {
      const res = await activateWithCoupon({ code: cleanCode });
      setActivationSuccess(
        res.message || 'Coupon activated successfully! Your authorized courses are now available.'
      );
      setActivatedPackageResult(res);
      setActivationCode('');
      await refreshPostActivation();
    } catch (err) {
      setActivationError(toErrorMessage(err, 'Activation failed. Verify your coupon code and eligibility.'));
    } finally {
      setActivationSubmitting(false);
    }
  };

  const openPkgCouponModal = (pkg) => {
    if (!isAuthenticated || !student?.email) {
      navigate(`/login?next=${encodeURIComponent('/courses?tab=packages')}`);
      return;
    }
    setPkgActivationCode('');
    setPkgActivationError('');
    setPkgCouponModal({ open: true, pkg });
  };

  const handleActivatePackageCoupon = async (e) => {
    e.preventDefault();
    setPkgActivationError('');
    const cleanCode = pkgActivationCode.trim().toUpperCase();
    if (!cleanCode) {
      setPkgActivationError('Enter your verified package coupon code.');
      return;
    }
    if (!isAuthenticated || !student?.email) {
      navigate('/login');
      return;
    }
    setPkgActivationSubmitting(true);
    try {
      const res = await activateWithCoupon({ code: cleanCode });
      setActivationSuccess(
        res.message || 'Coupon activated successfully! Your authorized courses are now available.'
      );
      setActivatedPackageResult(res);
      setPkgCouponModal({ open: false, pkg: null });
      setPkgActivationCode('');
      await refreshPostActivation();
    } catch (err) {
      setPkgActivationError(toErrorMessage(err, 'Activation failed. Please verify your coupon code and eligibility.'));
    } finally {
      setPkgActivationSubmitting(false);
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

  const PageTitleTag = inDashboard ? 'h2' : 'h1';

  return (
    <div className="mx-auto w-full max-w-[1180px] space-y-7">
      {/* Header Section */}
      <section className="flex flex-col gap-4 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-5 shadow-2xs sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
        <div className="min-w-0">
          <PageTitleTag className="text-2xl font-extrabold tracking-tight text-[#101827] sm:text-[28px]">
            Browse Courses
          </PageTitleTag>
          <p className="mt-1 text-sm text-[#475569] sm:text-[15px]">
            Explore and enroll in our data &amp; analytics programs.
          </p>
        </div>

        {/* Top search bar */}
        <div className="flex items-center gap-2.5 sm:w-80 lg:w-96">
          <div className="relative flex-1">
            <label htmlFor="course-search" className="sr-only">
              Search courses
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              id="course-search"
              type="search"
              value={query}
              onChange={(e) => setParam('q', e.target.value)}
              placeholder="Search courses, packages or skills…"
              className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F1F5F9]/60 pl-10 pr-8 text-sm text-[#101827]
                         transition placeholder:text-[#64748B] focus:border-[#4361EE] focus:bg-[#FFFFFF]
                         focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
            />
            {query && (
              <button
                type="button"
                onClick={() => setParam('q', '')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#101827]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="h-10 sm:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </section>

      {/* Main Full LMS System Banner & Coupon Activation */}
      <FullLmsBanner
        isAuthenticated={isAuthenticated}
        student={student}
        activationData={activationData}
        activatedPkgIdentifier={activatedPkgIdentifier}
        fullLmsPackage={fullLmsPackage}
        eligibleCouponsData={eligibleCouponsData}
        activationCode={activationCode}
        onActivationCodeChange={(value) => {
          setActivationCode(value);
          if (activationError) setActivationError('');
        }}
        onActivateWithCoupon={handleActivateWithCoupon}
        activationSubmitting={activationSubmitting}
        activationError={activationError}
        activationSuccess={activationSuccess}
        activatedPackageResult={activatedPackageResult}
      />

      {/* Tabs & Filters */}
      <section className="space-y-5">
        <div className="flex flex-col gap-4 border-b border-[#E2E8F0] pb-4 sm:flex-row sm:items-center sm:justify-between">
          {/* Tabs: All Courses / Programme Packages / Individual Courses */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#F1F5F9] p-1">
            {TABS.map((t) => {
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setParam('tab', t.id === 'all' ? '' : t.id)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-[13px] ${
                    selected
                      ? 'bg-[#FFFFFF] text-[#4361EE] shadow-2xs'
                      : 'text-[#475569] hover:text-[#101827]'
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
          filteredPackages.length === 0 ? (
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
                          {formatPrice(pkg.price)}
                        </span>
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
                        <button
                          type="button"
                          onClick={() => openPkgCouponModal(pkg)}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#4361EE] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#3651D4]"
                        >
                          <Tag className="h-3.5 w-3.5" />
                          <span>Activate Courses with Coupon Code</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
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

      {/* Modal: Activate Selected Programme Package via Verified Coupon Code */}
      <Modal
        open={pkgCouponModal.open}
        onClose={() => {
          if (!pkgActivationSubmitting) setPkgCouponModal({ open: false, pkg: null });
        }}
        title={pkgCouponModal.pkg ? `Activate ${pkgCouponModal.pkg.name}` : 'Activate Courses with Coupon Code'}
        description="Enter the coupon code issued by our admin after external Razorpay payment verification."
        panelClassName="max-w-md p-6"
      >
        <form onSubmit={handleActivatePackageCoupon} className="space-y-4">
          {pkgCouponModal.pkg && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-3 text-xs text-[#1E293B]">
              <div className="flex items-center justify-between font-bold text-[#101827]">
                <span>{pkgCouponModal.pkg.name}</span>
                <span>Tier {pkgCouponModal.pkg.tier}</span>
              </div>
              <p className="mt-1 text-[#475569]">
                Unlocks your verified package courses immediately once the coupon code is validated.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="package-coupon-input" className="block text-xs font-bold text-[#101827]">
              Verified Coupon Code
            </label>
            <input
              id="package-coupon-input"
              type="text"
              value={pkgActivationCode}
              onChange={(e) => {
                setPkgActivationCode(e.target.value.toUpperCase());
                if (pkgActivationError) setPkgActivationError('');
              }}
              placeholder="Enter your coupon code"
              autoFocus
              disabled={pkgActivationSubmitting}
              className="mt-1.5 h-11 w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 font-mono text-sm font-bold uppercase tracking-wider text-[#101827] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal transition focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20 disabled:opacity-60"
            />
          </div>

          {pkgActivationError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{pkgActivationError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={pkgActivationSubmitting}
              onClick={() => setPkgCouponModal({ open: false, pkg: null })}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={pkgActivationSubmitting}
              disabled={pkgActivationSubmitting}
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Activate My Courses</span>
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
