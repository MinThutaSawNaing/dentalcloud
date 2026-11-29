import { supabase } from './supabase';
import { secureAuthRequest } from './secureAuth';

export type ActiveStaffPresenceSession = {
  userId: string;
  username: string;
  role: 'admin' | 'normal' | 'doctor' | 'patient';
  location_id: string | null;
  loginTime: number;
  staffAuthToken?: string;
  patientAuthToken?: string;
  clientSessionId?: string;
};

const isTrackableStaffSession = (session: ActiveStaffPresenceSession | null | undefined): session is ActiveStaffPresenceSession => {
  return Boolean(session?.clientSessionId && session.userId && session.username && session.role !== 'patient');
};

const toRpcPayload = (session: ActiveStaffPresenceSession) => ({
  p_session_id: session.clientSessionId,
  p_user_id: session.userId,
  p_username: session.username,
  p_role: session.role,
  p_location_id: session.location_id || null,
  p_login_at: new Date(session.loginTime).toISOString(),
  p_seen_at: new Date().toISOString(),
  p_cutoff_minutes: 60
});

export const activeStaffPresence = {
  async markActive(session: ActiveStaffPresenceSession, activeLocationId?: string | null): Promise<void> {
    if (!isTrackableStaffSession(session)) return;

    const payload = toRpcPayload(session);
    if (activeLocationId !== undefined) {
      payload.p_location_id = activeLocationId || null;
    }

    const { error } = await supabase.rpc('update_and_get_staff_presence', payload);
    if (error) {
      throw new Error(error.message || 'Failed to mark active staff session.');
    }
  },

  async markInactive(session: ActiveStaffPresenceSession | null): Promise<void> {
    if (!isTrackableStaffSession(session)) return;

    await secureAuthRequest('staff-presence-clear', {
      token: session.staffAuthToken,
      sessionId: session.clientSessionId
    }, session.staffAuthToken ? { 'x-dental-session': session.staffAuthToken } : undefined);
  }
};

