'use client';

import { useState } from 'react';
import Button from './ui/Button';
import Alert from './ui/Alert';

export default function VerificationRequest(props: { email: string } | { token: string }) {
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  async function requestLink() {
    setStatus('sending');
    try {
      const response = await fetch('/api/auth/verify-email', {
        method: 'PUT',
        ...('token' in props
          ? { headers: { Authorization: `Bearer ${props.token}` } }
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: props.email }) }),
      });
      setStatus(response.ok ? 'sent' : 'error');
    } catch {
      setStatus('error');
    }
  }
  return (
    <div className="mt-3 space-y-3">
      <Button type="button" variant="secondary" disabled={status === 'sending'} onClick={requestLink}>
        {status === 'sending' ? 'Sending…' : 'email' in props ? 'Send the email again' : 'Send me the link'}
      </Button>
      {status === 'sent' && (
        <Alert tone="success" role="status">Sent. Look for the newest email from Civic Radar, including in your spam folder.</Alert>
      )}
      {status === 'error' && (
        <Alert tone="error" role="alert">We couldn’t send it just now. Wait a minute and try again.</Alert>
      )}
    </div>
  );
}
