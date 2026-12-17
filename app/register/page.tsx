'use client';

import VerificationRequest from '../components/VerificationRequest';
import Link from 'next/link';
import { useState } from 'react';
import AuthCard, { inputClass, primaryButtonClass } from '../components/AuthCard';
import { alertClasses } from '../components/ui/Alert';
import { sendAuthRequest } from '../../lib/authForm';

export default function RegisterPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [createdEmail, setCreatedEmail] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    setCreatedEmail('');

    // Issue #529: whatever goes wrong, the button is enabled again (finally)
    // and an error message is shown instead of nothing happening.
    try {
      const reply = await sendAuthRequest('/api/auth/register', { email, password }, 'Registration failed.');
      if (!reply.ok) {
        setMessage(reply.message);
        return;
      }
      setCreatedEmail(email);
      setMessage((reply.data as { verificationSent?: boolean }).verificationSent
        ? ''
        : 'Your account is ready, but we couldn’t send the email just now. Wait a minute, then tap Send the email again.');
    } finally {
      setLoading(false);
    }
  }

  if (createdEmail) {
    return (
      <AuthCard title="Check your email" subtitle="We sent a link to:" story="still">
        <p className="mt-2 break-all text-xl font-semibold text-fg">{createdEmail}</p>
        {message ? (
          <p role="alert" className={alertClasses('error', 'mt-5')}>{message}</p>
        ) : (
          <p role="status" className="mt-5 text-base text-fg">
            Open the email from Civic Radar and tap <strong>Verify my email</strong>. You’ll be signed in right away.
          </p>
        )}
        <p className="mt-6 text-sm text-fg-muted">Didn’t get it? Check your spam or junk folder, or:</p>
        <VerificationRequest email={createdEmail} />
        <p className="mt-6 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <button type="button" onClick={() => { setCreatedEmail(''); setMessage(''); }} className="font-semibold text-accent-soft hover:underline">
            Wrong address? Start over
          </button>
          <Link href="/login" className="font-semibold text-accent-soft hover:underline">Already verified? Sign in</Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Create your account"
      subtitle="Follow the towns and topics you care about. We’ll email you a link to confirm your address."
      story="still"
    >
      <form onSubmit={handleSubmit} className="mt-7 space-y-5">
        <label className="flex flex-col gap-2 text-sm font-semibold text-fg-soft">
          Email
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoComplete="email"
            className={inputClass}
            placeholder="you@example.com"
          />
        </label>

        <label className="flex flex-col gap-2 text-sm font-semibold text-fg-soft">
          Password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            autoComplete="new-password"
            className={inputClass}
            placeholder="••••••••"
          />
        </label>

        <button type="submit" disabled={loading} className={primaryButtonClass}>
          {loading ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      {message && <p role="alert" className={alertClasses('error', 'mt-4')}>{message}</p>}

      <p className="mt-6 flex flex-wrap items-center gap-1 text-sm text-fg-muted">
        Already have an account?{' '}
        <Link href="/login" className="font-semibold text-accent hover:underline">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}