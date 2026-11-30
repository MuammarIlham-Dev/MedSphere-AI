import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';

interface TelemedicineContextRow {
  session_id: string;
  appointment_id: string;
  participant_role: string;
  participant_name: string;
  other_participant_name: string;
  room_name: string;
  room_url: string | null;
  session_status: string;
  scheduled_at: string;
  duration_min: number;
  expires_at: string;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed' }, 405);

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return jsonResponse(req, { error: 'Missing Authorization header' }, 401);

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const dailyApiKey = Deno.env.get('DAILY_API_KEY') ?? '';
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !dailyApiKey) {
      return jsonResponse(req, { error: 'Telemedicine service is not configured' }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return jsonResponse(req, { error: 'Unauthorized' }, 401);

    const body = (await req.json().catch(() => ({}))) as { appointmentId?: unknown };
    const appointmentId = typeof body.appointmentId === 'string' ? body.appointmentId : '';
    if (!appointmentId) return jsonResponse(req, { error: 'Missing appointmentId' }, 400);

    const { data: rows, error: contextError } = await userClient.rpc('request_telemedicine_join', {
      p_appointment_id: appointmentId,
    });
    if (contextError) return jsonResponse(req, { error: contextError.message }, 403);

    const context = (Array.isArray(rows) ? rows[0] : null) as TelemedicineContextRow | null;
    if (!context) return jsonResponse(req, { error: 'Telemedicine session unavailable' }, 403);

    const roomName = context.room_name;
    const expiresAt = new Date(context.expires_at);
    const exp = Math.max(Math.floor(Date.now() / 1000) + 60, Math.floor(expiresAt.getTime() / 1000));

    let roomUrl = context.room_url;
    if (!roomUrl) {
      let roomResponse = await fetch('https://api.daily.co/v1/rooms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dailyApiKey}`,
        },
        body: JSON.stringify({
          name: roomName,
          privacy: 'private',
          properties: {
            exp,
            enable_chat: true,
            enable_screenshare: true,
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (roomResponse.status === 400) {
        const errorBody = (await roomResponse.json().catch(() => ({}))) as { info?: unknown };
        if (String(errorBody.info ?? '').toLowerCase().includes('already exists')) {
          roomResponse = await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(roomName)}`, {
            headers: { Authorization: `Bearer ${dailyApiKey}` },
            signal: AbortSignal.timeout(10_000),
          });
        } else {
          return jsonResponse(req, { error: 'Daily room creation failed' }, 502);
        }
      }

      if (!roomResponse.ok) return jsonResponse(req, { error: 'Daily room service unavailable' }, 502);
      const room = (await roomResponse.json()) as { url?: string };
      if (!room.url) return jsonResponse(req, { error: 'Daily room URL missing' }, 502);
      roomUrl = room.url;

      const { error: updateError } = await adminClient
        .from('telemedicine_sessions')
        .update({ room_url: roomUrl, expires_at: expiresAt.toISOString(), updated_at: new Date().toISOString() })
        .eq('id', context.session_id);
      if (updateError) return jsonResponse(req, { error: 'Could not persist telemedicine room' }, 500);
    }

    const tokenResponse = await fetch('https://api.daily.co/v1/meeting-tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dailyApiKey}`,
      },
      body: JSON.stringify({
        properties: {
          room_name: roomName,
          is_owner: context.participant_role === 'doctor',
          user_name: context.participant_name,
          user_id: user.id,
          exp,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenResponse.ok) return jsonResponse(req, { error: 'Could not issue telemedicine access token' }, 502);
    const tokenData = (await tokenResponse.json()) as { token?: string };
    if (!tokenData.token) return jsonResponse(req, { error: 'Daily meeting token missing' }, 502);

    return jsonResponse(req, {
      sessionId: context.session_id,
      appointmentId: context.appointment_id,
      role: context.participant_role,
      participantName: context.participant_name,
      otherParticipantName: context.other_participant_name,
      scheduledAt: context.scheduled_at,
      durationMin: context.duration_min,
      expiresAt: context.expires_at,
      sessionStatus: context.session_status,
      url: roomUrl,
      token: tokenData.token,
    });
  } catch (error) {
    console.error('daily-room error', error);
    return jsonResponse(req, { error: 'Telemedicine service failed' }, 500);
  }
});
