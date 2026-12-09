// SRS-106.2, KJ, Suspended account access
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type Row = Record<string, unknown>;

// A small in-memory database. failOn makes every query on that table fail.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failOn: null as string | null }));

vi.mock('../../lib/supabase', () => {
  function query(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
      maybeSingle: async () => {
        if (db.failOn === table) return { data: null, error: { message: 'database down' } };
        const row = (db.tables[table] ?? []).find((candidate) => filters.every((match) => match(candidate)));
        return { data: row ? { ...row } : null, error: null };
      },
    };
    return builder;
  }

  const users: Record<string, Row> = {
    'active-token': { id: 'active-1', email: 'editor@example.com' },
    'suspended-token': { id: 'suspended-1', email: 'reporter@example.com' },
    'member-token': { id: 'member-1', email: 'member@example.com' },
    'new-token': { id: 'new-1', email: 'new@example.com' },
  };
  const passwords: Record<string, string> = {
    'editor@example.com': 'active-token',
    'reporter@example.com': 'suspended-token',
  };

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn(async (token: string) =>
          users[token]
            ? { data: { user: users[token] }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        ),
        signInWithPassword: vi.fn(async ({ email }: { email: string }) => {
          const token = passwords[email];
          if (!token) return { data: null, error: { message: 'Invalid login credentials', code: 'invalid_credentials' } };
          return { data: { user: users[token], session: { access_token: token } }, error: null };
        }),
      },
      from: vi.fn((table: string) => query(table)),
    })),
  };
});

import { middleware } from '../../middleware';
import { GET as accountStatus } from '../../app/api/account-status/route';
import { POST as login } from '../../app/api/auth/login/route';

const SUSPENDED = { error: 'This account is suspended. Contact a system administrator.', code: 'ACCOUNT_SUSPENDED' };

function apiRequest(path: string, token: string | null, method = 'GET') {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

// NextResponse.next() lets the request go on to its route.
function wentOn(response: Response) {
  return response.headers.get('x-middleware-next') === '1';
}

describe('Suspended account access (SRS-106.2)', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    db.failOn = null;
    db.tables = {
      user_accounts: [
        { user_id: 'active-1', account_status: 'Active' },
        { user_id: 'suspended-1', account_status: 'Suspended' },
        { user_id: 'member-1', account_status: 'Active' },
      ],
      organization_members: [{ organization_id: 1, user_id: 'member-1', permission_level: 'Member' }],
      organizations: [{ organization_id: 1, name: 'Salem News', account_status: 'Suspended' }],
    };
  });

  // Acceptance criterion: an account is suspended; when it tries to open the dashboard,
  // the system denies access. The dashboard loads its meetings from /api/matching-meetings.
  it('denies the dashboard data to a suspended account', async () => {
    const response = await middleware(apiRequest('/api/matching-meetings', 'suspended-token'));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(SUSPENDED);
  });

  it.each([
    ['/api/followed-topics', 'GET'],
    ['/api/followed-topics', 'PUT'],
    ['/api/followed-towns', 'GET'],
    ['/api/profile', 'PATCH'],
    ['/api/search', 'GET'],
    ['/api/alerts', 'GET'],
    ['/api/organization/members', 'GET'],
  ])('denies %s (%s) to a suspended account', async (path, method) => {
    const response = await middleware(apiRequest(path, 'suspended-token', method));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(SUSPENDED);
  });

  it('lets an active account through to the route', async () => {
    expect(wentOn(await middleware(apiRequest('/api/matching-meetings', 'active-token')))).toBe(true);
  });

  it('lets an account with no account row yet through (it counts as Active)', async () => {
    expect(wentOn(await middleware(apiRequest('/api/followed-topics', 'new-token')))).toBe(true);
  });

  it('leaves requests without a signed-in user to the route itself', async () => {
    expect(wentOn(await middleware(apiRequest('/api/followed-topics', null)))).toBe(true);
    expect(wentOn(await middleware(apiRequest('/api/followed-topics', 'expired-token')))).toBe(true);
  });

  it('still lets a suspended account sign out and read its own status', async () => {
    expect(wentOn(await middleware(apiRequest('/api/auth/logout', 'suspended-token', 'POST')))).toBe(true);
    expect(wentOn(await middleware(apiRequest('/api/account-status', 'suspended-token')))).toBe(true);
  });

  it('denies the organization functions to a member of a suspended organization, but not their own account', async () => {
    const organization = await middleware(apiRequest('/api/organization/members', 'member-token'));

    expect(organization.status).toBe(403);
    expect(await organization.json()).toEqual(SUSPENDED);
    expect(wentOn(await middleware(apiRequest('/api/followed-topics', 'member-token')))).toBe(true);
  });

  it('denies with 503 when the status cannot be checked', async () => {
    db.failOn = 'user_accounts';

    const response = await middleware(apiRequest('/api/followed-topics', 'active-token'));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Your account status could not be checked. Please try again.' });
  });

  it('tells the signed-in pages the account is suspended', async () => {
    const response = await accountStatus(new Request('http://localhost/api/account-status', { headers: { authorization: 'Bearer suspended-token' } }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ account_status: 'Suspended', organization_status: null });
  });

  it('tells the signed-in pages an active account and its organization status', async () => {
    const active = await accountStatus(new Request('http://localhost/api/account-status', { headers: { authorization: 'Bearer active-token' } }));
    const member = await accountStatus(new Request('http://localhost/api/account-status', { headers: { authorization: 'Bearer member-token' } }));

    expect(await active.json()).toEqual({ account_status: 'Active', organization_status: null });
    expect(await member.json()).toEqual({ account_status: 'Active', organization_status: 'Suspended' });
    expect((await accountStatus(new Request('http://localhost/api/account-status'))).status).toBe(401);
  });

  it('denies sign-in to a suspended account and hands out no session', async () => {
    const response = await login(new Request('http://localhost/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'reporter@example.com', password: 'secret' }),
    }));

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body).toEqual({ error: 'This account is suspended. Contact a system administrator.' });
    expect(body.session).toBeUndefined();
  });

  it('still signs in an active account', async () => {
    const response = await login(new Request('http://localhost/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'editor@example.com', password: 'secret' }),
    }));

    expect(response.status).toBe(200);
    expect((await response.json()).session.session.access_token).toBe('active-token');
  });
});
