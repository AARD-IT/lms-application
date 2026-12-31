import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Lock, Mail } from 'lucide-react';
import AuthLayout from '../components/layout/AuthLayout.jsx';
import Button from '../components/common/Button.jsx';
import Checkbox from '../components/common/Checkbox.jsx';
import Input from '../components/common/Input.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { toErrorMessage } from '../api/client.js';

const points = [
  'Pick up any lesson exactly where you stopped',
  'Track completion across every enrolled course',
  'Earn a certificate when a course is finished',
];

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Login() {
  const { signIn, isAuthenticated, student } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();

  const [form, setForm] = useState(() => ({
    email: typeof location.state?.registeredEmail === 'string' ? location.state.registeredEmail : '',
    password: '',
    remember: true,
  }));
  const [errors, setErrors] = useState({});
  const [successMessage, setSuccessMessage] = useState(() => {
    if (typeof location.state?.registrationSuccess === 'string' && location.state.registrationSuccess) {
      return location.state.registrationSuccess;
    }
    if (params.get('registered') === '1') {
      return 'Account created successfully! Sign in with your email and password.';
    }
    return '';
  });
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /**
   * Where to land after signing in, in order of preference: an explicit safe
   * ?redirect= or ?next= query param, the page a ProtectedRoute bounced the
   * student away from, or the dashboard. Restricted to safe internal LMS paths.
   */
  const sanitizeRedirect = (raw) =>
    typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !/^\/\\/.test(raw)
      ? raw
      : '';

  const fromLocation = location.state?.from
    ? `${location.state.from.pathname || ''}${location.state.from.search || ''}`
    : '';
  const requestedRedirect = params.get('redirect') || params.get('next') || '';
  const safeRedirect = sanitizeRedirect(requestedRedirect) || sanitizeRedirect(fromLocation);
  const destination = safeRedirect || '/dashboard';

  // Passed along when switching to the sign-up form.
  const nextQuery = safeRedirect ? `?redirect=${encodeURIComponent(safeRedirect)}` : '';

  // Staff land in the admin panel; learners land on their requested destination or dashboard.
  const landingFor = (user) => {
    if (user?.role === 'admin' && destination === '/dashboard') return '/admin';
    return destination;
  };

  // Send an already-signed-in student straight through.
  if (isAuthenticated) {
    return <Navigate to={landingFor(student)} replace />;
  }

  // Check if user was logged out due to logging in on another device
  useEffect(() => {
    try {
      const storedMsg = sessionStorage.getItem('lms.session_terminated_message');
      if (storedMsg) {
        setSubmitError(storedMsg);
        sessionStorage.removeItem('lms.session_terminated_message');
        return;
      }
    } catch {
      // ignore in restricted environments
    }

    if (params.get('reason') === 'session_terminated') {
      setSubmitError('You have been logged out because your account was logged in on another device.');
    }
  }, [params]);

  const setField = (name) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const validate = () => {
    const next = {};
    if (!form.email.trim()) next.email = 'Enter your email address';
    else if (!emailPattern.test(form.email)) next.email = 'Enter a valid email address';
    if (!form.password) next.password = 'Enter your password';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setSubmitError('');
    setSuccessMessage('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      const signedIn = await signIn(form);
      navigate(landingFor(signedIn), { replace: true });
    } catch (err) {
      setSubmitError(toErrorMessage(err, 'We could not sign you in. Check your details and try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to continue your learning journey."
      points={points}
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link to={`/register${nextQuery}`} className="font-semibold text-primary-700 hover:text-primary-800">
            Create account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {successMessage && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{submitError}</span>
          </div>
        )}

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
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          icon={Lock}
          value={form.password}
          onChange={setField('password')}
          error={errors.password}
          required
        />

        <div className="flex items-center justify-between gap-4">
          <Checkbox label="Remember me" checked={form.remember} onChange={setField('remember')} />
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-primary-700 hover:text-primary-800"
          >
            Forgot password?
          </Link>
        </div>

        <Button type="submit" size="lg" fullWidth loading={submitting}>
          {submitting ? 'Signing in…' : 'Sign In'}
          {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        </Button>
      </form>

      {/*
        The backend exposes no OAuth provider, so no Google button is shown
        here — adding one that cannot complete a sign-in would be misleading.
        Wire it up alongside /api/auth/google when that route exists.
      */}
    </AuthLayout>
  );
}
