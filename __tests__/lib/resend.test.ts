import { afterEach, describe, expect, it, vi } from 'vitest';
import { emailConfig, isSenderAddress } from '../../lib/resend';

// SRS-407.6, bug #1215: a sender Resend would reject never leaves the server.
describe('EMAIL_FROM format', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    'noreply@oncivicradar.org',
    'Civic Radar <noreply@oncivicradar.org>',
    '"Civic Radar" <noreply@oncivicradar.org>',
  ])('accepts %s', value => {
    expect(isSenderAddress(value)).toBe(true);
  });

  it.each([
    ['the brackets are missing', 'Civic Radar noreply@oncivicradar.org'],
    ['the whole value is quoted', '"Civic Radar <noreply@oncivicradar.org>"'],
    ['the closing bracket is missing', 'Civic Radar <noreply@oncivicradar.org'],
    ['there is no address', 'Civic Radar'],
    ['the address has no @', 'Civic Radar <noreply.oncivicradar.org>'],
  ])('rejects a sender when %s', (_, value) => {
    expect(isSenderAddress(value)).toBe(false);
  });

  it('turns email off and says why when EMAIL_FROM is malformed', () => {
    vi.stubEnv('RESEND_API_KEY', 'fake');
    vi.stubEnv('APP_URL', 'https://example.com');
    vi.stubEnv('EMAIL_FROM', 'Civic Radar noreply@oncivicradar.org');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(emailConfig()).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('EMAIL_FROM must look like'));
    expect(log.mock.calls[0][0]).not.toContain('noreply@oncivicradar.org');

    vi.stubEnv('EMAIL_FROM', 'Civic Radar <noreply@oncivicradar.org>');
    expect(emailConfig()).toEqual({
      key: 'fake', from: 'Civic Radar <noreply@oncivicradar.org>', origin: 'https://example.com',
    });
  });

  it('sends a pasted sender without the spaces around it', () => {
    vi.stubEnv('RESEND_API_KEY', 'fake');
    vi.stubEnv('APP_URL', 'https://example.com');
    vi.stubEnv('EMAIL_FROM', '  Civic Radar <noreply@oncivicradar.org> \n');
    expect(emailConfig()?.from).toBe('Civic Radar <noreply@oncivicradar.org>');
  });
});
