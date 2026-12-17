// Bug: sign-in is not added to the activity history (SRS-105.1), and a suspended
// account is not denied at sign-in (SRS-106.2).
//
// After signInWithPassword, a Supabase client sends its later database requests as the
// signed-in user instead of with the service role key. account_activity and
// user_accounts have row level security with no policies for users, so those requests
// read nothing and cannot write. This fake client behaves the same way.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }));

vi.mock('../../lib/supabase', () => {
  const users: Record<string, Row> = {
    'reporter@example.com': { id: 'reporter-1', email: 'reporter@example.com' },
    'editor@example.com': { id: 'editor-1', email: 'editor@example.com' },
  };

  // A new client each call, as the real getSupabaseClient does.
  function makeClient() {
    let signedInAsUser = false;

    function query(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
        maybeSingle: async () => {
          // Row level security: as the user, no rows are visible.
          if (signedInAsUser) return { data: null, error: null };
          const row = (db.tables[table] ?? []).find((candidate) => filters.every((match) => match(candidate)));
          return { data: row ? { ...row } : null, error: null };
        },
        insert: async (row: Row) => {
          if (signedInAsUser) return { error: { code: '42501', message: 'new row violates row-level security policy' } };
          (db.tables[table] ??= []).push({ ...row });
          return { error: null };
        },
      };
      return builder;
    }

    return {
      auth: {
        signInWithPassword: vi.fn(async ({ email }: { email: string }) => {
          const user = users[email];
          if (!user) return { data: null, error: { message: 'Invalid login credentials', code: 'invalid_credentials' } };
          signedInAsUser = true;
          return { data: { user, session: { access_token: `${user.id}-token` } }, error: null };
        }),
      },
      from: vi.fn((table: string) => query(table)),
    };
  }

  return { getSupabaseClient: vi.fn(() => makeClient()) };
});

import { POST as login } from '../../app/api/auth/login/route';

function signIn(email: string) {
  return login(new Request('http://localhost/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'secret' }),
  }));
}

describe('Sign-in reads and writes the database with the service role', () => {
  beforeEach(() => {
    db.tables = {
      user_accounts: [
        { user_id: 'reporter-1', account_status: 'Suspended' },
        { user_id: 'editor-1', account_status: 'Active' },
      ],
      account_activity: [],
    };
  });

  it('adds the sign-in to the activity history (SRS-105.1)', async () => {
    const response = await signIn('editor@example.com');

    expect(response.status).toBe(200);
    expect(db.tables.account_activity).toEqual([{ user_id: 'editor-1', activity_type: 'Sign-in' }]);
  });

  it('denies a suspended account at sign-in and hands out no session (SRS-106.2)', async () => {
    const response = await signIn('reporter@example.com');
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body).toEqual({ error: 'This account is suspended. Contact a system administrator.' });
    expect(db.tables.account_activity).toEqual([]);
  });
});
