import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PATCH } from '../../app/api/alerts/seen/route';
import { GET } from '../../app/api/alerts/route';

const db = vi.hoisted(() => ({
  from: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  rpc: vi.fn(),
}));
vi.mock('../../lib/residentAuth', () => ({
  getToken: (req: Request) => req.headers.get('authorization'),
  getAuthenticatedUser: async () => ({ user: { id: 'resident' }, supabase: db }),
}));
const request = (body: unknown) =>
  new Request('http://localhost/api/alerts/seen', {
    method: 'PATCH',
    headers: { authorization: 'Bearer token' },
    body: JSON.stringify(body),
  });
describe('Alerts page writes and meeting context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it('only marks previously unread alerts owned by the resident and returns changed ids', async () => {
    db.select.mockResolvedValueOnce({ data: [{ alert_id: 7 }] });
    const result = await PATCH(request({ alertIds: [7, 8], user_id: 'another' }));
    expect(db.eq).toHaveBeenCalledWith('user_id', 'resident');
    expect(db.in).toHaveBeenCalledWith('alert_id', [7, 8]);
    expect(db.is).toHaveBeenCalledWith('read_at', null);
    expect(await result.json()).toEqual({ alertIds: [7], readAt: expect.any(String) });
  });
  it('only undoes the matching save', async () => {
    const undo = '2026-12-16T12:30:00.000Z';
    db.select.mockResolvedValueOnce({ data: [] });
    expect((await PATCH(request({ alertIds: [7], undo }))).status).toBe(200);
    expect(db.eq).toHaveBeenCalledWith('user_id', 'resident');
    expect(db.eq).toHaveBeenCalledWith('read_at', undo);
    expect(db.update).toHaveBeenCalledWith({ read_at: null });
  });
  it('rejects missing auth, invalid IDs and invalid timestamps before writing', async () => {
    expect((await PATCH(new Request('http://localhost'))).status).toBe(401);
    for (const body of [{ alertIds: [] }, { alertIds: [7], undo: 'bad' }])
      expect((await PATCH(request(body))).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });
  it('loads topic names and direct follows only for returned meetings', async () => {
    db.rpc.mockResolvedValueOnce({ data: [{ meeting_id: 42 }] });
    db.in
      .mockReturnValueOnce({ returns: async () => ({ data: [{ meeting_id: 42, topics: { name: 'Housing' } }] }) })
      .mockResolvedValueOnce({ data: [{ meeting_id: 42 }] });
    const res = await GET(
      new Request('http://localhost/api/alerts?context=1', { headers: { authorization: 'Bearer token' } }),
    );
    expect(db.eq).toHaveBeenCalledWith('user_id', 'resident');
    expect(db.in).toHaveBeenCalledWith('meeting_id', [42]);
    expect(await res.json()).toEqual({ alerts: [{ meeting_id: 42, topics: ['Housing'], followed: true }] });
  });
  it('uses the newest official agenda for Zoom meetings without a participation link', async () => {
    db.rpc.mockResolvedValueOnce({ data: [{ meeting_id: 42, location: 'Zoom' }, { meeting_id: 43, location: 'Library' }] });
    const order = vi.fn().mockReturnThis().mockReturnValueOnce({ order: async () => ({ data: [
      {meeting_id:42,source_file_id:'34782'}, {meeting_id:42,source_file_id:'34774'}
    ] }) });
    db.in.mockReturnValueOnce({ returns: async () => ({ data: [] }) })
      .mockResolvedValueOnce({ data: [] }).mockReturnValueOnce({ order });
    const res = await GET(new Request('http://localhost/api/alerts?context=1', { headers: { authorization: 'Bearer token' } }));
    expect(db.eq).toHaveBeenCalledWith('document_type','Agenda');
    expect(db.in).toHaveBeenCalledWith('meeting_id',[42]);
    expect(order).toHaveBeenCalledWith('retrieved_at',{ascending:false});
    const {alerts}=await res.json();
    expect(alerts[0].agenda_file_id).toBe('34782');
    expect(alerts[1].agenda_file_id).toBeUndefined();
  });
});
