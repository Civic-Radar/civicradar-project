import { emailCard } from './emailTemplate';
import type { User } from '@supabase/supabase-js';

// Only server-managed app metadata counts. Legacy accounts were auto-confirmed.
export function verifiedAddress(user: User): string | null {
  return user.email && user.app_metadata?.verified_email === user.email ? user.email : null;
}

export function needsSignupVerification(user: User): boolean {
  return user.app_metadata?.requires_email_verification === true && !verifiedAddress(user);
}

export function verificationEmail(link: string) {
  return {
    subject: 'Verify your Civic Radar email',
    html: emailCard({
      title: 'Verify your email',
      description: 'Tap the button below to confirm this is your email. You’ll be signed in to Civic Radar right away.',
      link,
      action: 'Verify my email',
      hint: 'This link works once, for 30 minutes.',
    }),
    text: `Open this link to confirm your email and sign in to Civic Radar. It works once, for 30 minutes:\n\n${link}\n\nDidn't sign up for Civic Radar? You can ignore this email.`,
  };
}
