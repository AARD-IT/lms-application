import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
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

const FEATURES = [
  {
    bg: '#55b6f5',
    icon: '🎓',
    title: 'Videos & Materials',
    desc: 'Industry-oriented videos, learning materials & resources',
  },
  {
    bg: '#3ddc9b',
    icon: '💻',
    title: 'Hands-on Projects',
    desc: 'Hands-on notebooks, real-time projects & practical assignments',
  },
  {
    bg: '#b794f6',
    icon: '🤖',
    title: 'Agentic AI Tools',
    desc: 'AI tools, Agentic AI solutions & intelligent automations',
  },
  {
    bg: '#fbbf3c',
    icon: '🌐',
    title: 'Smart Job Portals',
    desc: 'AI-powered job portals & smart job search engines',
  },
  {
    bg: '#6aa8f8',
    icon: '👥',
    title: 'Expert Mentors',
    desc: 'Direct mentor connections & expert guidance',
  },
  {
    bg: '#fb8a5c',
    icon: '🎯',
    title: 'Placement Support',
    desc: 'Live sessions, interview preparation & placement support',
  },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_ALLOWED_PATTERN = /^[+]?[\d\s()-]+$/;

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

  // Registration form state
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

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

    if (phone) {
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

    if (!form.password) next.password = 'Password is required';
    else if (form.password.length < 8) next.password = 'Password must be at least 8 characters';

    if (!form.confirmPassword) next.confirmPassword = 'Please confirm your password';
    else if (form.confirmPassword !== form.password) {
      next.confirmPassword = 'Passwords do not match';
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setSubmitError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      await signUp(form);
      navigate(safeRedirect || '/courses', { replace: true });
    } catch (err) {
      const fieldErrors = err?.response?.data?.errors;
      if (fieldErrors && typeof fieldErrors === 'object') {
        setErrors((prev) => ({ ...prev, ...fieldErrors }));
      }
      setSubmitError(toErrorMessage(err, 'We could not create your account. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const passwordLen = form.password.length;
  const strengthWidth = `${Math.min(passwordLen / 12, 1) * 100}%`;
  const strengthBg = passwordLen < 8 ? '#f59e0b' : '#10b981';
  const topProgressWidth = `${((step + 1) / JOURNEY_STEPS.length) * 100}%`;

  return (
    <div className="aa-reg-page">
      <aside className="aa-reg-aside">
        <div className="aa-reg-row">
          <div className="aa-reg-logo">
            <i aria-hidden="true">≋</i>
            <div>
              Analytics <b className="aa-reg-bl">Avenue</b>
              <small>Building Smarter Teams with AI and L&amp;D</small>
            </div>
          </div>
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

        <div className="aa-reg-grid">
          {FEATURES.map((item) => (
            <div className="aa-reg-c" key={item.title}>
              <i style={{ background: item.bg }} aria-hidden="true">
                {item.icon}
              </i>
              <div>
                <b>{item.title}</b>
                <span>{item.desc}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="aa-reg-box aa-reg-ai">
          <i className="aa-reg-top" style={{ width: topProgressWidth }} aria-hidden="true" />
          <div>
            <small className="aa-reg-t">Next-Gen Workflows</small>
            <h3>Automate Real Tasks with Agentic AI</h3>
            <p>
              Harness autonomous AI agents, smart prompt templates, and automated research workflows
              for modern teams.
            </p>
          </div>
          <div className="aa-reg-flow">
            <u>Data Input</u>→
            <u>
              <span className="aa-reg-y">AI Agent</span>
            </u>
            →
            <u>
              <span className="aa-reg-g">Insights</span>
            </u>
            <div className="aa-reg-row">
              <span>⚡ Auto-summarizing KPI reports</span>
              <span className="aa-reg-g">Live</span>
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
        <Link className="aa-reg-back" to="/">
          ← &nbsp;Back to home
        </Link>

        <form className="aa-reg-form" onSubmit={onSubmit} noValidate>
          <h2>Create your account</h2>
          <p className="aa-reg-lead">Join and start learning in under a minute.</p>

          {submitError && (
            <div className="aa-reg-alert" role="alert">
              {submitError}
            </div>
          )}

          <div className="aa-reg-two">
            <div className="aa-reg-f">
              <label htmlFor="reg-firstName">First name</label>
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
              <label htmlFor="reg-lastName">Last name</label>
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
            <label htmlFor="reg-email">Email address</label>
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
              Phone number <span>(optional)</span>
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
              />
            </div>
            {errors.phone && <p className="aa-reg-err">{errors.phone}</p>}
          </div>
          <p className="aa-reg-hint">So our team can reach you about your enrolment.</p>

          <div className="aa-reg-f">
            <label htmlFor="reg-password">
              Password <span className="aa-reg-r">Use 8+ characters</span>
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
            <label htmlFor="reg-confirmPassword">Confirm password</label>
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
