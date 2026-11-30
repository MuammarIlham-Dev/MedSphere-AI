import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { constantTimeEqual, mapAegisSpecialtyToMedsphereTerms } from '../_shared/medicalRag.ts';

interface DirectoryDoctorRow {
  id: string;
  specialty: string;
  qualifications: string[] | null;
  languages: string[] | null;
  consultation_fee: number | null;
  video_enabled: boolean | null;
  clinic_enabled: boolean | null;
  rating_avg: number | null;
  full_name: string;
  city: string | null;
  hospital_name: string | null;
}

interface ScheduleRow {
  doctor_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  slot_minutes: number;
  type: 'clinic' | 'video';
}

interface BookRequestBody {
  slot_id?: string;
  session_id?: string;
  pre_visit_note?: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function dhakaDateKey(offsetDays: number): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(target);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function parseTimeToMinutes(hhmmss: string): number {
  const [hh = '0', mm = '0'] = hhmmss.split(':');
  return Number(hh) * 60 + Number(mm);
}

function minutesToHhMm(totalMins: number): string {
  const h = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const m = String(totalMins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function generateUpcomingSlots(
  doctorId: string,
  schedules: ScheduleRow[],
  bookedTimestampsMs: Set<number>,
  telehealthOnly: boolean,
) {
  const slots: Array<{
    slot_id: string;
    starts_at: string;
    ends_at: string;
    mode: 'telehealth' | 'in_person';
    status: string;
  }> = [];

  const nowMs = Date.now();
  for (let dayOffset = 0; dayOffset < 7 && slots.length < 8; dayOffset += 1) {
    const dateKey = dhakaDateKey(dayOffset);
    const weekday = new Date(`${dateKey}T12:00:00+06:00`).getUTCDay();
    for (const sched of schedules) {
      if (sched.weekday !== weekday) continue;
      if (telehealthOnly && sched.type !== 'video') continue;
      const step = Math.max(10, Math.min(60, sched.slot_minutes || 15));
      const startMin = parseTimeToMinutes(sched.start_time);
      const endMin = parseTimeToMinutes(sched.end_time);

      for (let m = startMin; m + step <= endMin && slots.length < 8; m += step) {
        const startIso = new Date(`${dateKey}T${minutesToHhMm(m)}:00+06:00`).toISOString();
        const startMs = Date.parse(startIso);
        if (startMs <= nowMs + 5 * 60_000 || bookedTimestampsMs.has(startMs)) continue;
        const endIso = new Date(startMs + step * 60_000).toISOString();
        const mode = sched.type === 'video' ? 'telehealth' : 'in_person';
        slots.push({
          slot_id: `${doctorId}|${startIso}|${sched.type}`,
          starts_at: startIso,
          ends_at: endIso,
          mode,
          status: 'available',
        });
      }
    }
  }
  return slots;
}

Deno.serve(async (req: Request) => {
  const expectedKey = (Deno.env.get('MEDICARE_DOCTORS_API_KEY') ?? '').trim();
  if (!expectedKey) {
    return json({ error: 'Adapter misconfigured: MEDICARE_DOCTORS_API_KEY is required' }, 503);
  }

  const auth = req.headers.get('Authorization') ?? '';
  const supplied = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!supplied || !constantTimeEqual(supplied, expectedKey)) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Supabase service configuration missing' }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');

  if (req.method === 'GET' && path.endsWith('/doctors/available')) {
    const specialty = url.searchParams.get('specialty');
    const telehealthOnly = url.searchParams.get('telehealth') === 'true';
    const rawLimit = Number(url.searchParams.get('limit') ?? '6');
    const limit = Number.isFinite(rawLimit) ? Math.min(25, Math.max(1, Math.trunc(rawLimit))) : 6;

    let query = admin
      .from('doctor_directory')
      .select('id, specialty, qualifications, languages, consultation_fee, video_enabled, clinic_enabled, rating_avg, full_name, city, hospital_name')
      .order('rating_avg', { ascending: false })
      .limit(limit);

    if (telehealthOnly) {
      query = query.eq('video_enabled', true);
    }

    const terms = mapAegisSpecialtyToMedsphereTerms(specialty);
    if (terms.length > 0) {
      const orClause = terms
        .map((t) => `specialty.ilike.%${t.replace(/[%_,]/g, '')}%`)
        .join(',');
      if (orClause) query = query.or(orClause);
    }

    const { data: doctors, error } = await query;
    if (error) {
      console.error('aegis-doctors-adapter query failed:', error);
      return json({ error: 'Failed loading verified doctors' }, 500);
    }

    const rows = (doctors ?? []) as DirectoryDoctorRow[];
    const doctorIds = rows.map((d) => d.id);

    const scheduleMap = new Map<string, ScheduleRow[]>();
    const bookedMap = new Map<string, Set<number>>();

    if (doctorIds.length > 0) {
      const { data: schedules } = await admin
        .from('doctor_schedules')
        .select('doctor_id, weekday, start_time, end_time, slot_minutes, type')
        .in('doctor_id', doctorIds)
        .eq('is_active', true);

      for (const s of (schedules ?? []) as ScheduleRow[]) {
        const list = scheduleMap.get(s.doctor_id) ?? [];
        list.push(s);
        scheduleMap.set(s.doctor_id, list);
      }

      const { data: appts } = await admin
        .from('appointments')
        .select('doctor_id, scheduled_at')
        .in('doctor_id', doctorIds)
        .gte('scheduled_at', new Date().toISOString())
        .not('status', 'in', '("cancelled","no_show")');

      for (const a of (appts ?? []) as Array<{ doctor_id: string; scheduled_at: string }>) {
        const set = bookedMap.get(a.doctor_id) ?? new Set<number>();
        set.add(Date.parse(a.scheduled_at));
        bookedMap.set(a.doctor_id, set);
      }
    }

    const result = rows.map((doc) => ({
      doctor_id: doc.id,
      full_name: doc.full_name,
      credentials: (doc.qualifications ?? []).join(', ') || 'MBBS',
      specialty: doc.specialty,
      clinic_name: doc.hospital_name ?? 'MedSphere Partner Clinic',
      clinic_city: doc.city ?? 'Dhaka, BD',
      telehealth_available: Boolean(doc.video_enabled),
      languages: doc.languages && doc.languages.length > 0 ? doc.languages : ['Bengali', 'English'],
      consultation_fee_usd: Math.max(0, Math.round(Number(doc.consultation_fee ?? 0))),
      rating: Number(doc.rating_avg ?? 0),
      available_slots: generateUpcomingSlots(
        doc.id,
        scheduleMap.get(doc.id) ?? [],
        bookedMap.get(doc.id) ?? new Set<number>(),
        telehealthOnly,
      ),
    }));

    return json(result, 200);
  }

  if (req.method === 'POST' && path.endsWith('/appointments/book')) {
    const body = (await req.json().catch(() => ({}))) as BookRequestBody;
    const slotId = typeof body.slot_id === 'string' ? body.slot_id.trim() : '';
    const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
    const [doctorId, scheduledAt, consultType] = slotId.split('|');

    if (!doctorId || !scheduledAt || (consultType !== 'clinic' && consultType !== 'video') || !sessionId) {
      return json({ error: 'Invalid slot_id or session_id' }, 404);
    }

    const { data, error } = await admin.rpc('aegis_book_appointment', {
      p_session_id: sessionId,
      p_doctor_id: doctorId,
      p_scheduled_at: scheduledAt,
      p_type: consultType,
      p_pre_visit_note: body.pre_visit_note ?? null,
    });

    if (error) {
      const msg = error.message ?? '';
      if (msg.includes('SLOT_ALREADY_BOOKED')) {
        return json({ error: 'Appointment slot already booked' }, 409);
      }
      if (
        msg.includes('RAG_SESSION_NOT_FOUND') ||
        msg.includes('DOCTOR_NOT_AVAILABLE') ||
        msg.includes('SLOT_NOT_AVAILABLE')
      ) {
        return json({ error: 'Appointment slot or medical session not found' }, 404);
      }
      console.error('aegis_book_appointment failed:', error);
      return json({ error: 'Failed booking appointment' }, 500);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return json({ error: 'Booking failed' }, 500);

    return json({
      booking_status: 'confirmed',
      slot_id: slotId,
      doctor_id: row.doctor_id,
      doctor_name: row.doctor_name,
      specialty: row.specialty,
      starts_at: row.scheduled_at,
      mode: row.mode,
      clinic_name: row.clinic_name,
      session_id: sessionId,
    }, 200);
  }

  return json({ error: 'Not found' }, 404);
});
