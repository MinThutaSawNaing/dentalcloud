import { beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseMock = vi.hoisted(() => ({
  rpc: vi.fn()
}));
const secureAuthMock = vi.hoisted(() => ({
  secureAuthRequest: vi.fn()
}));

vi.mock('./supabase', () => ({
  supabase: supabaseMock
}));
vi.mock('./secureAuth', () => secureAuthMock);

import { activeStaffPresence } from './activeStaffPresence';

describe('active staff branch presence', () => {
  beforeEach(() => {
    supabaseMock.rpc.mockReset();
    supabaseMock.rpc.mockResolvedValue({ error: null });
    secureAuthMock.secureAuthRequest.mockReset();
    secureAuthMock.secureAuthRequest.mockResolvedValue({ success: true });
  });

  it('records the selected active branch without changing the account assignment', async () => {
    await activeStaffPresence.markActive({
      userId: 'staff-1',
      username: 'marketing',
      role: 'normal',
      location_id: null,
      loginTime: Date.parse('2026-07-16T08:00:00.000Z'),
      clientSessionId: 'session-1'
    }, 'branch-2');

    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      'update_and_get_staff_presence',
      expect.objectContaining({
        p_user_id: 'staff-1',
        p_location_id: 'branch-2'
      })
    );
  });

  it('clears only the authenticated session after local storage is removed', async () => {
    await activeStaffPresence.markInactive({
      userId: 'staff-1',
      username: 'marketing',
      role: 'normal',
      location_id: 'branch-2',
      loginTime: Date.parse('2026-07-16T08:00:00.000Z'),
      clientSessionId: 'session-1',
      staffAuthToken: 'staff-token'
    });

    expect(secureAuthMock.secureAuthRequest).toHaveBeenCalledWith(
      'staff-presence-clear',
      { token: 'staff-token', sessionId: 'session-1' },
      { 'x-dental-session': 'staff-token' }
    );
  });
});
