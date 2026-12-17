'use client';

// SRS-407.6: the page the verification email links to. It verifies as soon as
// it opens and, when the server opens a session, signs the resident straight in.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import AuthCard from '../components/AuthCard';
import Button, { buttonClasses } from '../components/ui/Button';
import { pathAfterSignIn } from '../../lib/setup';

type Status = 'checking' | 'signing-in' | 'verified' | 'expired' | 'error';

const COPY: Record<Status, { title: string; subtitle: string }> = {
  checking: { title: 'Verifying your email…', subtitle: 'This only takes a moment.' },
  'signing-in': { title: 'You’re all set', subtitle: 'Your email is verified. Taking you to Civic Radar…' },
  verified: { title: 'Your email is verified', subtitle: 'Sign in to start using Civic Radar.' },
  expired: {
    title: 'This link has expired',
    subtitle: 'Each link works once, for 30 minutes. Sign in and we’ll offer to send you a new one.',
  },
  error: { title: 'Something went wrong', subtitle: 'We couldn’t verify your email just now. Please try again.' },
};

export default function VerifyEmailPage() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>('checking');
  // The link works once. React runs effects twice in development, and a second
  // request would use up the link and show "expired" over the success.
  const started = useRef(false);

  const verify = useCallback(async () => {
    const token = window.location.hash.slice(1);
    if (!token) return setStatus('expired');
    setStatus('checking');
    try {
      const response = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      if (response.status === 410 || response.status === 400) {
        window.history.replaceState(null, '', window.location.pathname);
        return setStatus('expired');
      }
      if (!response.ok) return setStatus('error');
      window.history.replaceState(null, '', window.location.pathname);
      const { accessToken } = (await response.json()) as { accessToken?: string | null };
      if (!accessToken) return setStatus('verified');
      setStatus('signing-in');
      localStorage.setItem('access_token', accessToken);
      router.replace(await pathAfterSignIn(accessToken));
    } catch {
      setStatus('error');
    }
  }, [router]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void verify();
  }, [verify]);

  const { title, subtitle } = COPY[status];
  return (
    <AuthCard title={title} subtitle={subtitle} story="still">
      <div className="mt-7 space-y-4" aria-live="polite">
        {(status === 'verified' || status === 'expired') && (
          <Link className={buttonClasses({ fullWidth: true })} href="/login">Sign in</Link>
        )}
        {status === 'error' && <Button fullWidth onClick={verify}>Try again</Button>}
      </div>
    </AuthCard>
  );
}
