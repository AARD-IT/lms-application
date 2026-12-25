import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, Lock, Mail, Phone, User } from 'lucide-react';
import Button from '../components/common/Button.jsx';
import Checkbox from '../components/common/Checkbox.jsx';
import Input from '../components/common/Input.jsx';
import { LOGO_FULL_SRC, LOGO_NAME } from '../components/common/Logo.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { toErrorMessage } from '../api/client.js';

const HIGHLIGHTS = [
  { emoji: '🎓', text: 'Industry-oriented videos, learning materials & resources' },
  { emoji: '💻', text: 'Hands-on notebooks, real-time projects & practical assignments' },
  { emoji: '🤖', text: 'AI tools, Agentic AI solutions & intelligent automations' },
  { emoji: '🌐', text: 'AI-powered job portals & smart job search engines' },
  { emoji: '👨‍🏫', text: 'Direct mentor connections & expert guidance' },
  { emoji: '🎯', text: 'Live sessions, interview preparation & placement support' },
];

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const initialForm = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  password: '',
  confirmPassword: '',
  terms: false,
};

export default function Register() {
  const { signUp, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [form, setForm] = useState(initialForm);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /**
   * Where to land after signing up. Set by links that need the student back
   * where they started — a course page's "Enrol Now" sends
   * ?next=/courses/<id>/enrol so the account gets created and checkout
   * continues. Restricted to in-app paths so the parameter cannot be used
   * to bounce someone off-site.
   */
  const sanitizeRedirect = (raw) =>
    typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !/^\/\\/.test(raw)
      ? raw
      : '';

  const requestedRedirect = params.get('redirect') || params.get('next') || '';
  const safeRedirect = sanitizeRedirect(requestedRedirect);
  const destination = safeRedirect || '/dashboard';

  // Passed along when switching to the sign-in form.
  const nextQuery = safeRedirect ? `?redirect=${encodeURIComponent(safeRedirect)}` : '';

  if (isAuthenticated) return <Navigate to={destination} replace />;

  const setField = (name) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const validate = () => {
    const next = {};
    if (!form.firstName.trim()) next.firstName = 'Enter your first name';
    if (!form.lastName.trim()) next.lastName = 'Enter your last name';
    if (!form.email.trim()) next.email = 'Enter your email address';
    else if (!emailPattern.test(form.email)) next.email = 'Enter a valid email address';
    if (form.phone && !/^[+\d][\d\s-]{6,19}$/.test(form.phone.trim())) next.phone = 'Enter a valid phone number';
    if (!form.password) next.password = 'Choose a password';
    else if (form.password.length < 8) next.password = 'Use at least 8 characters';
    if (form.confirmPassword !== form.password) next.confirmPassword = 'Passwords do not match';
    if (!form.terms) next.terms = 'Please accept the terms to continue';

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
      navigate(destination, { replace: true });
    } catch (err) {
      setSubmitError(toErrorMessage(err, 'We could not create your account. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col font-sans min-[900px]:grid min-[900px]:grid-cols-[57fr_43fr]">
      {/* Left panel (~57% on >=900px, stacked first below 900px) */}
      <aside
        className="relative flex flex-col justify-between px-6 py-8 text-left text-white sm:px-10 min-[900px]:px-[54px] min-[900px]:py-[36px]"
        style={{ background: 'linear-gradient(135deg, #1E34B0 0%, #2449E5 100%)' }}
      >
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-15" aria-hidden="true" />
        <div
          className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-white/10 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-white/10 blur-3xl"
          aria-hidden="true"
        />

        <div className="relative flex flex-1 flex-col justify-center">
          <div>
            <Link
              to="/"
              aria-label={`${LOGO_NAME} — home`}
              className="inline-flex w-[210px] items-center justify-center rounded-xl bg-white px-4 py-2.5 shadow-sm"
            >
              <img src={LOGO_FULL_SRC} alt={LOGO_NAME} className="h-auto w-full object-contain" />
            </Link>
          </div>

          <h2 className="mt-4 text-[32px] font-bold leading-[1.12] tracking-tight text-white sm:text-[38px]">
            ANALYTICS 360 –
          </h2>
          <p className="mt-1 text-[20px] font-semibold leading-[1.25] text-[#FFC857] sm:text-[24px]">
            Everything Your Career Needs. All in One LMS!
          </p>
          <p className="mt-2.5 max-w-[650px] text-[15px] leading-[1.45] text-[#D5DBF5] sm:text-[16px]">
            AI-powered resources, videos, agentic AI automations, smart job portals and search engines, expert
            mentors, placement connects and live sessions.
          </p>

          <div className="my-3.5 h-px w-full bg-white/20" aria-hidden="true" />

          <p className="mb-3 text-[14.5px] italic leading-snug text-white/95">
            Outcome of 10+ years experienced Data experts knowledge and experience covering,
          </p>

          <ul className="flex flex-col gap-[8px]">
            {HIGHLIGHTS.map((item) => (
              <li
                key={item.text}
                className="flex items-center gap-3 rounded-[10px] bg-white/[0.06] px-3.5 py-2 text-[15px] leading-snug text-white"
              >
                <span className="shrink-0 text-base leading-none" aria-hidden="true">
                  {item.emoji}
                </span>
                <span>{item.text}</span>
              </li>
            ))}
          </ul>

          <div className="mt-4 rounded-[12px] bg-[#FFC857] px-4 py-3 text-[14.5px] font-bold italic leading-snug text-[#0B1547] shadow-sm">
            Not just another LMS. Analytics 360 – Everything Your Career Needs. One Powerful Platform.
          </div>
        </div>
      </aside>

      {/* Right form panel (~43% on >=900px) */}
      <div className="flex flex-col bg-white px-6 py-6 sm:px-10 min-[900px]:px-[55px] min-[900px]:py-[28px]">
        <div className="flex items-center justify-end">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-ink-500 transition hover:text-ink-900"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to home
          </Link>
        </div>

        <main className="flex flex-1 items-center justify-center py-2">
          <div className="w-full max-w-[460px]">
            <h1 className="text-[29px] font-bold leading-tight tracking-tight text-ink-900">
              Create your account
            </h1>
            <p className="mt-1 text-sm text-ink-600">Join and start learning in under a minute.</p>

            <form
              onSubmit={onSubmit}
              noValidate
              className="mt-4 space-y-3 [&_input.field-input]:rounded-[8px] [&_input.field-input]:py-2 [&_.field-label]:mb-1"
            >
              {submitError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {submitError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="First name"
                  name="firstName"
                  autoComplete="given-name"
                  placeholder="Jane"
                  icon={User}
                  value={form.firstName}
                  onChange={setField('firstName')}
                  error={errors.firstName}
                  required
                />
                <Input
                  label="Last name"
                  name="lastName"
                  autoComplete="family-name"
                  placeholder="Doe"
                  value={form.lastName}
                  onChange={setField('lastName')}
                  error={errors.lastName}
                  required
                />
              </div>

              <Input
                label="Email address"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@example.com"
                icon={Mail}
                value={form.email}
                onChange={setField('email')}
                error={errors.email}
                required
              />

              <Input
                label="Phone number (optional)"
                type="tel"
                name="phone"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                icon={Phone}
                value={form.phone}
                onChange={setField('phone')}
                error={errors.phone}
                hint="So our team can reach you about your enrolment."
              />

              <Input
                label="Password"
                type="password"
                name="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                icon={Lock}
                value={form.password}
                onChange={setField('password')}
                error={errors.password}
                hint="Use 8 or more characters."
                required
              />

              <Input
                label="Confirm password"
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                placeholder="Re-enter your password"
                icon={Lock}
                value={form.confirmPassword}
                onChange={setField('confirmPassword')}
                error={errors.confirmPassword}
                required
              />

              <Checkbox
                checked={form.terms}
                onChange={setField('terms')}
                error={errors.terms}
                label={
                  <>
                    I agree to the{' '}
                    <Link to="/#legal" className="font-medium text-primary-700 hover:text-primary-800">
                      Terms of Service
                    </Link>{' '}
                    and{' '}
                    <Link to="/#legal" className="font-medium text-primary-700 hover:text-primary-800">
                      Privacy Policy
                    </Link>
                    .
                  </>
                }
              />

              <Button
                type="submit"
                size="md"
                fullWidth
                loading={submitting}
                className="rounded-lg bg-[#2449E5] text-white hover:bg-[#1E3BB8] active:bg-[#18319C]"
              >
                {submitting ? 'Creating account…' : 'Create account'}
                {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
              </Button>
            </form>

            {/* No social sign-up button: the backend has no OAuth provider yet. */}
            <div className="mt-4 text-center text-sm text-ink-600">
              Already have an account?{' '}
              <Link to={`/login${nextQuery}`} className="font-semibold text-primary-700 hover:text-primary-800">
                Sign in
              </Link>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
