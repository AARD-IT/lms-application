import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Award,
  BookOpen,
  Bot,
  Briefcase,
  CheckCircle2,
  Code2,
  GraduationCap,
  Laptop,
  MessageSquare,
  Sparkles,
  Target,
  Users,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { toErrorMessage } from '../api/client.js';
import './Register.css';

const JOURNEY_STEPS = [
  'Enroll',
  'Hands-On',
  'AI Projects',
  'Portal Access',
  'Apply',
  'Mentor Live',
  'HR Forward',
  'Workshops',
  'Success Rate',
];

const JOURNEY_BOOSTS = [16, 27, 38, 49, 60, 71, 80, 89, 96];
const FEATURE_ROTATE_MS = 4500;

const FEATURES = [
  {
    id: 'videos',
    bg: '#55b6f5',
    Icon: GraduationCap,
    title: 'Videos & Materials',
    desc: 'Industry-oriented videos, learning materials & resources',
    badge: 'Structured Curriculum',
    heading: 'Master Data & AI with Bite-Sized Video Modules',
    copy: 'Learn step-by-step with industry-oriented video lessons, downloadable study guides, and structured skill tracks.',
  },
  {
    id: 'projects',
    bg: '#3ddc9b',
    Icon: Laptop,
    title: 'Hands-on Projects',
    desc: 'Hands-on notebooks, real-time projects & practical assignments',
    badge: 'Real-World Practice',
    heading: 'Build Production-Ready Notebooks & Real-Time Projects',
    copy: 'Work through guided Colab notebooks, clean real business datasets, and deploy practical portfolio projects.',
  },
  {
    id: 'agentic-ai',
    bg: '#b794f6',
    Icon: Bot,
    title: 'Agentic AI Tools',
    desc: 'AI tools, Agentic AI solutions & intelligent automations',
    badge: 'Next-Gen Workflows',
    heading: 'Automate Real Tasks with Agentic AI',
    copy: 'Harness autonomous AI agents, smart prompt templates, and automated research workflows for modern teams.',
  },
  {
    id: 'job-portals',
    bg: '#fbbf3c',
    Icon: Briefcase,
    title: 'Smart Job Portals',
    desc: 'AI-powered job portals & smart job search engines',
    badge: 'AI Job Matching',
    heading: 'Discover High-Match Roles Faster',
    copy: 'Match your verified skills directly with curated Data Science, Analytics, and AI openings in top companies.',
  },
  {
    id: 'mentors',
    bg: '#6aa8f8',
    Icon: Users,
    title: 'Expert Mentors',
    desc: 'Direct mentor connections & expert guidance',
    badge: '1:1 Mentor Guidance',
    heading: 'Direct Access to 10+ Year Industry Leaders',
    copy: 'Receive actionable code reviews, domain insights, and career feedback directly from experienced mentors.',
  },
  {
    id: 'placement',
    bg: '#fb8a5c',
    Icon: Target,
    title: 'Placement Support',
    desc: 'Live sessions, interview preparation & placement support',
    badge: 'Career Readiness',
    heading: 'Live Sessions & Interview Readiness',
    copy: 'Prepare with mock interviews, resume checkpoints, and live placement drives tailored to hiring teams.',
  },
];

function FeatureSlideVisual({ slideId }) {
  if (slideId === 'videos') {
    return (
      <div className="aa-reg-flow aa-reg-visual">
        <div className="aa-reg-vis-head">
          <span className="aa-reg-vis-label">
            <BookOpen size={13} aria-hidden="true" />
            Python &amp; AI Module
          </span>
          <span className="aa-reg-y aa-reg-vis-val">78%</span>
        </div>
        <div className="aa-reg-vis-track" role="progressbar" aria-valuenow={78} aria-valuemin={0} aria-valuemax={100}>
          <div className="aa-reg-vis-fill aa-reg-vis-fill-sky" style={{ width: '78%' }} />
        </div>
        <div className="aa-reg-vis-foot">
          <span>14 of 18 lessons completed</span>
          <span className="aa-reg-g">In Progress</span>
        </div>
      </div>
    );
  }

  if (slideId === 'projects') {
    return (
      <div className="aa-reg-flow aa-reg-visual aa-reg-codebox">
        <div className="aa-reg-vis-head">
          <span className="aa-reg-vis-label">
            <Code2 size={13} aria-hidden="true" />
            churn_model.ipynb
          </span>
          <span className="aa-reg-g aa-reg-vis-tag">Executed</span>
        </div>
        <pre className="aa-reg-code">
          <code>
            {`model.fit(X_train, y_train)\nauc = roc_auc_score(y_test, preds)\n# Validation AUC: 0.94`}
          </code>
        </pre>
      </div>
    );
  }

  if (slideId === 'agentic-ai') {
    return (
      <div className="aa-reg-flow aa-reg-visual">
        <div className="aa-reg-flow-nodes">
          <u>Data Input</u>
          <span aria-hidden="true">→</span>
          <u>
            <span className="aa-reg-y">AI Agent</span>
          </u>
          <span aria-hidden="true">→</span>
          <u>
            <span className="aa-reg-g">Insights</span>
          </u>
        </div>
        <div className="aa-reg-vis-foot">
          <span className="aa-reg-vis-label">
            <Zap size={12} aria-hidden="true" />
            Auto-summarizing KPI reports
          </span>
          <span className="aa-reg-g">Live</span>
        </div>
      </div>
    );
  }

  if (slideId === 'job-portals') {
    return (
      <div className="aa-reg-flow aa-reg-visual">
        <div className="aa-reg-vis-head">
          <div>
            <div className="aa-reg-vis-title">Data &amp; AI Analyst</div>
            <div className="aa-reg-vis-sub">Bengaluru · Hybrid · ₹12–18 LPA</div>
          </div>
          <span className="aa-reg-match-badge">96% Match</span>
        </div>
        <div className="aa-reg-vis-foot">
          <span className="aa-reg-vis-label">
            <Sparkles size={12} aria-hidden="true" />
            Python · SQL · Power BI
          </span>
          <span className="aa-reg-g">Apply Ready</span>
        </div>
      </div>
    );
  }

  if (slideId === 'mentors') {
    return (
      <div className="aa-reg-flow aa-reg-visual">
        <div className="aa-reg-vis-head">
          <span className="aa-reg-vis-label">
            <MessageSquare size={13} aria-hidden="true" />
            Lead Mentor · 11+ Yrs
          </span>
          <span className="aa-reg-g">● Online</span>
        </div>
        <div className="aa-reg-chat-bubble">
          &ldquo;Great feature engineering! Let&apos;s tune the threshold before your mock review.&rdquo;
        </div>
      </div>
    );
  }

  return (
    <div className="aa-reg-flow aa-reg-visual">
      <div className="aa-reg-vis-head">
        <span className="aa-reg-vis-label">
          <Award size={13} aria-hidden="true" />
          Interview Readiness Score
        </span>
        <span className="aa-reg-y aa-reg-vis-val">92/100</span>
      </div>
      <div className="aa-reg-vis-track" role="progressbar" aria-valuenow={92} aria-valuemin={0} aria-valuemax={100}>
        <div className="aa-reg-vis-fill aa-reg-vis-fill-gold" style={{ width: '92%' }} />
      </div>
      <div className="aa-reg-vis-foot">
        <span className="aa-reg-vis-label">
          <CheckCircle2 size={12} aria-hidden="true" />
          Resume &amp; Mock Verified
        </span>
        <span className="aa-reg-g">Placement Ready</span>
      </div>
    </div>
  );
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_ALLOWED_PATTERN = /^[+]?[\d\s()-]+$/;
const OFFICIAL_FULL_LOGO_SRC = `${import.meta.env.BASE_URL}logos/analytics-avenue-full.png`;

const WORK_STATUS_OPTIONS = [
  { value: 'Student', label: 'Student', hint: 'Currently pursuing college or university studies' },
  { value: 'Working', label: 'Working', hint: 'Currently employed in an organization' },
  { value: 'Professional', label: 'Professional', hint: 'Experienced industry or domain practitioner' },
  { value: 'Unemployed', label: 'Unemployed', hint: 'Actively looking for career opportunities' },
  { value: 'Career Gap', label: 'Career Gap', hint: 'Returning after a break or transition period' },
];

function sanitizeRedirect(raw) {
  return typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !/^\/\\/.test(raw)
    ? raw
    : '';
}

function EyeSvg({ hidden }) {
  return hidden ? (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6 0-10-7-10-7a18.6 18.6 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A10.94 10.94 0 0 1 12 5c6 0 10 7 10 7a18.6 18.6 0 0 1-2.16 3.19" />
      <path d="m1 1 22 22" />
    </svg>
  );
}

export default function Register() {
  const { signUp, isAuthenticated, student } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();

  // Live Journey state (starts at step 5/9 — "Apply" — matching reference)
  const [step, setStep] = useState(4);
  const [isPlaying, setIsPlaying] = useState(true);
  const [trackOffset, setTrackOffset] = useState(0);
  const stepsContainerRef = useRef(null);
  const trackRef = useRef(null);

  // Feature Preview Slides state (cycles through all 6 feature cards every 4.5s)
  const [activeFeature, setActiveFeature] = useState(0);
  const [featurePaused, setFeaturePaused] = useState(false);
  const [featureLocked, setFeatureLocked] = useState(false);
  const featureRemainingMsRef = useRef(FEATURE_ROTATE_MS);
  const featureCycleStartRef = useRef(Date.now());

  // Registration form state
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    workStatus: '',
    collegeName: '',
    department: '',
    yearOfStudy: '',
    organizationName: '',
    designation: '',
    password: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Searchable Work Status dropdown state
  const [workStatusOpen, setWorkStatusOpen] = useState(false);
  const [workStatusSearch, setWorkStatusSearch] = useState('');
  const [workStatusHighlight, setWorkStatusHighlight] = useState(0);
  const workStatusDropdownRef = useRef(null);
  const workStatusSearchRef = useRef(null);

  const requestedRedirect = params.get('redirect') || params.get('next') || '';
  const fromLocation = location.state?.from
    ? `${location.state.from.pathname || ''}${location.state.from.search || ''}`
    : '';
  const safeRedirect = sanitizeRedirect(requestedRedirect) || sanitizeRedirect(fromLocation);
  const nextQuery = safeRedirect ? `?redirect=${encodeURIComponent(safeRedirect)}` : '';

  const updateTrackOffset = useCallback(() => {
    const container = stepsContainerRef.current;
    const track = trackRef.current;
    if (!container || !track) return;
    const maxScroll = Math.max(0, track.scrollWidth - container.clientWidth);
    const centered = Math.max(0, Math.min(step * 98 + 49 - container.clientWidth / 2, maxScroll));
    setTrackOffset(centered);
  }, [step]);

  useEffect(() => {
    if (!isPlaying) return undefined;
    const timer = setInterval(() => {
      setStep((prev) => (prev + 1) % JOURNEY_STEPS.length);
    }, 2000);
    return () => clearInterval(timer);
  }, [isPlaying]);

  useEffect(() => {
    if (featurePaused || featureLocked) return undefined;
    featureCycleStartRef.current = Date.now();
    const timer = setTimeout(() => {
      featureRemainingMsRef.current = FEATURE_ROTATE_MS;
      setActiveFeature((prev) => (prev + 1) % FEATURES.length);
    }, featureRemainingMsRef.current);
    return () => {
      clearTimeout(timer);
      const elapsed = Date.now() - featureCycleStartRef.current;
      featureRemainingMsRef.current = Math.max(200, featureRemainingMsRef.current - elapsed);
    };
  }, [activeFeature, featurePaused, featureLocked]);

  useLayoutEffect(() => {
    updateTrackOffset();
  }, [updateTrackOffset]);

  useEffect(() => {
    window.addEventListener('resize', updateTrackOffset);
    let observer;
    if (typeof ResizeObserver !== 'undefined' && stepsContainerRef.current) {
      observer = new ResizeObserver(updateTrackOffset);
      observer.observe(stepsContainerRef.current);
    }
    return () => {
      window.removeEventListener('resize', updateTrackOffset);
      observer?.disconnect();
    };
  }, [updateTrackOffset]);

  useEffect(() => {
    if (!workStatusOpen) return undefined;
    const handleOutside = (event) => {
      if (workStatusDropdownRef.current && !workStatusDropdownRef.current.contains(event.target)) {
        setWorkStatusOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    requestAnimationFrame(() => workStatusSearchRef.current?.focus());
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [workStatusOpen]);

  const filteredWorkStatuses = WORK_STATUS_OPTIONS.filter((opt) => {
    const q = workStatusSearch.trim().toLowerCase();
    if (!q) return true;
    return opt.label.toLowerCase().includes(q) || opt.hint.toLowerCase().includes(q);
  });

  if (isAuthenticated) {
    if (student?.role === 'admin' && !safeRedirect) return <Navigate to="/admin" replace />;
    return <Navigate to={safeRedirect || '/courses'} replace />;
  }

  const handleFieldChange = (name) => (event) => {
    const { value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => {
      const next = { ...prev, [name]: undefined };
      if (name === 'password' && prev.confirmPassword && form.confirmPassword === value) {
        next.confirmPassword = undefined;
      }
      if (name === 'confirmPassword' && value === form.password) {
        next.confirmPassword = undefined;
      }
      return next;
    });
    if (submitError) setSubmitError('');
  };

  const handleSelectWorkStatus = (statusValue) => {
    setForm((prev) => ({
      ...prev,
      workStatus: statusValue,
      ...(statusValue === 'Student'
        ? { organizationName: '', designation: '' }
        : statusValue === 'Working' || statusValue === 'Professional'
        ? { collegeName: '', department: '', yearOfStudy: '' }
        : {
            collegeName: '',
            department: '',
            yearOfStudy: '',
            organizationName: '',
            designation: '',
          }),
    }));
    setErrors((prev) => ({
      ...prev,
      workStatus: undefined,
      collegeName: undefined,
      department: undefined,
      yearOfStudy: undefined,
      organizationName: undefined,
      designation: undefined,
    }));
    setWorkStatusOpen(false);
    setWorkStatusSearch('');
    if (submitError) setSubmitError('');
  };

  const FIELD_ORDER = [
    ['firstName', 'reg-firstName'],
    ['lastName', 'reg-lastName'],
    ['email', 'reg-email'],
    ['phone', 'reg-phone'],
    ['workStatus', 'reg-workStatus-btn'],
    ['collegeName', 'reg-collegeName'],
    ['department', 'reg-department'],
    ['yearOfStudy', 'reg-yearOfStudy'],
    ['organizationName', 'reg-organizationName'],
    ['designation', 'reg-designation'],
    ['password', 'reg-password'],
    ['confirmPassword', 'reg-confirmPassword'],
  ];

  const focusFirstError = (errorMap) => {
    const match = FIELD_ORDER.find(([key]) => Boolean(errorMap?.[key]));
    if (!match) return;
    const el = document.getElementById(match[1]);
    if (el && typeof el.focus === 'function') {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }
  };

  const validate = () => {
    const next = {};
    const first = form.firstName.trim();
    const last = form.lastName.trim();
    const email = form.email.trim();
    const phone = form.phone.trim();

    if (!first) next.firstName = 'First name is required';
    else if (first.length > 40) next.firstName = 'First name must be 40 characters or fewer';

    if (!last) next.lastName = 'Last name is required';
    else if (last.length > 40) next.lastName = 'Last name must be 40 characters or fewer';

    if (!email) next.email = 'Email address is required';
    else if (!EMAIL_PATTERN.test(email)) next.email = 'Enter a valid email address';

    if (!phone) {
      next.phone = 'Phone number is required';
    } else {
      const digits = phone.replace(/\D/g, '');
      if (
        phone.length > 20 ||
        !PHONE_ALLOWED_PATTERN.test(phone) ||
        digits.length < 7 ||
        digits.length > 15
      ) {
        next.phone = 'Enter a valid phone number';
      }
    }

    if (!form.workStatus) {
      next.workStatus = 'Please select your work status';
    } else if (form.workStatus === 'Student') {
      if (!form.collegeName.trim()) next.collegeName = 'College name is required';
      if (!form.department.trim()) next.department = 'Department is required';
      if (!form.yearOfStudy.trim()) next.yearOfStudy = 'Year of study is required';
    } else if (form.workStatus === 'Working' || form.workStatus === 'Professional') {
      if (!form.organizationName.trim()) next.organizationName = 'Organization name is required';
      if (!form.designation.trim()) next.designation = 'Designation is required';
    }

    if (!form.password) next.password = 'Password is required';
    else if (form.password.length < 8) next.password = 'Password must be at least 8 characters';

    if (!form.confirmPassword) next.confirmPassword = 'Please confirm your password';
    else if (form.confirmPassword !== form.password) {
      next.confirmPassword = 'Passwords do not match';
    }

    setErrors(next);
    if (Object.keys(next).length > 0) {
      focusFirstError(next);
      return false;
    }
    return true;
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setSubmitError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      const payload = {
        ...form,
        collegeName: form.workStatus === 'Student' ? form.collegeName.trim() : '',
        department: form.workStatus === 'Student' ? form.department.trim() : '',
        yearOfStudy: form.workStatus === 'Student' ? form.yearOfStudy.trim() : '',
        organizationName:
          form.workStatus === 'Working' || form.workStatus === 'Professional'
            ? form.organizationName.trim()
            : '',
        designation:
          form.workStatus === 'Working' || form.workStatus === 'Professional'
            ? form.designation.trim()
            : '',
      };
      await signUp(payload);
      navigate(safeRedirect || '/courses', { replace: true });
    } catch (err) {
      const fieldErrors = err?.response?.data?.errors;
      if (fieldErrors && typeof fieldErrors === 'object') {
        setErrors((prev) => ({ ...prev, ...fieldErrors }));
        focusFirstError(fieldErrors);
      }
      setSubmitError(toErrorMessage(err, 'We could not create your account. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const passwordLen = form.password.length;
  const strengthWidth = `${Math.min(passwordLen / 12, 1) * 100}%`;
  const strengthBg = passwordLen < 8 ? '#f59e0b' : '#10b981';
  const currentFeature = FEATURES[activeFeature] || FEATURES[0];

  const handleFeatureCardClick = (idx) => {
    featureRemainingMsRef.current = FEATURE_ROTATE_MS;
    setActiveFeature(idx);
    setFeatureLocked(true);
  };

  return (
    <div className="aa-reg-page">
      <aside className="aa-reg-aside">
        <div className="aa-reg-row">
          <Link to="/" className="aa-reg-logo" aria-label="Analytics Avenue — Home">
            <img
              src={OFFICIAL_FULL_LOGO_SRC}
              alt="Analytics Avenue — Building Smarter Teams with AI and L&D"
              className="aa-reg-logo-img"
            />
          </Link>
          <div className="aa-reg-pill">
            <span className="aa-reg-g">●</span> Live • 2,400+ Active Learners
          </div>
        </div>

        <div className="aa-reg-tag">✨ ANALYTICS 360</div>
        <h1>
          ANALYTICS 360 –{' '}
          <span className="aa-reg-y">
            Everything Your
            <br />
            Career Needs. All in One LMS!
          </span>
        </h1>
        <p className="aa-reg-sub">
          AI-powered resources, videos, agentic AI automations, smart job portals and search engines,
          expert mentors, placement connects and live sessions.
        </p>

        <div
          onMouseEnter={() => setFeaturePaused(true)}
          onMouseLeave={() => setFeaturePaused(false)}
        >
          <div className="aa-reg-grid" role="tablist" aria-label="LMS Platform Features">
            {FEATURES.map((item, idx) => {
              const Icon = item.Icon;
              const isActive = idx === activeFeature;
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  key={item.id}
                  onClick={() => handleFeatureCardClick(idx)}
                  className={`aa-reg-c ${isActive ? 'is-active' : ''}`}
                >
                  <i style={{ background: item.bg }} aria-hidden="true">
                    <Icon size={15} strokeWidth={2.2} />
                  </i>
                  <div>
                    <b>{item.title}</b>
                    <span>{item.desc}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="aa-reg-box aa-reg-ai" role="tabpanel" aria-label={currentFeature.title}>
            <i
              key={`bar-${activeFeature}-${featureLocked ? 'locked' : 'auto'}`}
              className={`aa-reg-top ${featureLocked ? 'is-locked' : 'is-animating'} ${
                featurePaused ? 'is-paused' : ''
              }`}
              aria-hidden="true"
            />
            <div key={currentFeature.id} className="aa-reg-slide">
              <div className="aa-reg-slide-copy">
                <small className="aa-reg-t">{currentFeature.badge}</small>
                <h3>{currentFeature.heading}</h3>
                <p>{currentFeature.copy}</p>
              </div>
              <FeatureSlideVisual slideId={currentFeature.id} />
            </div>
          </div>
        </div>

        <div className="aa-reg-row aa-reg-j">
          <div>
            <h3>
              Your Live Journey to Getting Hired{' '}
              <span className="aa-reg-chip">Step {step + 1} of 9</span>
            </h3>
            <p className="aa-reg-mut">
              Watch how learners move from enrollment to high-impact job offers.
            </p>
          </div>
          <div className="aa-reg-act">
            <span className="aa-reg-boost">↗ Job Success Boost: {JOURNEY_BOOSTS[step]}%</span>
            <button
              type="button"
              className="aa-reg-btn"
              onClick={() => setIsPlaying((prev) => !prev)}
            >
              {isPlaying ? '❚❚ Pause Live Journey' : '▶ Play Live Journey'}
            </button>
          </div>
        </div>

        <div className="aa-reg-box aa-reg-steps" ref={stepsContainerRef}>
          <div
            className="aa-reg-track"
            ref={trackRef}
            style={{ transform: `translateX(${-trackOffset}px)` }}
          >
            {JOURNEY_STEPS.map((label, idx) => {
              const statusClass = idx < step ? 'd' : idx === step ? 'n' : '';
              return (
                <div className={`aa-reg-s ${statusClass}`.trim()} key={label}>
                  <i>{idx < step ? '✓' : idx + 1}</i>
                  {label}
                </div>
              );
            })}
          </div>
        </div>

        <div className="aa-reg-box">
          <div className="aa-reg-row">
            <div>
              <h3 style={{ fontSize: '14px' }}>🎥 Live Mentor Connect</h3>
              <p className="aa-reg-mut">
                1:1 sessions with 15+ yr data experts for code reviews &amp; mock interviews.
              </p>
            </div>
            <div style={{ fontSize: '12px' }}>
              Job Success Rate{' '}
              <span className="aa-reg-y">
                <b>77%</b>
              </span>
            </div>
          </div>
        </div>
      </aside>

      <main className="aa-reg-main">
        <div className="aa-reg-main-top">
          <Link to="/" className="aa-reg-main-brand" aria-label="Analytics Avenue — Home">
            <img
              src={OFFICIAL_FULL_LOGO_SRC}
              alt="Analytics Avenue — Building Smarter Teams with AI and L&D"
              className="aa-reg-main-logo"
            />
          </Link>
          <Link className="aa-reg-back" to="/">
            ← &nbsp;Back to home
          </Link>
        </div>

        <form className="aa-reg-form" onSubmit={onSubmit} noValidate>
          <h2>Create your account</h2>
          <p className="aa-reg-lead">Join and start learning in under a minute.</p>
          <p className="aa-reg-req-note">
            All fields marked <span className="aa-reg-req">*</span> are required.
          </p>

          {submitError && (
            <div className="aa-reg-alert" role="alert">
              {submitError}
            </div>
          )}

          <div className="aa-reg-two">
            <div className="aa-reg-f">
              <label htmlFor="reg-firstName">
                First name <span className="aa-reg-req" aria-hidden="true">*</span>
              </label>
              <div className={`aa-reg-in ${errors.firstName ? 'is-error' : ''}`}>
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1" />
                </svg>
                <input
                  id="reg-firstName"
                  name="firstName"
                  type="text"
                  autoComplete="given-name"
                  placeholder="Jane"
                  value={form.firstName}
                  onChange={handleFieldChange('firstName')}
                  aria-invalid={Boolean(errors.firstName)}
                  required
                />
              </div>
              {errors.firstName && <p className="aa-reg-err">{errors.firstName}</p>}
            </div>

            <div className="aa-reg-f">
              <label htmlFor="reg-lastName">
                Last name <span className="aa-reg-req" aria-hidden="true">*</span>
              </label>
              <div className={`aa-reg-in ${errors.lastName ? 'is-error' : ''}`}>
                <input
                  id="reg-lastName"
                  name="lastName"
                  type="text"
                  autoComplete="family-name"
                  placeholder="Doe"
                  value={form.lastName}
                  onChange={handleFieldChange('lastName')}
                  aria-invalid={Boolean(errors.lastName)}
                  required
                />
              </div>
              {errors.lastName && <p className="aa-reg-err">{errors.lastName}</p>}
            </div>
          </div>

          <div className="aa-reg-f">
            <label htmlFor="reg-email">
              Email address <span className="aa-reg-req" aria-hidden="true">*</span>
            </label>
            <div className={`aa-reg-in ${errors.email ? 'is-error' : ''}`}>
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="m3 7 9 6 9-6" />
              </svg>
              <input
                id="reg-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={form.email}
                onChange={handleFieldChange('email')}
                aria-invalid={Boolean(errors.email)}
                required
              />
            </div>
            {errors.email && <p className="aa-reg-err">{errors.email}</p>}
          </div>

          <div className="aa-reg-f">
            <label htmlFor="reg-phone">
              Phone number <span className="aa-reg-req" aria-hidden="true">*</span>
            </label>
            <div className={`aa-reg-in ${errors.phone ? 'is-error' : ''}`}>
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
              </svg>
              <input
                id="reg-phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                value={form.phone}
                onChange={handleFieldChange('phone')}
                aria-invalid={Boolean(errors.phone)}
                required
              />
            </div>
            {errors.phone && <p className="aa-reg-err">{errors.phone}</p>}
          </div>
          <p className="aa-reg-hint">So our team can reach you about your enrolment.</p>

          {/* Searchable Work Status Dropdown */}
          <div className="aa-reg-f" ref={workStatusDropdownRef}>
            <label htmlFor="reg-workStatus-btn">
              Work Status <span className="aa-reg-req" aria-hidden="true">*</span>
            </label>
            <div className="aa-reg-select-wrap">
              <button
                id="reg-workStatus-btn"
                type="button"
                aria-haspopup="listbox"
                aria-expanded={workStatusOpen}
                aria-required="true"
                aria-invalid={Boolean(errors.workStatus)}
                onClick={() => {
                  setWorkStatusOpen((prev) => !prev);
                  setWorkStatusHighlight(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setWorkStatusOpen(true);
                  } else if (e.key === 'Escape') {
                    setWorkStatusOpen(false);
                  }
                }}
                className={`aa-reg-select-trigger ${errors.workStatus ? 'is-error' : ''} ${
                  form.workStatus ? 'has-value' : ''
                }`}
              >
                <span className="aa-reg-select-left">
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="2" y="7" width="20" height="14" rx="2" />
                    <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
                  </svg>
                  <span className="aa-reg-select-text">
                    {form.workStatus || 'Select work status (Student, Working, Professional...)'}
                  </span>
                </span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`aa-reg-select-chevron ${workStatusOpen ? 'is-open' : ''}`}
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>

              {workStatusOpen && (
                <div className="aa-reg-dropdown" role="dialog" aria-label="Search work status">
                  <div className="aa-reg-dropdown-search">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="8" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                    <input
                      ref={workStatusSearchRef}
                      type="text"
                      value={workStatusSearch}
                      onChange={(e) => {
                        setWorkStatusSearch(e.target.value);
                        setWorkStatusHighlight(0);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setWorkStatusHighlight((i) =>
                            Math.min(Math.max(0, filteredWorkStatuses.length - 1), i + 1)
                          );
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setWorkStatusHighlight((i) => Math.max(0, i - 1));
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          const picked = filteredWorkStatuses[workStatusHighlight];
                          if (picked) handleSelectWorkStatus(picked.value);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setWorkStatusOpen(false);
                        }
                      }}
                      placeholder="Search status..."
                      aria-label="Search work status options"
                    />
                    {workStatusSearch && (
                      <button
                        type="button"
                        onClick={() => setWorkStatusSearch('')}
                        aria-label="Clear search"
                        className="aa-reg-dropdown-clear"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <ul role="listbox" aria-label="Work Status options" className="aa-reg-dropdown-list">
                    {filteredWorkStatuses.length === 0 ? (
                      <li className="aa-reg-dropdown-empty">No matching status</li>
                    ) : (
                      filteredWorkStatuses.map((opt, idx) => {
                        const selected = form.workStatus === opt.value;
                        const active = idx === workStatusHighlight;
                        return (
                          <li key={opt.value} role="option" aria-selected={selected}>
                            <button
                              type="button"
                              onClick={() => handleSelectWorkStatus(opt.value)}
                              onMouseEnter={() => setWorkStatusHighlight(idx)}
                              className={`aa-reg-dropdown-item ${selected ? 'is-selected' : ''} ${
                                active ? 'is-active' : ''
                              }`}
                            >
                              <div>
                                <div className="aa-reg-dropdown-title">{opt.label}</div>
                                <div className="aa-reg-dropdown-hint">{opt.hint}</div>
                              </div>
                              {selected && (
                                <span className="aa-reg-dropdown-check" aria-hidden="true">
                                  ✓
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              )}
            </div>
            {errors.workStatus && <p className="aa-reg-err">{errors.workStatus}</p>}
          </div>

          {/* Conditional Fields: Student */}
          {form.workStatus === 'Student' && (
            <div className="aa-reg-conditional">
              <div className="aa-reg-f">
                <label htmlFor="reg-collegeName">
                  College Name <span className="aa-reg-req" aria-hidden="true">*</span>
                </label>
                <div className={`aa-reg-in ${errors.collegeName ? 'is-error' : ''}`}>
                  <input
                    id="reg-collegeName"
                    name="collegeName"
                    type="text"
                    placeholder="Enter your college or university name"
                    value={form.collegeName}
                    onChange={handleFieldChange('collegeName')}
                    aria-invalid={Boolean(errors.collegeName)}
                    required
                  />
                </div>
                {errors.collegeName && <p className="aa-reg-err">{errors.collegeName}</p>}
              </div>

              <div className="aa-reg-two">
                <div className="aa-reg-f">
                  <label htmlFor="reg-department">
                    Department <span className="aa-reg-req" aria-hidden="true">*</span>
                  </label>
                  <div className={`aa-reg-in ${errors.department ? 'is-error' : ''}`}>
                    <input
                      id="reg-department"
                      name="department"
                      type="text"
                      placeholder="e.g. CSE, IT, Commerce"
                      value={form.department}
                      onChange={handleFieldChange('department')}
                      aria-invalid={Boolean(errors.department)}
                      required
                    />
                  </div>
                  {errors.department && <p className="aa-reg-err">{errors.department}</p>}
                </div>

                <div className="aa-reg-f">
                  <label htmlFor="reg-yearOfStudy">
                    Year of Study <span className="aa-reg-req" aria-hidden="true">*</span>
                  </label>
                  <div className={`aa-reg-in ${errors.yearOfStudy ? 'is-error' : ''}`}>
                    <input
                      id="reg-yearOfStudy"
                      name="yearOfStudy"
                      type="text"
                      placeholder="e.g. 3rd Year / Final Year"
                      value={form.yearOfStudy}
                      onChange={handleFieldChange('yearOfStudy')}
                      aria-invalid={Boolean(errors.yearOfStudy)}
                      required
                    />
                  </div>
                  {errors.yearOfStudy && <p className="aa-reg-err">{errors.yearOfStudy}</p>}
                </div>
              </div>
            </div>
          )}

          {/* Conditional Fields: Working or Professional */}
          {(form.workStatus === 'Working' || form.workStatus === 'Professional') && (
            <div className="aa-reg-conditional">
              <div className="aa-reg-two">
                <div className="aa-reg-f">
                  <label htmlFor="reg-organizationName">
                    Organization Name <span className="aa-reg-req" aria-hidden="true">*</span>
                  </label>
                  <div className={`aa-reg-in ${errors.organizationName ? 'is-error' : ''}`}>
                    <input
                      id="reg-organizationName"
                      name="organizationName"
                      type="text"
                      placeholder="Enter company or organization"
                      value={form.organizationName}
                      onChange={handleFieldChange('organizationName')}
                      aria-invalid={Boolean(errors.organizationName)}
                      required
                    />
                  </div>
                  {errors.organizationName && <p className="aa-reg-err">{errors.organizationName}</p>}
                </div>

                <div className="aa-reg-f">
                  <label htmlFor="reg-designation">
                    Designation <span className="aa-reg-req" aria-hidden="true">*</span>
                  </label>
                  <div className={`aa-reg-in ${errors.designation ? 'is-error' : ''}`}>
                    <input
                      id="reg-designation"
                      name="designation"
                      type="text"
                      placeholder="e.g. Data Analyst, Engineer"
                      value={form.designation}
                      onChange={handleFieldChange('designation')}
                      aria-invalid={Boolean(errors.designation)}
                      required
                    />
                  </div>
                  {errors.designation && <p className="aa-reg-err">{errors.designation}</p>}
                </div>
              </div>
            </div>
          )}

          <div className="aa-reg-f">
            <label htmlFor="reg-password">
              Password <span className="aa-reg-req" aria-hidden="true">*</span>{' '}
              <span className="aa-reg-r">Use 8+ characters</span>
            </label>
            <div className={`aa-reg-in ${errors.password ? 'is-error' : ''}`}>
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="5" y="11" width="14" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
              <input
                id="reg-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                minLength={8}
                value={form.password}
                onChange={handleFieldChange('password')}
                aria-invalid={Boolean(errors.password)}
                required
              />
              <button
                type="button"
                className="aa-reg-eye"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                <EyeSvg hidden={!showPassword} />
              </button>
            </div>
            {errors.password && <p className="aa-reg-err">{errors.password}</p>}
          </div>

          <div className="aa-reg-bar">
            <i style={{ width: strengthWidth, background: strengthBg }} />
          </div>

          <div className="aa-reg-f">
            <label htmlFor="reg-confirmPassword">
              Confirm password <span className="aa-reg-req" aria-hidden="true">*</span>
            </label>
            <div className={`aa-reg-in ${errors.confirmPassword ? 'is-error' : ''}`}>
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="5" y="11" width="14" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
              <input
                id="reg-confirmPassword"
                name="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Re-enter your password"
                value={form.confirmPassword}
                onChange={handleFieldChange('confirmPassword')}
                aria-invalid={Boolean(errors.confirmPassword)}
                required
              />
              <button
                type="button"
                className="aa-reg-eye"
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                onClick={() => setShowConfirmPassword((prev) => !prev)}
              >
                <EyeSvg hidden={!showConfirmPassword} />
              </button>
            </div>
            {errors.confirmPassword && <p className="aa-reg-err">{errors.confirmPassword}</p>}
          </div>

          <button type="submit" className="aa-reg-go" disabled={submitting}>
            {submitting ? (
              <>
                <span className="aa-reg-spinner" aria-hidden="true" />
                Creating account…
              </>
            ) : (
              'Create account'
            )}
          </button>

          <p className="aa-reg-lead" style={{ textAlign: 'center' }}>
            Already have an account?{' '}
            <Link to={`/login${nextQuery}`} className="aa-reg-signin-link">
              Sign in
            </Link>
          </p>
        </form>
      </main>
    </div>
  );
}
