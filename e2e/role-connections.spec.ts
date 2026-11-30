import { expect, test, type Page, type Route } from '@playwright/test';

type JsonRecord = Record<string, unknown>;

const ALL_ROLES = [
  'citizen',
  'doctor',
  'hospital',
  'laboratory',
  'pharmacy',
  'blood_bank',
  'organ_authority',
  'emergency_operator',
  'ambulance_driver',
  'emergency_responder',
  'government',
  'researcher',
  'volunteer',
  'admin',
  'super_admin',
] as const;

type RoleName = (typeof ALL_ROLES)[number];

const ROLE_HOME: Record<RoleName, string> = {
  citizen: '/app/citizen',
  doctor: '/app/doctor',
  hospital: '/app/hospital',
  laboratory: '/app/laboratory',
  pharmacy: '/app/pharmacy',
  blood_bank: '/app/blood',
  organ_authority: '/app/organ',
  emergency_operator: '/app/emergency-dispatch',
  ambulance_driver: '/app/ambulance',
  emergency_responder: '/app/agency-response',
  government: '/app/gov',
  researcher: '/app/research',
  volunteer: '/app/blood-network',
  admin: '/app/admin',
  super_admin: '/app/admin',
};

const ROLE_USERS: Record<
  RoleName,
  { id: string; email: string; full_name: string; dhi: string; blood_group: string; city: string }
> = {
  citizen: {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'citizen@medsphere.test',
    full_name: 'Ayesha Siddika',
    dhi: 'MSH-10000001',
    blood_group: 'O+',
    city: 'Dhaka',
  },
  doctor: {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'doctor@medsphere.test',
    full_name: 'Tariq Rahman',
    dhi: 'MSH-10000002',
    blood_group: 'A+',
    city: 'Dhaka',
  },
  hospital: {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'hospital@medsphere.test',
    full_name: 'Dhaka General Director',
    dhi: 'MSH-10000003',
    blood_group: 'B+',
    city: 'Dhaka',
  },
  laboratory: {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'lab@medsphere.test',
    full_name: 'Lab Lead Karim',
    dhi: 'MSH-10000004',
    blood_group: 'AB+',
    city: 'Dhaka',
  },
  pharmacy: {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'pharmacy@medsphere.test',
    full_name: 'Farhana Chemist',
    dhi: 'MSH-10000005',
    blood_group: 'O-',
    city: 'Dhaka',
  },
  blood_bank: {
    id: '10000000-0000-4000-8000-000000000006',
    email: 'bloodbank@medsphere.test',
    full_name: 'Central Blood Officer',
    dhi: 'MSH-10000006',
    blood_group: 'A-',
    city: 'Dhaka',
  },
  organ_authority: {
    id: '10000000-0000-4000-8000-000000000007',
    email: 'organ@medsphere.test',
    full_name: 'NOTTO Coordinator',
    dhi: 'MSH-10000007',
    blood_group: 'B-',
    city: 'Dhaka',
  },
  emergency_operator: {
    id: '10000000-0000-4000-8000-000000000008',
    email: 'operator@medsphere.test',
    full_name: '999 Dispatch Lead',
    dhi: 'MSH-10000008',
    blood_group: 'O+',
    city: 'Dhaka',
  },
  ambulance_driver: {
    id: '10000000-0000-4000-8000-000000000009',
    email: 'driver@medsphere.test',
    full_name: 'Rafiq Driver',
    dhi: 'MSH-10000009',
    blood_group: 'B+',
    city: 'Dhaka',
  },
  emergency_responder: {
    id: '10000000-0000-4000-8000-000000000010',
    email: 'responder@medsphere.test',
    full_name: 'Sadia Rescue Lead',
    dhi: 'MSH-10000010',
    blood_group: 'A+',
    city: 'Dhaka',
  },
  government: {
    id: '10000000-0000-4000-8000-000000000011',
    email: 'gov@medsphere.test',
    full_name: 'DGHS Surveillance',
    dhi: 'MSH-10000011',
    blood_group: 'O+',
    city: 'Dhaka',
  },
  researcher: {
    id: '10000000-0000-4000-8000-000000000012',
    email: 'researcher@medsphere.test',
    full_name: 'Dr. Mahmud Epidemiologist',
    dhi: 'MSH-10000012',
    blood_group: 'AB-',
    city: 'Dhaka',
  },
  volunteer: {
    id: '10000000-0000-4000-8000-000000000013',
    email: 'volunteer@medsphere.test',
    full_name: 'Nabil Volunteer',
    dhi: 'MSH-10000013',
    blood_group: 'O+',
    city: 'Dhaka',
  },
  admin: {
    id: '10000000-0000-4000-8000-000000000014',
    email: 'admin@medsphere.test',
    full_name: 'Platform Admin',
    dhi: 'MSH-10000014',
    blood_group: 'A+',
    city: 'Dhaka',
  },
  super_admin: {
    id: '10000000-0000-4000-8000-000000000015',
    email: 'superadmin@medsphere.test',
    full_name: 'Chief Root Admin',
    dhi: 'MSH-10000015',
    blood_group: 'O+',
    city: 'Dhaka',
  },
};

function makeFakeJwt(userId: string, email: string): string {
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const payload = b64url({
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: userId,
    email,
    role: 'authenticated',
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }],
  });
  return `${header}.${payload}.e2esig`;
}

function findRoleByEmail(email: string): RoleName | null {
  const norm = email.trim().toLowerCase();
  for (const role of ALL_ROLES) {
    if (ROLE_USERS[role].email === norm) return role;
  }
  return null;
}

function findRoleById(id: string): RoleName | null {
  for (const role of ALL_ROLES) {
    if (ROLE_USERS[role].id === id) return role;
  }
  return null;
}

function createSharedBackendState() {
  const nowIso = new Date().toISOString();
  const futureSlot = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const hospId = '20000000-0000-4000-8000-000000000001';
  const docId = '30000000-0000-4000-8000-000000000001';
  const labId = '40000000-0000-4000-8000-000000000001';
  const pharmId = '50000000-0000-4000-8000-000000000001';
  const bankId = '60000000-0000-4000-8000-000000000001';
  const medAmoxId = '70000000-0000-4000-8000-000000000001';
  const medCefId = '70000000-0000-4000-8000-000000000002';
  const testCbcId = '80000000-0000-4000-8000-000000000001';
  const ambId = '90000000-0000-4000-8000-000000000001';
  const agencyId = '95000000-0000-4000-8000-000000000001';

  const profiles = Object.fromEntries(
    ALL_ROLES.map((r) => {
      const u = ROLE_USERS[r];
      return [
        u.id,
        {
          id: u.id,
          role: r,
          requested_role: null,
          full_name: u.full_name,
          phone: '+8801710000000',
          dob: '1992-04-12',
          gender: 'female',
          blood_group: u.blood_group,
          avatar_url: null,
          digital_health_id: u.dhi,
          address: 'Banani Road 11, Dhaka',
          city: u.city,
          country: 'BD',
          lat: 23.7937,
          lng: 90.4066,
          weight_kg: 62,
          height_cm: 165,
          emergency_contacts: [{ name: 'Nabil Volunteer', phone: '+8801710000099', relation: 'Sibling' }],
          notification_preferences: {
            sms: true,
            email: true,
            web_push: true,
            appointments: true,
            labs: true,
            refills: true,
            emergency: true,
          },
          preferred_language: 'en',
          timezone: 'Asia/Dhaka',
          mfa_enabled: false,
          onboarding_completed: true,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      ];
    }),
  );

  let idSeq = 1;
  const nextUuid = (prefix = 'aa000000-0000-4000-8000') =>
    `${prefix}-${String(idSeq++).padStart(12, '0')}`;

  return {
    constants: { hospId, docId, labId, pharmId, bankId, medAmoxId, medCefId, testCbcId, ambId, agencyId, futureSlot, nowIso },
    nextUuid,
    profiles,
    rpcCalls: [] as Array<{ fn: string; args: JsonRecord; role: RoleName | null }>,
    edgeCalls: [] as Array<{ fn: string; body: JsonRecord; role: RoleName | null }>,
    hospitals: [
      {
        id: hospId,
        owner_id: ROLE_USERS.hospital.id,
        name: 'Dhaka Central Hospital',
        license_no: 'HOSP-DHK-01',
        type: 'general',
        address: 'Panthapath, Dhaka',
        city: 'Dhaka',
        phone: '+8801711000003',
        email: 'er@dhakacentral.test',
        lat: 23.7515,
        lng: 90.386,
        bed_capacity: 2,
        beds_available: 1,
        icu_capacity: 0,
        icu_available: 0,
        ot_count: 4,
        emergency_capacity: 12,
        er_diversion: false,
        trauma_level: 1,
        verification: 'verified',
      },
      {
        id: '20000000-0000-4000-8000-000000000002',
        owner_id: ROLE_USERS.volunteer.id,
        name: 'Chattogram Hope Clinic',
        license_no: 'HOSP-CTG-99',
        type: 'clinic',
        address: 'GEC Circle',
        city: 'Chattogram',
        phone: '+8801711000099',
        email: 'pending@hope.test',
        lat: 22.3569,
        lng: 91.7832,
        bed_capacity: 0,
        beds_available: 0,
        icu_capacity: 0,
        icu_available: 0,
        ot_count: 1,
        emergency_capacity: 2,
        verification: 'pending',
      },
    ],
    doctors: [
      {
        id: docId,
        profile_id: ROLE_USERS.doctor.id,
        hospital_id: hospId,
        specialty: 'Internal Medicine',
        qualifications: ['MBBS', 'FCPS'],
        languages: ['English', 'Bengali'],
        experience_years: 11,
        license_no: 'BMDC-88210',
        consultation_fee: 800,
        video_enabled: true,
        clinic_enabled: true,
        bio: 'Senior physician focused on multidisciplinary acute & chronic care.',
        rating_avg: 4.9,
        rating_count: 28,
        verification: 'verified',
        is_available: true,
        full_name: ROLE_USERS.doctor.full_name,
        city: 'Dhaka',
        hospital_name: 'Dhaka Central Hospital',
      },
    ],
    medicines: [
      { id: medAmoxId, name: 'Amoxicillin 500mg', generic_name: 'Amoxicillin', form: 'Capsule', strength: '500mg', atc_code: 'J01CA04', is_controlled: false },
      { id: medCefId, name: 'Cefixime 200mg', generic_name: 'Cefixime', form: 'Tablet', strength: '200mg', atc_code: 'J01DD08', is_controlled: false },
    ],
    pharmacies: [
      { id: pharmId, owner_id: ROLE_USERS.pharmacy.id, name: 'MedSphere Care Pharmacy', license_no: 'DGDA-PH-01', city: 'Dhaka', delivery_enabled: true, verification: 'verified' },
    ],
    pharmacyInventory: [
      { pharmacy_id: pharmId, medicine_id: medAmoxId, quantity: 0, price: 12, batch_no: 'AMX-26A', expires_at: '2027-06-01', updated_at: nowIso },
      { pharmacy_id: pharmId, medicine_id: medCefId, quantity: 30, price: 25, batch_no: 'CEF-26B', expires_at: '2027-08-01', updated_at: nowIso },
    ],
    laboratories: [
      { id: labId, owner_id: ROLE_USERS.laboratory.id, name: 'Pulse Diagnostics Lab', license_no: 'DGHS-LAB-01', city: 'Dhaka', verification: 'verified' },
    ],
    labTests: [
      { id: testCbcId, code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', sample_type: 'Whole Blood', price: 450, prep_instructions: 'No fasting required' },
    ],
    bloodBanks: [
      { id: bankId, owner_id: ROLE_USERS.blood_bank.id, hospital_id: hospId, name: 'Dhaka Central Blood Bank', license_no: 'BB-DHK-01', city: 'Dhaka', verification: 'verified' },
    ],
    bloodInventory: [
      { bank_id: bankId, blood_group: 'O+', units_available: 6, units_reserved: 0, updated_at: nowIso },
      { bank_id: bankId, blood_group: 'A+', units_available: 4, units_reserved: 0, updated_at: nowIso },
    ],
    bloodDonors: [
      {
        id: 'bb000000-0000-4000-8000-000000000001',
        profile_id: ROLE_USERS.volunteer.id,
        blood_group: 'O+',
        is_available: true,
        is_eligible: true,
        last_donation_at: '2025-01-01T00:00:00Z',
        created_at: nowIso,
      },
    ],
    bloodRequests: [
      {
        id: 'bc000000-0000-4000-8000-000000000001',
        hospital_id: hospId,
        hospital_name: 'Dhaka Central Hospital',
        hospital_city: 'Dhaka',
        patient_name: 'Trauma Ward Partial Case',
        blood_group: 'O+',
        units: 2,
        units_remaining: 1,
        urgency: 'high',
        broadcast_mode: 'urgent',
        status: 'partially_fulfilled',
        needed_by: futureSlot,
        notes: '1 unit covered; 1 more needed.',
        created_at: nowIso,
      },
    ] as JsonRecord[],
    bloodResponses: [] as JsonRecord[],
    bloodOffers: [] as JsonRecord[],
    hospitalBeds: [
      {
        id: 'bd000000-0000-4000-8000-000000000001',
        hospital_id: hospId,
        ward_name: 'Isolation Ward B',
        bed_number: 'ISO-101',
        category: 'isolation',
        status: 'available',
        citizen_visible: true,
        citizen_requestable: true,
        emergency_only: false,
      },
    ],
    bedRequests: [] as JsonRecord[],
    bedReservations: [] as JsonRecord[],
    admissions: [] as JsonRecord[],
    appointments: [] as JsonRecord[],
    medicalRecords: [] as JsonRecord[],
    prescriptions: [] as JsonRecord[],
    prescriptionItems: [] as JsonRecord[],
    prescriptionShares: [] as JsonRecord[],
    prescriptionSubstitutions: [] as JsonRecord[],
    prescriptionRefills: [] as JsonRecord[],
    labOrders: [] as JsonRecord[],
    labOrderItems: [] as JsonRecord[],
    labReports: [] as JsonRecord[],
    payments: [] as JsonRecord[],
    claims: [] as JsonRecord[],
    clinicalProfiles: {
      [ROLE_USERS.citizen.id]: {
        patient_id: ROLE_USERS.citizen.id,
        allergies: ['Penicillin'],
        chronic_conditions: ['Asthma'],
        insurance: { provider: 'Green Delta Health', policy_no: 'GDH-7712', plan: 'Gold', valid_until: '2027-12-31' },
        wearable_links: {},
      },
    } as Record<string, JsonRecord>,
    ambulances: [
      {
        id: ambId,
        hospital_id: hospId,
        driver_id: ROLE_USERS.ambulance_driver.id,
        vehicle_no: 'DHAKA-AMB-99',
        type: 'als',
        status: 'available',
        lat: 23.7808,
        lng: 90.4092,
        equipment: ['AED', 'Oxygen', 'Monitor'],
        location_updated_at: nowIso,
      },
    ],
    emergencies: [] as JsonRecord[],
    emergencyDispatches: [] as JsonRecord[],
    agencies: [
      {
        id: agencyId,
        name: 'Dhaka Metro Fire & EMS',
        agency_type: 'fire',
        license_no: 'FIRE-DHK-01',
        phone: '+8801999',
        city: 'Dhaka',
        lat: 23.78,
        lng: 90.41,
        verification: 'verified',
        is_active: true,
      },
    ],
    agencyMembers: [
      {
        id: '96000000-0000-4000-8000-000000000001',
        agency_id: agencyId,
        user_id: ROLE_USERS.emergency_responder.id,
        member_role: 'responder',
        is_active: true,
        created_at: nowIso,
      },
    ],
    agencyDispatches: [] as JsonRecord[],
    organDonors: [] as JsonRecord[],
    organRecipients: [] as JsonRecord[],
    organMatches: [] as JsonRecord[],
    transplantSchedules: [] as JsonRecord[],
    conversations: [
      {
        id: 'ca000000-0000-4000-8000-000000000001',
        appointment_id: null,
        counterpart_id: ROLE_USERS.doctor.id,
        counterpart_name: 'Tariq Rahman',
        counterpart_role: 'doctor',
        specialty: 'Internal Medicine',
        subject: 'Follow-up care',
        appointment_status: 'completed',
        last_message: 'Please monitor morning peak flow.',
        last_message_at: '2026-11-29T10:00:00Z',
        created_at: '2026-11-29T09:00:00Z',
      },
      {
        id: 'ca000000-0000-4000-8000-000000000002',
        appointment_id: null,
        counterpart_id: ROLE_USERS.pharmacy.id,
        counterpart_name: 'Farhana Chemist',
        counterpart_role: 'pharmacy',
        specialty: null,
        subject: 'Pharmacy delivery',
        appointment_status: null,
        last_message: 'Your prescription parcel is packed.',
        last_message_at: '2026-11-29T11:00:00Z',
        created_at: '2026-11-29T10:30:00Z',
      },
    ],
    messages: [
      {
        id: 'cb000000-0000-4000-8000-000000000001',
        conversation_id: 'ca000000-0000-4000-8000-000000000001',
        sender_id: ROLE_USERS.doctor.id,
        body: 'Please monitor morning peak flow.',
        created_at: '2026-11-29T10:00:00Z',
      },
      {
        id: 'cb000000-0000-4000-8000-000000000002',
        conversation_id: 'ca000000-0000-4000-8000-000000000002',
        sender_id: ROLE_USERS.pharmacy.id,
        body: 'Your prescription parcel is packed.',
        created_at: '2026-11-29T11:00:00Z',
      },
    ] as JsonRecord[],
    researchStudies: [
      {
        id: 'rs000000-0000-4000-8000-000000000001',
        researcher_id: ROLE_USERS.researcher.id,
        title: 'Dhaka Asthma Cohort 2026',
        purpose: 'Evaluate k-anonymous respiratory flare rates across Dhaka clinics.',
        status: 'approved',
        scope_region: 'Dhaka',
        created_at: nowIso,
      },
    ] as JsonRecord[],
    notifications: [] as JsonRecord[],
    auditLogs: [
      { id: 'au-1', actor_id: ROLE_USERS.admin.id, action: 'platform.boot', table_name: 'profiles', record_id: 'system', created_at: nowIso },
    ] as JsonRecord[],
  };
}

type SharedState = ReturnType<typeof createSharedBackendState>;

function parseQueryFilters(urlObj: URL): Array<{ col: string; op: string; val: string }> {
  const filters: Array<{ col: string; op: string; val: string }> = [];
  for (const [key, raw] of urlObj.searchParams.entries()) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue;
    const dot = raw.indexOf('.');
    if (dot > 0) {
      filters.push({ col: key, op: raw.slice(0, dot), val: raw.slice(dot + 1) });
    }
  }
  return filters;
}

function applyRowFilters<T extends JsonRecord>(rows: T[], filters: Array<{ col: string; op: string; val: string }>): T[] {
  return rows.filter((row) =>
    filters.every(({ col, op, val }) => {
      if (col.includes('!') || col.includes('.')) return true;
      const actual = row[col];
      if (op === 'eq') return String(actual) === val;
      if (op === 'neq') return String(actual) !== val;
      if (op === 'ilike') {
        const needle = val.replace(/^%+|%+$/g, '').toLowerCase();
        return String(actual ?? '').toLowerCase().includes(needle);
      }
      if (op === 'not') {
        if (val === 'is.null') return actual != null;
        if (val.startsWith('eq.')) return String(actual) !== val.slice(3);
      }
      if (op === 'is') return val === 'null' ? actual == null : String(actual) === val;
      if (op === 'in') {
        const list = val.replace(/^\(/, '').replace(/\)$/, '').split(',').map((s) => s.trim());
        return list.includes(String(actual));
      }
      return true;
    }),
  );
}

async function installStatefulBackend(page: Page, state: SharedState) {
  await page.route('**/*', async (route: Route) => {
    const req = route.request();
    const urlStr = req.url();
    const url = new URL(urlStr);

    // Block external third-party hosts so headless browser tests stay offline-deterministic.
    if (
      url.hostname.includes('ably') ||
      url.hostname.includes('cloudflare') ||
      url.hostname.includes('daily.co') ||
      url.hostname.includes('openstreetmap')
    ) {
      return route.abort();
    }

    const accept = (req.headers()['accept'] ?? '').toLowerCase();
    const authHeader = req.headers()['authorization'] ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    let callerRole: RoleName | null = null;
    if (token.includes('.')) {
      try {
        const payloadJson = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
          sub?: string;
        };
        if (payloadJson.sub) callerRole = findRoleById(payloadJson.sub);
      } catch {
        callerRole = null;
      }
    }
    const callerUser = callerRole ? ROLE_USERS[callerRole] : null;

    const json = (status: number, body: unknown, extraHeaders: Record<string, string> = {}) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': '*',
          'access-control-expose-headers': 'content-range',
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      });

    const pgrstRespond = (rows: unknown[]) => {
      if (accept.includes('application/vnd.pgrst.object+json')) {
        if (rows.length === 0) {
          return json(406, { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'JSON object requested, multiple (or no) rows returned' });
        }
        return json(200, rows[0]);
      }
      const range = rows.length === 0 ? '*/0' : `0-${rows.length - 1}/${rows.length}`;
      return json(200, rows, { 'content-range': range });
    };

    // 1. Supabase Auth endpoints
    if (url.pathname.includes('/auth/v1/')) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
      if (url.pathname.endsWith('/token')) {
        const body = (req.postDataJSON?.() ?? {}) as { email?: string; password?: string };
        const role = findRoleByEmail(body.email ?? '');
        if (!role) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        const u = ROLE_USERS[role];
        const access_token = makeFakeJwt(u.id, u.email);
        return json(200, {
          access_token,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: `refresh-${role}`,
          user: {
            id: u.id,
            aud: 'authenticated',
            role: 'authenticated',
            email: u.email,
            user_metadata: { full_name: u.full_name },
            factors: [],
          },
        });
      }
      if (url.pathname.endsWith('/user')) {
        if (!callerUser) return json(401, { message: 'Unauthorized' });
        return json(200, {
          id: callerUser.id,
          aud: 'authenticated',
          role: 'authenticated',
          email: callerUser.email,
          user_metadata: { full_name: callerUser.full_name },
          factors: [],
        });
      }
      if (url.pathname.endsWith('/logout')) return json(204, {});
      if (url.pathname.includes('/factors')) return json(200, { all: [], totp: [], phone: [] });
      return json(200, {});
    }

    // 2. Supabase Edge Functions
    if (url.pathname.includes('/functions/v1/')) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
      const fnName = url.pathname.split('/functions/v1/')[1] ?? '';
      const body = (req.postDataJSON?.() ?? {}) as JsonRecord;
      state.edgeCalls.push({ fn: fnName, body, role: callerRole });

      if (fnName === 'emergency-ably-event') {
        expect(['string', 'undefined', 'object'].includes(typeof body.dispatchId)).toBeTruthy();
        if (body.dispatchId !== undefined && body.dispatchId !== null && typeof body.dispatchId !== 'string') {
          return json(400, { error: 'invalid dispatch' });
        }
        return json(200, { ok: true });
      }
      if (fnName === 'emergency-ably-token' || fnName === 'ably-token' || fnName === 'blood-ably-token') {
        return json(200, {
          keyName: 'mock.key',
          ttl: 3600000,
          timestamp: Date.now(),
          capability: '{"*":["*"]}',
          clientId: callerUser?.id ?? 'anon',
          nonce: 'e2enonce',
          mac: 'bW9jay1tYWM=',
        });
      }
      if (fnName === 'blood-ably-event') return json(200, { published: true });
      if (fnName === 'daily-room') {
        return json(200, {
          sessionId: 'sess-1',
          appointmentId: body.appointmentId,
          role: callerRole === 'doctor' ? 'doctor' : 'patient',
          participantName: callerUser?.full_name ?? 'User',
          otherParticipantName: callerRole === 'doctor' ? ROLE_USERS.citizen.full_name : ROLE_USERS.doctor.full_name,
          scheduledAt: state.constants.futureSlot,
          durationMin: 15,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          sessionStatus: 'live',
          url: 'https://example.daily.co/room-1',
          token: 'daily-token-1',
        });
      }
      if (fnName === 'admin-gdpr-erasure') {
        if (!callerRole || !['admin', 'super_admin'].includes(callerRole)) return json(403, { error: 'Forbidden' });
        return json(200, { erased: true, profileId: body.profileId });
      }
      return json(200, { ok: true });
    }

    // 2b. Supabase Storage endpoints
    if (url.pathname.includes('/storage/v1/object/')) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
      return json(200, { Key: 'documents/consent.pdf', Id: 'storage-consent-1' });
    }

    // 3. Supabase PostgREST RPC endpoints
    if (url.pathname.includes('/rest/v1/rpc/')) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
      const rpcName = url.pathname.split('/rest/v1/rpc/')[1] ?? '';
      const args = (req.postDataJSON?.() ?? {}) as JsonRecord;
      state.rpcCalls.push({ fn: rpcName, args, role: callerRole });

      const requireAuth = () => {
        if (!callerUser || !callerRole) throw new Error('UNAUTH');
        return { uid: callerUser.id, role: callerRole };
      };

      try {
        switch (rpcName) {
          case 'list_verified_doctors_public':
            return json(200, state.doctors.map((d) => ({
              ...d,
              profile_id: ROLE_USERS.doctor.id,
              full_name: ROLE_USERS.doctor.full_name,
              city: 'Dhaka',
              hospital_name: 'Dhaka Central Hospital',
            })));

          case 'get_doctor_slots': {
            return json(200, [
              { slot_at: state.constants.futureSlot, available: true },
            ]);
          }

          case 'book_appointment': {
            const { uid } = requireAuth();
            if (!args.p_doctor_id || !args.p_scheduled_at || !args.p_type) {
              return json(400, { message: 'Missing required book_appointment arguments' });
            }
            const appt = {
              id: state.nextUuid('ap000000-0000-4000-8000'),
              patient_id: uid,
              patient_name: state.profiles[uid]?.full_name ?? 'Citizen',
              doctor_id: args.p_doctor_id,
              doctor_name: ROLE_USERS.doctor.full_name,
              specialty: 'Internal Medicine',
              hospital_id: args.p_hospital_id ?? state.constants.hospId,
              hospital_name: 'Dhaka Central Hospital',
              scheduled_at: args.p_scheduled_at,
              duration_min: args.p_duration_min ?? 15,
              type: args.p_type,
              status: 'booked',
              token_number: state.appointments.length + 1,
              reason: args.p_reason ?? null,
              amount_charged: 800,
              created_at: new Date().toISOString(),
            };
            state.appointments.push(appt);
            return json(200, appt);
          }

          case 'get_my_appointments': {
            const { uid } = requireAuth();
            return json(200, state.appointments.filter((a) => a.patient_id === uid));
          }

          case 'get_doctor_today_queue': {
            requireAuth();
            return json(200, state.appointments.filter((a) => a.doctor_id === args.p_doctor_id));
          }

          case 'transition_appointment': {
            requireAuth();
            const appt = state.appointments.find((a) => a.id === args.p_appointment_id);
            if (!appt) return json(404, { message: 'Appointment not found' });
            appt.status = args.p_status;
            return json(200, appt);
          }

          case 'get_doctor_encounter_context': {
            requireAuth();
            const appt = state.appointments.find((a) => a.id === args.p_appointment_id);
            if (!appt) return json(200, []);
            return json(200, [{
              appointment_id: appt.id,
              patient_id: appt.patient_id,
              doctor_id: appt.doctor_id,
              hospital_id: appt.hospital_id,
              scheduled_at: appt.scheduled_at,
              appointment_status: appt.status,
              consultation_type: appt.type,
              reason: appt.reason,
              patient_name: appt.patient_name,
              digital_health_id: ROLE_USERS.citizen.dhi,
              dob: '1992-04-12',
              gender: 'female',
              blood_group: 'O+',
              city: 'Dhaka',
              phone: '+8801710000000',
            }]);
          }

          case 'get_doctor_encounter_safety_profile': {
            requireAuth();
            const appt = state.appointments.find((a) => a.id === args.p_appointment_id);
            const prof = appt ? state.clinicalProfiles[String(appt.patient_id)] : null;
            return json(200, prof ? [prof] : []);
          }

          case 'record_consultation': {
            const { uid, role } = requireAuth();
            if (role !== 'doctor') return json(403, { message: 'Doctor access required' });
            const appt = state.appointments.find((a) => a.id === args.p_appointment_id);
            if (!appt) return json(404, { message: 'Appointment not found' });
            const recId = state.nextUuid('mr000000-0000-4000-8000');
            state.medicalRecords.push({
              id: recId,
              patient_id: appt.patient_id,
              doctor_id: uid,
              type: 'consultation',
              title: args.p_title ?? 'Clinical encounter',
              diagnosis: args.p_diagnosis ?? null,
              notes: args.p_notes ?? null,
              vitals: args.p_vitals ?? {},
              created_at: new Date().toISOString(),
            });
            const rxItems = Array.isArray(args.p_prescription_items) ? (args.p_prescription_items as JsonRecord[]) : [];
            if (rxItems.length > 0) {
              const rxId = state.nextUuid('rx000000-0000-4000-8000');
              const rx = {
                id: rxId,
                appointment_id: appt.id,
                patient_id: appt.patient_id,
                doctor_id: state.constants.docId,
                status: 'active',
                notes: args.p_prescription_notes ?? null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                doctor_name: ROLE_USERS.doctor.full_name,
                doctor_specialty: 'Internal Medicine',
                items: rxItems.map((it) => {
                  const med = state.medicines.find((m) => m.id === it.medicine_id);
                  return {
                    id: state.nextUuid('ri000000-0000-4000-8000'),
                    prescription_id: rxId,
                    medicine_id: it.medicine_id,
                    dosage: it.dosage,
                    frequency: it.frequency,
                    duration_days: it.duration_days,
                    instructions: it.instructions ?? null,
                    medicine: med ? { name: med.name, generic_name: med.generic_name, atc_code: med.atc_code, is_controlled: med.is_controlled } : undefined,
                  };
                }),
              };
              state.prescriptions.push(rx);
            }
            return json(200, recId);
          }

          case 'save_telemedicine_in_call_note': {
            const { role } = requireAuth();
            if (role !== 'doctor') return json(403, { message: 'Doctor access required' });
            return json(200, state.nextUuid('mr'));
          }

          case 'get_my_prescriptions': {
            const { uid } = requireAuth();
            return json(200, state.prescriptions.filter((p) => p.patient_id === uid));
          }

          case 'get_pharmacy_stock_availability': {
            return json(200, state.pharmacies.map((ph) => ({
              pharmacy_id: ph.id,
              name: ph.name,
              city: ph.city,
              delivery_enabled: ph.delivery_enabled,
              matched_items: 1,
              total_items: 1,
              estimated_total: 120,
            })));
          }

          case 'share_prescription_with_pharmacy': {
            const { uid } = requireAuth();
            // Contract check: 0046 dropped legacy 2-arg overload; p_delivery_requested must be present
            if (!('p_delivery_requested' in args)) {
              return json(400, { message: 'share_prescription_with_pharmacy must include p_delivery_requested' });
            }
            const share = {
              id: state.nextUuid('ps000000-0000-4000-8000'),
              prescription_id: args.p_prescription_id,
              pharmacy_id: args.p_pharmacy_id,
              patient_id: uid,
              status: 'shared',
              delivery_requested: Boolean(args.p_delivery_requested),
              fulfillment_notes: null,
              is_partial: false,
              dispensed_total: 0,
              receipt_code: null,
              verification_code: '654321',
              updated_at: new Date().toISOString(),
            };
            state.prescriptionShares.push(share);
            return json(200, share);
          }

          case 'cancel_prescription_pharmacy_share': {
            const share = state.prescriptionShares.find((s) => s.id === args.p_share_id);
            if (!share) return json(404, { message: 'Share not found' });
            share.status = 'cancelled';
            return json(200, share);
          }

          case 'get_pharmacy_incoming_prescriptions': {
            const { role } = requireAuth();
            if (!['pharmacy', 'admin', 'super_admin'].includes(role)) return json(403, { message: 'Forbidden' });
            const shares = state.prescriptionShares.filter((s) => s.pharmacy_id === args.p_pharmacy_id && s.status !== 'cancelled');
            const rows = shares.map((s) => {
              const rx = state.prescriptions.find((p) => p.id === s.prescription_id);
              const items = Array.isArray(rx?.items) ? (rx.items as JsonRecord[]) : [];
              return {
                share_id: s.id,
                prescription_id: s.prescription_id,
                created_at: rx?.created_at ?? state.constants.nowIso,
                updated_at: s.updated_at,
                rx_status: rx?.status ?? 'active',
                share_status: s.status,
                share_updated_at: s.updated_at,
                delivery_requested: s.delivery_requested,
                fulfillment_notes: s.fulfillment_notes,
                is_partial: s.is_partial,
                dispensed_total: s.dispensed_total,
                receipt_code: s.receipt_code,
                verification_code: s.verification_code,
                doctor_specialty: 'Internal Medicine',
                patient_name: ROLE_USERS.citizen.full_name,
                patient_dhi_suffix: '0001',
                delivery_phone: '+8801710000000',
                delivery_address: 'Banani Road 11, Dhaka',
                patient_allergies: ['Penicillin'],
                items: items.map((it) => {
                  const inv = state.pharmacyInventory.find(
                    (v) => v.pharmacy_id === args.p_pharmacy_id && v.medicine_id === it.medicine_id,
                  );
                  const med = state.medicines.find((m) => m.id === it.medicine_id);
                  return {
                    id: it.id,
                    medicine_id: it.medicine_id,
                    medicine_name: med?.name ?? 'Medicine',
                    generic_name: med?.generic_name ?? null,
                    atc_code: med?.atc_code ?? null,
                    is_controlled: false,
                    dosage: it.dosage,
                    frequency: it.frequency,
                    duration_days: it.duration_days,
                    stocked_qty: inv?.quantity ?? 0,
                    unit_price: inv?.price ?? 0,
                    batch_no: inv?.batch_no ?? null,
                    expires_at: inv?.expires_at ?? null,
                  };
                }),
              };
            });
            return json(200, rows);
          }

          case 'update_prescription_share_stage': {
            const share = state.prescriptionShares.find((s) => s.id === args.p_share_id);
            if (!share) return json(404, { message: 'Share not found' });
            share.status = args.p_status;
            share.fulfillment_notes = args.p_notes ?? share.fulfillment_notes;
            share.updated_at = new Date().toISOString();
            return json(200, share);
          }

          case 'request_prescription_substitution': {
            const share = state.prescriptionShares.find((s) => s.id === args.p_share_id);
            if (!share) return json(404, { message: 'Share not found' });
            const sub = {
              id: state.nextUuid('sb000000-0000-4000-8000'),
              prescription_id: share.prescription_id,
              prescription_item_id: args.p_item_id,
              pharmacy_id: share.pharmacy_id,
              patient_id: share.patient_id,
              doctor_id: state.constants.docId,
              suggested_medicine_id: args.p_suggested_medicine_id,
              reason: args.p_reason,
              status: 'pending',
              doctor_notes: null,
              created_at: new Date().toISOString(),
            };
            state.prescriptionSubstitutions.push(sub);
            return json(200, sub);
          }

          case 'respond_prescription_substitution': {
            const { role } = requireAuth();
            if (role !== 'doctor') return json(403, { message: 'Doctor access required' });
            const sub = state.prescriptionSubstitutions.find((s) => s.id === args.p_sub_id);
            if (!sub) return json(404, { message: 'Substitution not found' });
            sub.status = args.p_approve ? 'approved' : 'declined';
            sub.doctor_notes = args.p_note ?? null;
            if (args.p_approve) {
              const rx = state.prescriptions.find((p) => p.id === sub.prescription_id);
              const items = Array.isArray(rx?.items) ? (rx.items as JsonRecord[]) : [];
              for (const it of items) {
                if (it.id === sub.prescription_item_id) {
                  it.medicine_id = sub.suggested_medicine_id;
                  const newMed = state.medicines.find((m) => m.id === sub.suggested_medicine_id);
                  it.medicine = newMed ? { name: newMed.name, generic_name: newMed.generic_name, atc_code: newMed.atc_code, is_controlled: false } : undefined;
                }
              }
            }
            return json(200, sub);
          }

          case 'fulfill_prescription_share': {
            const { role } = requireAuth();
            if (role !== 'pharmacy') return json(403, { message: 'Pharmacy role required' });
            const share = state.prescriptionShares.find((s) => s.id === args.p_share_id);
            if (!share) return json(404, { message: 'Share not found' });
            share.status = 'fulfilled';
            share.is_partial = Boolean(args.p_partial);
            share.dispensed_total = 350;
            share.receipt_code = 'RCP-99102';
            share.fulfillment_notes = args.p_notes ?? 'Dispensed at pharmacy counter';
            share.updated_at = new Date().toISOString();
            const rx = state.prescriptions.find((p) => p.id === share.prescription_id);
            if (rx && !args.p_partial) rx.status = 'dispensed';
            return json(200, share);
          }

          case 'get_my_patient_billing_summary': {
            const { uid } = requireAuth();
            return json(200, {
              appointments: state.appointments.filter((a) => a.patient_id === uid).map((a) => ({
                id: a.id,
                scheduled_at: a.scheduled_at,
                type: a.type,
                status: a.status,
                amount: a.amount_charged ?? 800,
                doctor_name: ROLE_USERS.doctor.full_name,
                specialty: 'Internal Medicine',
                hospital_name: 'Dhaka Central Hospital',
              })),
              lab_orders: state.labOrders.filter((l) => l.patient_id === uid).map((l) => ({
                id: l.id,
                booked_at: l.booked_at,
                status: l.status,
                lab_name: 'Pulse Diagnostics Lab',
                amount: 450,
                tests: ['Complete Blood Count'],
              })),
              pharmacy_shares: state.prescriptionShares.filter((s) => s.patient_id === uid && s.status === 'fulfilled').map((s) => ({
                id: s.id,
                updated_at: s.updated_at,
                pharmacy_name: 'MedSphere Care Pharmacy',
                amount: s.dispensed_total,
                receipt_code: s.receipt_code,
                is_partial: s.is_partial,
              })),
              admissions: state.admissions.filter((a) => a.patient_id === uid).map((a) => ({
                id: a.id,
                admitted_at: a.admitted_at,
                discharged_at: a.discharged_at ?? null,
                hospital_name: 'Dhaka Central Hospital',
                admission_reason: a.admission_reason,
                amount: 3500,
                status: a.status,
              })),
              payments: state.payments,
              claims: state.claims,
            });
          }

          case 'get_my_lab_reports': {
            const { uid } = requireAuth();
            return json(200, state.labReports.filter((r) => r.patient_id === uid && r.status === 'delivered'));
          }

          case 'get_my_citizen_lab_orders': {
            const { uid } = requireAuth();
            return json(200, state.labOrders.filter((o) => o.patient_id === uid));
          }

          case 'get_laboratory_workspace': {
            const { role } = requireAuth();
            if (role !== 'laboratory') return json(403, { message: 'Lab role required' });
            return json(200, state.laboratories.slice(0, 1).map((l) => ({
              laboratory_id: l.id,
              laboratory_name: l.name,
              laboratory_city: l.city,
              staff_role: 'manager',
            })));
          }

          case 'get_my_laboratory_status': {
            const { uid } = requireAuth();
            return json(200, state.laboratories.filter((l) => l.owner_id === uid));
          }

          case 'get_laboratory_worklist': {
            const { role } = requireAuth();
            if (role !== 'laboratory') return json(403, { message: 'Lab role required' });
            const flatRows: JsonRecord[] = [];
            for (const o of state.labOrders) {
              const items = state.labOrderItems.filter((i) => i.order_id === o.id);
              for (const item of items) {
                const rep = state.labReports.find((r) => r.order_id === o.id && r.test_id === item.test_id && r.is_current);
                flatRows.push({
                  order_id: o.id,
                  appointment_id: o.appointment_id ?? null,
                  patient_id: o.patient_id,
                  patient_name: ROLE_USERS.citizen.full_name,
                  doctor_id: o.doctor_id ?? state.constants.docId,
                  doctor_name: ROLE_USERS.doctor.full_name,
                  hospital_name: 'Dhaka Central Hospital',
                  priority: o.priority ?? 'standard',
                  order_status: o.status,
                  booked_at: o.booked_at,
                  accepted_at: o.accepted_at ?? null,
                  collection_type: o.collection_type ?? 'walk_in',
                  collection_address: o.collection_address ?? null,
                  collection_window: o.collection_window ?? null,
                  item_id: item.id,
                  test_id: item.test_id,
                  test_code: 'CBC',
                  test_name: 'Complete Blood Count',
                  sample_status: item.sample_status,
                  specimen_barcode: item.specimen_barcode ?? 'ACC-1001',
                  sample_rejection_reason: item.sample_rejection_reason ?? null,
                  sample_rejected_at: item.sample_rejected_at ?? null,
                  collected_at: item.collected_at ?? null,
                  report_id: rep?.id ?? null,
                  report_status: rep?.status ?? null,
                  report_code: rep?.report_code ?? null,
                  report_file_id: null,
                  report_authored_by: rep?.authored_by ?? null,
                  report_version_no: rep?.version_no ?? 1,
                  report_is_current: true,
                });
              }
            }
            return json(200, flatRows);
          }

          case 'get_laboratory_report_archive':
            return json(200, state.labReports.map((r) => ({
              ...r,
              report_id: r.id,
              patient_name: ROLE_USERS.citizen.full_name,
            })));

          case 'accept_lab_order': {
            const ord = state.labOrders.find((o) => o.id === args.p_order_id);
            if (!ord) return json(404, { message: 'Order not found' });
            ord.status = 'in_progress';
            ord.accepted_at = new Date().toISOString();
            return json(200, ord);
          }

          case 'advance_lab_sample': {
            const item = state.labOrderItems.find((i) => i.id === args.p_item_id);
            if (!item) return json(404, { message: 'Item not found' });
            const orderNext: Record<string, string> = { ordered: 'collected', collected: 'in_lab', in_lab: 'analyzed' };
            item.sample_status = orderNext[String(item.sample_status)] ?? 'analyzed';
            if (item.sample_status === 'collected') item.collected_at = new Date().toISOString();
            return json(200, item);
          }

          case 'create_lab_report': {
            const { uid } = requireAuth();
            if (!('p_is_critical' in args)) {
              return json(400, { message: 'create_lab_report must pass p_is_critical' });
            }
            const rep = {
              id: state.nextUuid('lr000000-0000-4000-8000'),
              order_id: args.p_order_id,
              test_id: args.p_test_id,
              patient_id: ROLE_USERS.citizen.id,
              report_code: `LAB-${state.labReports.length + 100}`,
              result_json: args.p_result_json,
              status: 'completed',
              is_critical_value: Boolean(args.p_is_critical),
              authored_by: uid,
              version_no: 1,
              is_current: true,
              test_name: 'Complete Blood Count',
              created_at: new Date().toISOString(),
            };
            state.labReports.push(rep);
            return json(200, rep);
          }

          case 'verify_lab_report': {
            const { uid } = requireAuth();
            const rep = state.labReports.find((r) => r.id === args.p_report_id);
            if (!rep) return json(404, { message: 'Report not found' });
            if (rep.authored_by === uid) {
              return json(400, { message: 'A second independent lab reviewer must verify this report' });
            }
            rep.status = 'verified';
            return json(200, rep);
          }

          case 'deliver_lab_report': {
            const rep = state.labReports.find((r) => r.id === args.p_report_id);
            if (!rep) return json(404, { message: 'Report not found' });
            rep.status = 'delivered';
            const ord = state.labOrders.find((o) => o.id === rep.order_id);
            if (ord) ord.status = 'completed';
            return json(200, rep);
          }

          case 'get_public_bed_availability':
            return json(200, state.hospitalBeds
              .filter((b) => b.status === 'available' && b.citizen_visible)
              .map((b) => ({
                hospital_id: b.hospital_id,
                hospital_name: 'Dhaka Central Hospital',
                city: 'Dhaka',
                category: b.category,
                available_count: 1,
                total_count: 1,
              })));

          case 'request_bed': {
            const { uid } = requireAuth();
            const reqRow = {
              id: state.nextUuid('br000000-0000-4000-8000'),
              hospital_id: args.p_hospital_id,
              patient_id: uid,
              patient_name_snapshot: state.profiles[uid]?.full_name ?? 'Patient',
              category: args.p_category,
              status: 'requested',
              reason: args.p_reason,
              is_emergency: Boolean(args.p_is_emergency),
              requested_from: args.p_requested_from,
              contact_name: args.p_contact_name,
              contact_phone: args.p_contact_phone,
              hospital: { name: 'Dhaka Central Hospital', city: 'Dhaka' },
            };
            state.bedRequests.push(reqRow);
            return json(200, reqRow);
          }

          case 'approve_bed_request': {
            const { role } = requireAuth();
            if (role !== 'hospital') return json(403, { message: 'Hospital role required' });
            const br = state.bedRequests.find((r) => r.id === args.p_request_id);
            if (!br) return json(404, { message: 'Bed request not found' });
            const bed = state.hospitalBeds.find((b) => b.hospital_id === br.hospital_id && b.category === br.category && b.status === 'available');
            if (!bed) return json(400, { message: 'No matching bed available' });
            br.status = 'approved';
            bed.status = 'reserved';
            const reservation = {
              id: state.nextUuid('res00000-0000-4000-8000'),
              hospital_id: br.hospital_id,
              bed_id: bed.id,
              request_id: br.id,
              status: 'reserved',
              reserved_at: new Date().toISOString(),
            };
            state.bedReservations.push(reservation);
            return json(200, reservation);
          }

          case 'admit_bed_reservation': {
            const reservation = state.bedReservations.find((r) => r.id === args.p_reservation_id);
            if (!reservation) return json(404, { message: 'Reservation not found' });
            reservation.status = 'admitted';
            const br = state.bedRequests.find((r) => r.id === reservation.request_id);
            const bed = state.hospitalBeds.find((b) => b.id === reservation.bed_id);
            if (bed) bed.status = 'occupied';
            const admission = {
              id: state.nextUuid('ad000000-0000-4000-8000'),
              hospital_id: reservation.hospital_id,
              patient_id: br?.patient_id ?? ROLE_USERS.citizen.id,
              patient_name_snapshot: br?.patient_name_snapshot ?? ROLE_USERS.citizen.full_name,
              doctor_id: state.constants.docId,
              bed_id: reservation.bed_id,
              admission_reason: br?.reason ?? 'Isolation observation',
              status: 'admitted',
              admitted_at: new Date().toISOString(),
            };
            state.admissions.push(admission);
            return json(200, admission);
          }

          case 'discharge_admission': {
            const adm = state.admissions.find((a) => a.id === args.p_admission_id);
            if (!adm) return json(404, { message: 'Admission not found' });
            adm.status = 'discharged';
            adm.discharged_at = new Date().toISOString();
            const bed = state.hospitalBeds.find((b) => b.id === adm.bed_id);
            if (bed) bed.status = 'cleaning';
            return json(200, adm);
          }

          case 'set_hospital_bed_status': {
            const bed = state.hospitalBeds.find((b) => b.id === args.p_bed_id);
            if (!bed) return json(404, { message: 'Bed not found' });
            bed.status = String(args.p_status);
            return json(200, bed);
          }

          case 'trigger_emergency_sos': {
            const { uid } = requireAuth();
            if (!('p_city' in args)) return json(400, { message: 'trigger_emergency_sos must use 5-arg signature' });
            const em = {
              id: state.nextUuid('em000000-0000-4000-8000'),
              reporter_id: uid,
              type: args.p_type ?? 'medical',
              status: 'active',
              lat: Number(args.p_lat ?? 23.7937),
              lng: Number(args.p_lng ?? 90.4066),
              address: args.p_address ?? 'Banani Road 11, Dhaka',
              city: 'Dhaka',
              notes: args.p_notes ?? null,
              assigned_ambulance_id: null,
              assigned_hospital_id: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            state.emergencies.push(em);
            return json(200, em);
          }

          case 'get_my_active_emergency': {
            const { uid } = requireAuth();
            const active = state.emergencies.filter((e) => e.reporter_id === uid && !['resolved', 'cancelled'].includes(String(e.status)));
            return json(200, active.slice(0, 1));
          }

          case 'get_emergency_medical_id': {
            requireAuth();
            return json(200, [{
              emergency_id: args.p_emergency_id,
              full_name: ROLE_USERS.citizen.full_name,
              blood_group: 'O+',
              allergies: ['Penicillin'],
              chronic_conditions: ['Asthma'],
              active_medications: ['Salbutamol Inhaler'],
              emergency_contacts: [{ name: 'Nabil Volunteer', phone: '+8801710000099', relation: 'Sibling' }],
            }]);
          }

          case 'get_emergency_operator_feed': {
            const { role } = requireAuth();
            if (!['emergency_operator', 'admin', 'super_admin'].includes(role)) return json(403, { message: 'Forbidden' });
            return json(200, state.emergencies.filter((e) => !['resolved', 'cancelled'].includes(String(e.status))));
          }

          case 'get_emergency_dispatch_candidates':
            return json(200, state.ambulances.map((a) => ({
              ambulance_id: a.id,
              vehicle_no: a.vehicle_no,
              ambulance_type: a.type,
              hospital_name: 'Dhaka Central Hospital',
              distance_km: 1.4,
              location_updated_at: a.location_updated_at,
            })));

          case 'get_emergency_operator_dispatch': {
            const disp = state.emergencyDispatches.find((d) => d.emergency_id === args.p_emergency_id && d.status !== 'cancelled' && d.status !== 'declined');
            return json(200, disp ?? null);
          }

          case 'get_my_ambulance': {
            const { uid } = requireAuth();
            return json(200, state.ambulances.filter((a) => a.driver_id === uid));
          }

          case 'get_hospital_er_candidates':
            return json(200, state.hospitals.filter((h) => h.verification === 'verified'));

          case 'dispatch_nearest_ambulance': {
            const em = state.emergencies.find((e) => e.id === args.p_emergency_id);
            if (!em) return json(404, { message: 'Emergency not found' });
            const disp = {
              id: state.nextUuid('ed000000-0000-4000-8000'),
              emergency_id: em.id,
              ambulance_id: state.constants.ambId,
              driver_id: ROLE_USERS.ambulance_driver.id,
              status: 'offered',
              distance_km: 1.4,
              offered_at: new Date().toISOString(),
              expires_at: new Date(Date.now() + 90_000).toISOString(),
            };
            state.emergencyDispatches.push(disp);
            return json(200, disp);
          }

          case 'dispatch_required_emergency_agencies': {
            const em = state.emergencies.find((e) => e.id === args.p_emergency_id);
            if (!em) return json(404, { message: 'Emergency not found' });
            const ad = {
              id: state.nextUuid('ag000000-0000-4000-8000'),
              emergency_id: em.id,
              agency_id: state.constants.agencyId,
              agency_name: 'Dhaka Metro Fire & EMS',
              agency_type: 'fire',
              dispatch_status: 'offered', // Exact SQL column name from 0041/0046!
              priority: 'high',
              distance_km: 1.8,
              requested_at: new Date().toISOString(),
              expires_at: new Date(Date.now() + 180_000).toISOString(),
              responded_at: null,
              assigned_member_id: null,
              emergency_type: em.type,
              emergency_status: em.status,
              emergency_lat: em.lat,
              emergency_lng: em.lng,
              emergency_address: em.address,
            };
            state.agencyDispatches.push(ad);
            return json(200, [ad]);
          }

          case 'get_emergency_agency_dispatches':
            return json(200, state.agencyDispatches.filter((d) => d.emergency_id === args.p_emergency_id).map((d) => ({ ...d, dispatch_id: d.id })));

          case 'get_my_emergency_agencies':
            return json(200, state.agencies.map((a) => ({ agency_id: a.id, agency_name: a.name, agency_type: a.agency_type, city: a.city, phone: a.phone })));

          case 'get_my_emergency_agency_dispatches':
            return json(200, state.agencyDispatches.map((d) => ({ ...d, dispatch_id: d.id })));

          case 'acknowledge_emergency_agency_dispatch': {
            const { uid } = requireAuth();
            const d = state.agencyDispatches.find((x) => x.id === args.p_dispatch_id);
            if (!d) return json(404, { message: 'Dispatch not found' });
            d.dispatch_status = 'acknowledged';
            d.assigned_member_id = uid;
            d.responded_at = new Date().toISOString();
            return json(200, { ...d, status: 'acknowledged' });
          }

          case 'update_emergency_agency_dispatch': {
            const d = state.agencyDispatches.find((x) => x.id === args.p_dispatch_id);
            if (!d) return json(404, { message: 'Dispatch not found' });
            d.dispatch_status = String(args.p_status);
            return json(200, { ...d, status: d.dispatch_status });
          }

          case 'get_my_emergency_dispatches':
            return json(200, state.emergencyDispatches.map((d) => {
              const em = state.emergencies.find((e) => e.id === d.emergency_id);
              return {
                dispatch_id: d.id,
                emergency_id: d.emergency_id,
                dispatch_status: d.status,
                emergency_status: em?.status ?? 'active',
                emergency_type: em?.type ?? 'medical',
                emergency_lat: em?.lat ?? 23.79,
                emergency_lng: em?.lng ?? 90.4,
                emergency_address: em?.address ?? 'Banani Road 11, Dhaka',
                distance_km: d.distance_km ?? 1.4,
                offered_at: d.offered_at,
                expires_at: d.expires_at,
              };
            }));

          case 'accept_emergency_dispatch': {
            const d = state.emergencyDispatches.find((x) => x.id === args.p_dispatch_id);
            if (!d) return json(404, { message: 'Dispatch not found' });
            d.status = 'accepted';
            const em = state.emergencies.find((e) => e.id === d.emergency_id);
            if (em) {
              em.status = 'dispatched';
              em.assigned_ambulance_id = d.ambulance_id;
              em.assigned_hospital_id = state.constants.hospId;
            }
            return json(200, em ?? d);
          }

          case 'update_emergency_status': {
            const em = state.emergencies.find((e) => e.id === args.p_emergency_id);
            if (!em) return json(404, { message: 'Emergency not found' });
            em.status = String(args.p_status);
            return json(200, em);
          }

          case 'get_hospital_incoming_emergencies': {
            const { role } = requireAuth();
            if (role !== 'hospital') return json(403, { message: 'Hospital role required' });
            return json(200, state.emergencies.filter((e) => e.assigned_hospital_id === state.constants.hospId && !['resolved', 'cancelled'].includes(String(e.status))));
          }

          case 'hospital_resolve_arrived_emergency': {
            const { role } = requireAuth();
            if (role !== 'hospital') return json(403, { message: 'Hospital role required' });
            const em = state.emergencies.find((e) => e.id === args.p_emergency_id);
            if (!em) return json(404, { message: 'Emergency not found' });
            em.status = 'resolved';
            return json(200, em);
          }

          case 'get_public_blood_requests':
            return json(200, state.bloodRequests);

          case 'get_blood_broadcasts_for_donor':
            return json(200, state.bloodRequests.map((r) => ({
              request_id: r.id,
              hospital_id: r.hospital_id,
              hospital_name: r.hospital_name,
              hospital_city: r.hospital_city,
              hospital_address: 'Dhaka Medical Area',
              blood_group: r.blood_group,
              units: r.units,
              units_remaining: r.units_remaining ?? r.units,
              urgency: r.urgency,
              broadcast_mode: r.broadcast_mode ?? 'normal',
              status: r.status,
              needed_by: r.needed_by,
              broadcast_expires_at: state.constants.futureSlot,
              response_count: state.bloodResponses.filter((x) => x.request_id === r.id).length,
              donor_target_count: 2,
              notes: r.notes,
              created_at: r.created_at,
            })));

          case 'get_my_blood_broadcast_responses':
            return json(200, state.bloodResponses);

          case 'offer_blood_broadcast_response': {
            const { uid } = requireAuth();
            const reqRow = state.bloodRequests.find((r) => r.id === args.p_request_id);
            const id = state.nextUuid('bbresp00-0000-4000-8000');
            const resp = {
              id,
              response_id: id,
              request_id: args.p_request_id,
              donor_id: uid,
              status: 'offered',
              broadcast_mode: reqRow?.broadcast_mode ?? 'urgent',
              blood_group: reqRow?.blood_group ?? 'O+',
              hospital_name: reqRow?.hospital_name ?? 'Dhaka Central Hospital',
              hospital_city: reqRow?.hospital_city ?? 'Dhaka',
              hospital_address: 'Dhaka Medical Area',
              needed_by: reqRow?.needed_by ?? state.constants.futureSlot,
              created_at: new Date().toISOString(),
            };
            state.bloodResponses.push(resp);
            return json(200, resp);
          }

          case 'create_hospital_blood_broadcast': {
            const { role } = requireAuth();
            if (role !== 'hospital') return json(403, { message: 'Hospital role required' });
            const reqRow = {
              id: state.nextUuid('breq0000-0000-4000-8000'),
              hospital_id: args.p_hospital_id,
              hospital_name: 'Dhaka Central Hospital',
              hospital_city: 'Dhaka',
              patient_name: args.p_patient_name,
              blood_group: args.p_blood_group,
              units: args.p_units,
              units_remaining: args.p_units,
              urgency: args.p_urgency,
              broadcast_mode: args.p_broadcast_mode,
              status: 'open',
              needed_by: args.p_needed_by ?? state.constants.futureSlot,
              notes: args.p_notes ?? null,
              created_at: new Date().toISOString(),
            };
            state.bloodRequests.push(reqRow);
            return json(200, reqRow);
          }

          case 'get_hospital_blood_broadcasts':
            return json(200, state.bloodRequests.filter((r) => r.hospital_id === args.p_hospital_id));

          case 'get_hospital_blood_broadcast_responses':
            return json(200, state.bloodResponses.filter((r) => r.request_id === args.p_request_id));

          case 'get_blood_bank_offers':
            return json(200, state.bloodOffers);

          case 'get_blood_bank_donor_commitments':
            return json(200, []);

          case 'get_organ_network_stats':
          case 'get_organ_stats':
            return json(200, {
              donors: state.organDonors.filter((d) => d.status === 'active').length,
              waiting: state.organRecipients.filter((r) => r.status === 'waiting').length,
              proposed: state.organMatches.filter((m) => m.status === 'proposed').length,
              accepted: state.organMatches.filter((m) => m.status === 'accepted').length,
              transplanted: state.organMatches.filter((m) => m.status === 'transplanted').length,
              byOrgan: [],
            });

          case 'register_organ_donor_pledge': {
            const { uid } = requireAuth();
            const donor = {
              id: state.nextUuid('od000000-0000-4000-8000'),
              profile_id: uid,
              blood_group: args.p_blood_group,
              organs: args.p_organs,
              hla: args.p_hla ?? [],
              consent: 'pending',
              status: 'active',
              city: args.p_city ?? 'Dhaka',
              age: args.p_age ?? 29,
              medical_eligibility: args.p_medical_eligibility ?? null,
              consent_file_id: args.p_consent_file_id ?? null,
              created_at: new Date().toISOString(),
            };
            state.organDonors.push(donor);
            return json(200, donor);
          }

          case 'update_organ_consent':
          case 'grant_organ_donor_consent': {
            const { role } = requireAuth();
            if (!['organ_authority', 'admin', 'super_admin'].includes(role)) return json(403, { message: 'Forbidden' });
            const d = state.organDonors.find((x) => x.id === args.p_donor_id);
            if (!d) return json(404, { message: 'Donor not found' });
            d.consent = String(args.p_consent ?? 'granted');
            if (args.p_file_id !== undefined && args.p_file_id !== null) d.consent_file_id = args.p_file_id;
            return json(200, d);
          }

          case 'register_organ_recipient': {
            const { role } = requireAuth();
            if (!['organ_authority', 'hospital', 'admin', 'super_admin'].includes(role)) return json(403, { message: 'Forbidden' });
            if (!('p_meld_score' in args)) return json(400, { message: 'register_organ_recipient must pass p_meld_score' });
            const rec = {
              id: state.nextUuid('or000000-0000-4000-8000'),
              profile_id: ROLE_USERS.citizen.id,
              blood_group: args.p_blood_group,
              organ_needed: args.p_organ_needed,
              urgency: args.p_urgency,
              meld_score: args.p_meld_score ?? null,
              priority_score: 92,
              hospital_id: args.p_hospital_id ?? state.constants.hospId,
              hla: args.p_hla ?? [],
              status: 'waiting',
              diagnosis: args.p_diagnosis ?? 'End-stage liver disease',
              created_at: new Date().toISOString(),
            };
            state.organRecipients.push(rec);
            return json(200, rec);
          }

          case 'run_organ_matching': {
            const donor = state.organDonors.find((d) => d.id === args.p_donor);
            const rec = state.organRecipients[0];
            if (!donor || !rec) return json(200, 0);
            const match = {
              id: state.nextUuid('om000000-0000-4000-8000'),
              donor_id: donor.id,
              recipient_id: rec.id,
              organ: rec.organ_needed,
              compatibility_score: 94,
              blood_compatible: true,
              hla_score: 32,
              distance_km: 4.5,
              status: 'proposed',
              transit_stage: 'pending',
              created_at: new Date().toISOString(),
            };
            state.organMatches.push(match);
            return json(200, 1);
          }

          case 'review_organ_match': {
            const m = state.organMatches.find((x) => x.id === args.p_match_id);
            if (!m) return json(404, { message: 'Match not found' });
            m.status = args.p_approve ? 'accepted' : 'rejected';
            return json(200, m);
          }

          case 'update_organ_transit': {
            const m = state.organMatches.find((x) => x.id === args.p_match_id);
            if (!m) return json(404, { message: 'Match not found' });
            m.transit_stage = args.p_stage;
            m.transit_notes = args.p_notes ?? null;
            return json(200, m);
          }

          case 'create_transplant_schedule': {
            const sched = {
              id: state.nextUuid('ts000000-0000-4000-8000'),
              match_id: args.p_match_id,
              hospital_id: args.p_hospital_id,
              scheduled_at: args.p_scheduled_at,
              status: 'scheduled',
              created_at: new Date().toISOString(),
            };
            state.transplantSchedules.push(sched);
            return json(200, sched);
          }

          case 'update_transplant_schedule': {
            const sched = state.transplantSchedules.find((s) => s.id === args.p_schedule_id);
            if (!sched) return json(404, { message: 'Schedule not found' });
            sched.status = String(args.p_status);
            if (sched.status === 'completed') {
              const m = state.organMatches.find((x) => x.id === sched.match_id);
              if (m) {
                m.status = 'transplanted';
                m.transit_stage = 'transplanted';
              }
            }
            return json(200, sched);
          }

          case 'get_my_conversations':
            return json(200, state.conversations);

          case 'get_or_create_appointment_conversation':
            return json(200, state.conversations[0]);

          case 'get_anonymized_cohort_stats': {
            const study = state.researchStudies.find((s) => s.id === args.p_study_id && s.status === 'approved');
            if (!study) return json(403, { message: 'Study not approved' });
            return json(200, [
              { region_id: String(args.p_region || 'Dhaka'), diagnosis: String(args.p_diagnosis || 'Asthma'), patient_count: 14 },
            ]);
          }

          case 'get_pending_facilities':
            return json(200, state.hospitals.filter((h) => h.verification === 'pending').map((h) => ({
              kind: 'hospital',
              id: h.id,
              name: h.name,
              city: h.city,
              license_no: h.license_no,
              owner_id: h.owner_id,
              owner_name: ROLE_USERS.volunteer.full_name,
              verification: h.verification,
              created_at: state.constants.nowIso,
            })));

          case 'verify_facility': {
            const { role } = requireAuth();
            if (!['admin', 'super_admin'].includes(role)) return json(403, { message: 'Admin role required' });
            const hosp = state.hospitals.find((h) => h.id === args.p_facility_id);
            if (hosp) hosp.verification = String(args.p_status);
            return json(200, null);
          }

          case 'get_admin_research_overview':
            return json(200, {
              studies: state.researchStudies.map((s) => ({
                ...s,
                researcher_name: ROLE_USERS.researcher.full_name,
              })),
              query_audits: [],
              settings: [],
            });

          case 'admin_review_research_study': {
            const { role } = requireAuth();
            if (!['admin', 'super_admin'].includes(role)) return json(403, { message: 'Admin role required' });
            const st = state.researchStudies.find((s) => s.id === args.p_study_id);
            if (st) {
              st.status = args.p_status;
              st.scope_region = args.p_scope_region;
            }
            return json(200, 'ok');
          }

          case 'get_admin_anomalies': {
            const { role } = requireAuth();
            if (!['admin', 'super_admin'].includes(role)) return json(403, { message: 'Admin role required' });
            return json(200, {
              ai_rate_limit_hits: 3,
              sos_last_hour: state.emergencies.length,
              pending_erasure_requests: 0,
              er_diversion_hospitals: 0,
            });
          }

          case 'get_gov_analytics_overview': {
            const { role } = requireAuth();
            if (!['government', 'researcher', 'admin', 'super_admin'].includes(role)) {
              return json(403, { message: 'Forbidden' });
            }
            return json(200, {
              citizens: 15,
              doctors: state.doctors.length,
              hospitals: state.hospitals.filter((h) => h.verification === 'verified').length,
              appointmentsToday: state.appointments.length,
              activeEmergencies: state.emergencies.filter((e) => !['resolved', 'cancelled'].includes(String(e.status))).length,
              bloodUnits: 10,
              waitingRecipients: state.organRecipients.length,
              activeDonors: state.organDonors.length,
              weeklyAppointments: [{ label: 'W1', count: 12 }],
              bloodByGroup: { 'O+': 6, 'A+': 4 },
              regionalOccupancy: [{ city: 'Dhaka', occupancyPct: 50 }],
            });
          }

          case 'get_admin_users':
            return json(200, Object.values(state.profiles));

          case 'get_admin_fleet':
            return json(200, state.ambulances);

          case 'admin_list_pending_governance':
            return json(200, { pending_payments: [], pending_claims: [], erasure_requests: [] });

          case 'get_my_doctor_refill_requests':
          case 'get_doctor_refill_requests':
            return json(200, state.prescriptionRefills);

          case 'get_my_dependent_profiles':
            return json(200, []);

          case 'get_doctor_inpatient_admissions':
            return json(200, state.admissions.map((a) => ({ ...a, admission_id: a.id, hospital_name: 'Dhaka Central Hospital', patient_name: a.patient_name_snapshot })));

          case 'get_hospital_all_lab_orders':
            return json(200, []);

          case 'sync_my_mfa_status':
          case 'refresh_my_blood_donor_eligibility':
            return json(200, true);

          default:
            return json(200, []);
        }
      } catch {
        return json(401, { message: 'Authentication required' });
      }
    }

    // 4. Supabase PostgREST Table queries
    if (url.pathname.includes('/rest/v1/')) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
      const table = url.pathname.split('/rest/v1/')[1] ?? '';
      const filters = parseQueryFilters(url);
      const body = req.method() === 'POST' || req.method() === 'PATCH' ? (req.postDataJSON?.() ?? {}) : {};

      if (table === 'profiles') {
        if (req.method() === 'GET') {
          return pgrstRespond(applyRowFilters(Object.values(state.profiles), filters));
        }
        return json(200, callerRole ? state.profiles[ROLE_USERS[callerRole].id] : {});
      }
      if (table === 'doctors' || table === 'doctor_directory') {
        return pgrstRespond(applyRowFilters(state.doctors, filters));
      }
      if (table === 'doctor_schedules') {
        const days = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          id: `ds000000-0000-4000-8000-00000000000${weekday}`,
          doctor_id: state.constants.docId,
          weekday,
          start_time: '08:00:00',
          end_time: '22:00:00',
          slot_minutes: 15,
          is_active: true,
          type: 'clinic',
        }));
        return pgrstRespond(applyRowFilters(days, filters));
      }
      if (table === 'departments') {
        return pgrstRespond([{ id: 'dep-1', hospital_id: state.constants.hospId, name: 'Internal Medicine' }]);
      }
      if (table === 'hospitals') return pgrstRespond(applyRowFilters(state.hospitals, filters));
      if (table === 'pharmacies') return pgrstRespond(applyRowFilters(state.pharmacies, filters));
      if (table === 'pharmacy_inventory') {
        const rows = applyRowFilters(state.pharmacyInventory, filters).map((v) => ({
          ...v,
          medicine: state.medicines.find((m) => m.id === v.medicine_id) ?? null,
        }));
        return pgrstRespond(rows);
      }
      if (table === 'medicines') return pgrstRespond(applyRowFilters(state.medicines, filters));
      if (table === 'laboratories') return pgrstRespond(applyRowFilters(state.laboratories, filters));
      if (table === 'lab_tests') return pgrstRespond(applyRowFilters(state.labTests, filters));
      if (table === 'lab_qc_logs') return pgrstRespond([]);
      if (table === 'blood_banks') return pgrstRespond(applyRowFilters(state.bloodBanks, filters));
      if (table === 'blood_inventory') {
        const rows = applyRowFilters(state.bloodInventory, filters).map((r) => ({
          ...r,
          blood_banks: { name: 'Dhaka Central Blood Bank', city: 'Dhaka', lat: 23.75, lng: 90.38 },
        }));
        return pgrstRespond(rows);
      }
      if (table === 'blood_donors') return pgrstRespond(applyRowFilters(state.bloodDonors, filters));
      if (table === 'blood_requests') return pgrstRespond(applyRowFilters(state.bloodRequests, filters));
      if (table === 'blood_unit_bags') return pgrstRespond([]);
      if (table === 'blood_donor_deferrals') return pgrstRespond([]);
      if (table === 'hospital_beds') return pgrstRespond(applyRowFilters(state.hospitalBeds, filters));
      if (table === 'hospital_bed_requests' || table === 'bed_requests') return pgrstRespond(applyRowFilters(state.bedRequests, filters));
      if (table === 'hospital_bed_reservations' || table === 'bed_reservations') return pgrstRespond(applyRowFilters(state.bedReservations, filters));
      if (table === 'admissions') return pgrstRespond(applyRowFilters(state.admissions, filters));
      if (table === 'medical_records') return pgrstRespond(applyRowFilters(state.medicalRecords, filters));
      if (table === 'vaccinations') return pgrstRespond([]);
      if (table === 'medication_reminders') return pgrstRespond([]);
      if (table === 'clinical_referrals') return pgrstRespond([]);
      if (table === 'patient_dependents') return pgrstRespond([]);
      if (table === 'patient_clinical_profiles') {
        return pgrstRespond(applyRowFilters(Object.values(state.clinicalProfiles), filters));
      }
      if (table === 'prescription_pharmacy_shares') {
        const rows = applyRowFilters(state.prescriptionShares, filters).map((s) => ({
          ...s,
          pharmacy: { id: state.constants.pharmId, name: 'MedSphere Care Pharmacy', city: 'Dhaka', delivery_enabled: true },
        }));
        return pgrstRespond(rows);
      }
      if (table === 'prescription_substitutions') {
        const rows = applyRowFilters(state.prescriptionSubstitutions, filters).map((s) => ({
          ...s,
          suggested_medicine: state.medicines.find((m) => m.id === s.suggested_medicine_id) ?? null,
          pharmacy: { name: 'MedSphere Care Pharmacy' },
        }));
        return pgrstRespond(rows);
      }
      if (table === 'prescription_refill_requests') return pgrstRespond(applyRowFilters(state.prescriptionRefills, filters));
      if (table === 'lab_order_items') return pgrstRespond(applyRowFilters(state.labOrderItems, filters));
      if (table === 'organ_donors') {
        return pgrstRespond(applyRowFilters(state.organDonors, filters).map((d) => ({
          ...d,
          profiles: { full_name: state.profiles[String(d.profile_id)]?.full_name ?? 'Donor' },
        })));
      }
      if (table === 'organ_matches') {
        return pgrstRespond(applyRowFilters(state.organMatches, filters).map((m) => {
          const d = state.organDonors.find((x) => x.id === m.donor_id);
          const r = state.organRecipients.find((x) => x.id === m.recipient_id);
          return {
            ...m,
            organ_donors: { hla: d?.hla ?? [], profiles: { full_name: state.profiles[String(d?.profile_id ?? '')]?.full_name ?? 'Donor' } },
            organ_recipients: { priority_score: r?.priority_score ?? 90, meld_score: r?.meld_score ?? null, hospital_id: r?.hospital_id ?? state.constants.hospId, hla: r?.hla ?? [], profiles: { full_name: ROLE_USERS.citizen.full_name } },
          };
        }));
      }
      if (table === 'transplant_schedules') {
        return pgrstRespond(applyRowFilters(state.transplantSchedules, filters).map((s) => {
          const m = state.organMatches.find((x) => x.id === s.match_id);
          return { ...s, hospitals: { name: 'Dhaka Central Hospital' }, organ_matches: { organ: m?.organ ?? 'liver' } };
        }));
      }
      if (table === 'ambulances') return pgrstRespond(applyRowFilters(state.ambulances, filters));
      if (table === 'emergencies') return pgrstRespond(applyRowFilters(state.emergencies, filters));
      if (table === 'messages') {
        if (req.method() === 'POST') {
          const rowBody = (Array.isArray(body) ? body[0] : body) as JsonRecord;
          const msg = {
            id: state.nextUuid('msg00000-0000-4000-8000'),
            conversation_id: rowBody.conversation_id,
            sender_id: callerUser?.id ?? rowBody.sender_id,
            body: rowBody.body,
            created_at: new Date().toISOString(),
          };
          state.messages.push(msg);
          return pgrstRespond([msg]);
        }
        return pgrstRespond(applyRowFilters(state.messages, filters));
      }
      if (table === 'research_studies') {
        if (req.method() === 'POST') {
          const st = {
            id: state.nextUuid('rs000000-0000-4000-8000'),
            researcher_id: callerUser?.id,
            title: (body as JsonRecord).title,
            purpose: (body as JsonRecord).purpose,
            status: 'pending',
            scope_region: null,
            created_at: new Date().toISOString(),
          };
          state.researchStudies.push(st);
          return pgrstRespond([st]);
        }
        return pgrstRespond(applyRowFilters(state.researchStudies, filters));
      }
      if (table === 'notifications') {
        if (req.method() === 'PATCH') return pgrstRespond([]);
        return pgrstRespond(state.notifications);
      }
      if (table === 'files') {
        if (req.method() === 'POST') {
          return pgrstRespond([{ id: state.nextUuid('fl000000-0000-4000-8000') }]);
        }
        return pgrstRespond([]);
      }
      if (table === 'audit_logs') return pgrstRespond(state.auditLogs);
      if (table === 'doctor_credentials' || table === 'hospital_doctor_requests' || table === 'emergency_agencies' || table === 'emergency_agency_members' || table === 'system_settings') {
        return pgrstRespond([]);
      }
      return pgrstRespond([]);
    }

    return route.continue();
  });
}

async function signInAsRole(page: Page, role: RoleName) {
  if (page.url().startsWith('http')) {
    await page.goto('/reset');
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
  }
  await page.goto('/login');
  await page.locator('#email').fill(ROLE_USERS[role].email);
  await page.locator('#password').fill('ValidPassword123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${ROLE_HOME[role].replace(/\//g, '\\/')}`), { timeout: 15_000 });
}

test.describe('Cross-Role Connections & Multi-Hop Chain Verification', () => {
  test.beforeEach(() => {
    test.setTimeout(90_000);
  });

  test('verifies all 15 roles land on their dashboards cleanly and unauthorized role gates fail closed', async ({ page }) => {
    test.setTimeout(180_000);
    const state = createSharedBackendState();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('ERR_FAILED')) {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    await installStatefulBackend(page, state);

    for (const role of ALL_ROLES) {
      await signInAsRole(page, role);
      await expect(page.locator('#main')).toBeVisible();
      await expect(page.getByText('Something went wrong')).toHaveCount(0);
      await expect(page.getByText('Unauthorized access')).toHaveCount(0);
    }

    // Volunteer can access Blood Network, Organ Registry, and Emergency SOS
    await signInAsRole(page, 'volunteer');
    await page.goto('/app/organ-registry');
    await expect(page).toHaveURL(/\/app\/organ-registry/);
    await page.goto('/app/emergency');
    await expect(page).toHaveURL(/\/app\/emergency/);
    // Volunteer cannot enter Admin console (RoleGate renders Access restricted fail-closed UI)
    await page.goto('/app/admin');
    await expect(page.getByText('Access restricted')).toBeVisible();

    // Government can access /app/research for oversight, without Study Submission form
    await signInAsRole(page, 'government');
    await page.goto('/app/research');
    await expect(page.getByText('Ethics Governance View')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit Proposal' })).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Chain 1 & 2: Citizen books -> Doctor consults & prescribes -> Citizen shares -> Pharmacy requests substitution -> Doctor approves -> Pharmacy dispenses -> Citizen receipt & billing', async ({ page }) => {
    const state = createSharedBackendState();
    await installStatefulBackend(page, state);

    // 1. Citizen books appointment
    await signInAsRole(page, 'citizen');
    await page.goto('/app/directory');
    await page.getByRole('searchbox', { name: /Search doctors/i }).fill('Tariq');
    await page.getByRole('button', { name: 'Find Doctor' }).click();
    await page.getByRole('button', { name: 'Book Appointment' }).first().click();
    await page.getByRole('button', { name: /\d{1,2}:\d{2}/ }).first().click();
    await page.getByRole('button', { name: 'Confirm Booking' }).click();
    await expect.poll(() => state.appointments.length).toBe(1);

    // 2. Doctor advances appointment and records consultation + Amoxicillin prescription
    await signInAsRole(page, 'doctor');
    await page.getByRole('button', { name: 'Advance' }).first().click();
    await expect(page.getByText('confirmed', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Advance' }).first().click();
    await expect(page.getByText('checked in', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'View EHR' }).first().click();
    await page.getByRole('button', { name: 'Encounter', exact: true }).click();
    await page.getByLabel('Diagnosis / working diagnosis').fill('Acute bacterial sinusitis');
    await page.getByLabel('Medicine', { exact: true }).fill('Amox');
    await page.getByRole('button', { name: /Amoxicillin 500mg/i }).click();
    await page.getByLabel('Dosage', { exact: true }).fill('500mg');
    await page.getByLabel('Frequency', { exact: true }).fill('1+0+1');
    await page.getByRole('button', { name: 'Add medicine' }).click();
    await page.getByLabel(/High-severity CDS override justification/i).fill('Tolerated previously per patient');
    await page.getByRole('button', { name: 'Complete encounter & save' }).click();
    await expect.poll(() => state.prescriptions.length).toBe(1);

    // 3. Citizen shares prescription with verified pharmacy (delivery enabled)
    await signInAsRole(page, 'citizen');
    await page.goto('/app/records');
    await page.locator('select').filter({ hasText: 'Select verified pharmacy' }).selectOption(state.constants.pharmId);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect.poll(() => state.prescriptionShares.length).toBe(1);
    expect(state.rpcCalls.some((c) => c.fn === 'share_prescription_with_pharmacy' && 'p_delivery_requested' in c.args)).toBe(true);

    // 4. Pharmacy marks Ready and requests Cefixime substitution for out-of-stock Amoxicillin
    await signInAsRole(page, 'pharmacy');
    await expect(page.getByText('Amoxicillin 500mg', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Mark Ready' }).click();
    await expect.poll(() => state.prescriptionShares[0]?.status).toBe('ready');

    await page.getByRole('button', { name: /Request Substitution/i }).click();
    await page.getByLabel('Search equivalent / generic medicine').fill('Cef');
    await page.getByRole('button', { name: /Cefixime 200mg/i }).click();
    await page.getByPlaceholder(/Prescribed brand out of stock/i).fill('Out of stock for Amoxicillin 500mg');
    await page.getByRole('button', { name: 'Send to Prescriber' }).click();
    await expect.poll(() => state.prescriptionSubstitutions.length).toBe(1);

    // 5. Doctor approves the substitution in EHR modal
    await signInAsRole(page, 'doctor');
    await page.getByRole('button', { name: 'View EHR' }).first().click();
    await page.getByRole('button', { name: 'Prescriptions', exact: true }).click();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect.poll(() => state.prescriptionSubstitutions[0]?.status).toBe('approved');

    // 6. Pharmacy fulfills the updated prescription
    await signInAsRole(page, 'pharmacy');
    await page.getByRole('button', { name: /Full Dispense/i }).click();
    await expect.poll(() => state.prescriptionShares[0]?.status).toBe('fulfilled');

    // 7. Citizen sees fulfilled receipt & Care Ledger charge in Medical Records
    await signInAsRole(page, 'citizen');
    await page.goto('/app/records');
    await expect(page.getByText('RCP-99102')).toBeVisible();
  });

  test('Chain 3 & 4: Critical Lab Order -> Lab Report -> 2nd Reviewer Verify & Deliver; Isolation Bed Booking -> Admit -> Discharge -> Clean -> Available', async ({ page }) => {
    const state = createSharedBackendState();
    const homeOrderId = state.nextUuid('lo000000-0000-4000-8000');
    const homeItemId = state.nextUuid('li000000-0000-4000-8000');
    state.labOrders.push({
      id: homeOrderId,
      patient_id: ROLE_USERS.citizen.id,
      doctor_id: state.constants.docId,
      lab_id: state.constants.labId,
      priority: 'urgent',
      status: 'pending',
      collection_type: 'home_phlebotomy',
      collection_address: 'House 18, Banani, Dhaka',
      collection_window: '08:00 - 10:00 AM',
      booked_at: state.constants.nowIso,
      lab_name: 'Pulse Diagnostics Lab',
      lab_city: 'Dhaka',
      items: [],
    });
    state.labOrderItems.push({
      id: homeItemId,
      order_id: homeOrderId,
      test_id: state.constants.testCbcId,
      sample_status: 'ordered',
      specimen_barcode: 'ACC-2026-88',
    });

    await installStatefulBackend(page, state);

    // 1. Lab accepts home phlebotomy order, advances specimen, and submits critical report
    await signInAsRole(page, 'laboratory');
    await expect(page.getByText('Home Phlebotomy')).toBeVisible();
    await expect(page.getByText(/House 18, Banani, Dhaka/)).toBeVisible();
    await page.getByRole('button', { name: 'Accept order' }).click();
    await page.getByRole('button', { name: /Advance/i }).click();
    await page.getByRole('button', { name: /Advance/i }).click();
    await page.getByRole('button', { name: /Advance/i }).click();
    await page.getByRole('button', { name: 'Create report' }).click();
    await page.getByLabel('Flag as Critical / Panic Value').check();
    await page.getByLabel('Result value').fill('2.1');
    await page.getByRole('button', { name: 'Save report' }).click();
    await expect.poll(() => state.labReports.length).toBe(1);
    expect(state.rpcCalls.some((c) => c.fn === 'create_lab_report' && c.args.p_is_critical === true)).toBe(true);

    // Same author cannot self-verify (button reads 'Awaiting independent reviewer')
    await expect(page.getByRole('button', { name: 'Awaiting independent reviewer' })).toBeDisabled();

    // Independent verifier verifies and publishes report (author changed to second tech)
    state.labReports[0]!.authored_by = ROLE_USERS.admin.id;
    await page.reload();
    await page.getByRole('button', { name: 'Verify', exact: true }).first().click();
    await expect.poll(() => state.labReports[0]?.status).toBe('verified');
    await page.getByRole('button', { name: 'Publish', exact: true }).first().click();
    await expect.poll(() => state.labReports[0]?.status).toBe('delivered');

    // 2. Citizen books Isolation bed (no 'general' bed exists — UI must auto-select 'isolation')
    await signInAsRole(page, 'citizen');
    await page.goto('/app/bed-booking');
    await page.locator('input[type="datetime-local"]').fill('2026-12-01T10:00');
    await page.getByPlaceholder('Admission reason').fill('Airborne isolation observation');
    await page.getByRole('button', { name: 'Submit bed request' }).click();
    await expect.poll(() => state.bedRequests.length).toBe(1);
    expect(state.bedRequests[0]?.category).toBe('isolation');

    // 3. Hospital approves, admits, discharges, and turns bed from cleaning -> available
    await signInAsRole(page, 'hospital');
    await page.goto('/app/hospital/beds');
    await page.getByRole('button', { name: 'Approve & reserve' }).click();
    await expect.poll(() => state.bedReservations.length).toBe(1);
    await page.getByRole('button', { name: 'Admit' }).click();
    await expect.poll(() => state.admissions.length).toBe(1);
    await page.getByRole('button', { name: 'Discharge & move bed to cleaning' }).click();
    await expect.poll(() => state.hospitalBeds[0]?.status).toBe('cleaning');
    await page.getByRole('button', { name: /Mark Clean \/ Available/i }).click();
    await expect.poll(() => state.hospitalBeds[0]?.status).toBe('available');
  });

  test('Chain 5, 6 & 7: SOS Multi-Role Dispatch + ER Pre-Alert; Blood Broadcast + Volunteer; Organ Transplant Chain', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'], { origin: 'http://127.0.0.1:4173' });
    await context.setGeolocation({ latitude: 23.7937, longitude: 90.4066 });
    await page.addInitScript(() => {
      const geoMock = {
        getCurrentPosition: (success: (pos: { coords: { latitude: number; longitude: number; accuracy: number } }) => void) =>
          success({ coords: { latitude: 23.7937, longitude: 90.4066, accuracy: 15 } }),
        watchPosition: () => 1,
        clearWatch: () => undefined,
      };
      Object.defineProperty(navigator, 'geolocation', { value: geoMock, configurable: true });
    });
    const state = createSharedBackendState();
    await installStatefulBackend(page, state);

    // Chain 5: Citizen triggers Accident SOS -> Operator dispatches ambulance + agency -> Driver arrives -> Agency completes -> Hospital resolves with Medical ID
    await signInAsRole(page, 'citizen');
    await page.goto('/app/emergency');
    await page.getByRole('button', { name: /Accident Road/i }).click();
    await page.getByRole('button', { name: 'Trigger Accident emergency SOS' }).click();
    await expect.poll(() => state.emergencies.length).toBe(1);
    expect(state.edgeCalls.some((e) => e.fn === 'emergency-ably-event' && e.body.action === 'sos_created')).toBe(true);

    await signInAsRole(page, 'emergency_operator');
    await page.getByRole('button', { name: /Select SOS-/i }).first().click();
    await page.getByRole('button', { name: /Offer nearest available ambulance/i }).click();
    await expect.poll(() => state.emergencyDispatches.length).toBe(1);
    await page.getByRole('button', { name: 'Dispatch required services' }).click();
    await expect.poll(() => state.agencyDispatches.length).toBe(1);

    await signInAsRole(page, 'ambulance_driver');
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect.poll(() => state.emergencies[0]?.status).toBe('dispatched');
    await page.getByRole('button', { name: /On scene/i }).click();
    await page.getByRole('button', { name: 'Start transport' }).click();
    await page.getByRole('button', { name: /Arrived/i }).click();
    await expect.poll(() => state.emergencies[0]?.status).toBe('arrived');

    // Agency Responder receives SQL dispatch_status='offered', normalized cleanly to UI status
    await signInAsRole(page, 'emergency_responder');
    await page.getByRole('button', { name: 'Acknowledge' }).click();
    await page.getByRole('button', { name: 'En route' }).click();
    await page.getByRole('button', { name: 'On scene' }).click();
    await page.getByRole('button', { name: 'Complete response' }).click();
    await expect.poll(() => state.agencyDispatches[0]?.dispatch_status).toBe('completed');

    await signInAsRole(page, 'hospital');
    await expect(page.getByText(/Incoming Emergency ER Pre-Alerts/i)).toBeVisible();
    await page.getByRole('button', { name: 'Medical ID' }).click();
    await expect(page.getByText(/Penicillin/)).toBeVisible();
    await page.getByRole('button', { name: 'Mark Arrived Case Resolved' }).click();
    await expect.poll(() => state.emergencies[0]?.status).toBe('resolved');

    // Chain 6: Blood Bank sees 'partially_fulfilled' request + Volunteer responds to Blood Broadcast
    await signInAsRole(page, 'blood_bank');
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await expect(page.getByText('Trauma Ward Partial Case')).toBeVisible();

    await signInAsRole(page, 'volunteer');
    await page.goto('/app/blood-network');
    await expect(page.getByText('ELIGIBLE NOW')).toBeVisible();
    await page.getByRole('button', { name: /I can help|I can respond now/i }).first().click();
    await expect.poll(() => state.bloodResponses.length).toBe(1);

    // Chain 7: Citizen pledges Organ Donor -> Organ Authority grants consent, registers Liver recipient with MELD 31, matches, transits, schedules & completes
    await signInAsRole(page, 'citizen');
    await page.goto('/app/organ-registry');
    await page.getByLabel('Blood Group').selectOption('O+');
    await page.getByRole('button', { name: 'Liver', exact: true }).click();
    await page.locator('#citizen-consent-file').setInputFiles({
      name: 'consent.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%mock'),
    });
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'Confirm Organ Donation Pledge' }).click();
    await expect.poll(() => state.organDonors.length).toBe(1);

    await signInAsRole(page, 'organ_authority');
    await page.getByRole('tab', { name: 'Register recipient' }).click();
    await page.getByPlaceholder('e.g. MS-123456').fill(ROLE_USERS.citizen.dhi);
    await page.getByLabel('Blood group').selectOption('O+');
    await page.getByLabel('Organ needed').selectOption('liver');
    await page.getByLabel('Medical urgency').selectOption('critical');
    await page.getByLabel('MELD score (6–40, optional)').fill('31');
    await page.getByLabel('Transplant hospital (optional)').selectOption(state.constants.hospId);
    await page.getByRole('button', { name: 'Add to waiting list' }).click();
    await expect.poll(() => state.organRecipients.length).toBe(1);
    expect(state.rpcCalls.some((c) => c.fn === 'register_organ_recipient' && c.args.p_meld_score === 31)).toBe(true);

    await page.getByRole('tab', { name: 'Donor registry & engine' }).click();
    await page.getByRole('button', { name: 'Verify & grant consent' }).click();
    await page.getByRole('button', { name: 'Run matching engine' }).click();
    await expect.poll(() => state.organMatches.length).toBe(1);

    await page.getByRole('tab', { name: 'Match review' }).click();
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByLabel('Clinical review notes (required)').fill('Crossmatch negative; cleared for liver transplant.');
    await page.getByRole('button', { name: 'Accept & notify' }).click();
    await expect.poll(() => state.organMatches[0]?.status).toBe('accepted');

    await page.locator('select[aria-label="Filter by status"]').selectOption('accepted');
    await page.getByRole('button', { name: 'Schedule transplant' }).click();
    await page.locator('input[type="datetime-local"]').fill('2026-12-05T09:00');
    await page.getByRole('button', { name: 'Confirm schedule' }).click();
    await expect.poll(() => state.transplantSchedules.length).toBe(1);

    await page.getByRole('tab', { name: 'Transplant schedules' }).click();
    await page.getByRole('button', { name: 'Mark completed' }).click();
    await expect.poll(() => state.organMatches[0]?.transit_stage).toBe('transplanted');
  });

  test('Chain 8 & 9: Care Messages conversation switching resets state cleanly; Researcher -> Admin -> Gov loop', async ({ page }) => {
    const state = createSharedBackendState();
    await installStatefulBackend(page, state);

    // Chain 8: Care Messages conversation switch does not leak prior thread or break when Ably is offline
    await signInAsRole(page, 'citizen');
    await page.goto('/app/messages');
    await expect(page.locator('.whitespace-pre-wrap', { hasText: 'Please monitor morning peak flow.' })).toBeVisible();
    await page.getByRole('button', { name: /Farhana Chemist/i }).click();
    await expect(page.locator('.whitespace-pre-wrap', { hasText: 'Your prescription parcel is packed.' })).toBeVisible();
    await expect(page.locator('.whitespace-pre-wrap', { hasText: 'Please monitor morning peak flow.' })).toHaveCount(0);
    await page.getByLabel('Care message').fill('Thank you, picking up at 5 PM.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.whitespace-pre-wrap', { hasText: 'Thank you, picking up at 5 PM.' })).toBeVisible();

    // Chain 9: Researcher -> Admin -> Gov loop
    await signInAsRole(page, 'researcher');
    await page.getByPlaceholder('e.g. Asthma Trends').fill('Dhaka Dengue Early Trends');
    await page.getByPlaceholder('Describe how data will be used safely...').fill('K-anonymous regional surveillance only.');
    await page.getByRole('button', { name: 'Submit Proposal' }).click();
    await expect.poll(() => state.researchStudies.length).toBe(2);

    await signInAsRole(page, 'admin');
    await expect(page.getByText('AI quota hits: 3')).toBeVisible();
    await expect(page.getByText('Chattogram Hope Clinic')).toBeVisible();
    await page.getByRole('button', { name: 'Verify' }).first().click();
    await expect.poll(() => state.hospitals[1]?.verification).toBe('verified');

    await page.getByRole('tab', { name: 'Research Ethics & Quotas' }).click();
    await expect(page.getByText('Dhaka Dengue Early Trends')).toBeVisible();

    await page.getByRole('tab', { name: 'Payments, Claims & GDPR' }).click();
    await expect(page.getByText(/GDPR/i).first()).toBeVisible();

    await signInAsRole(page, 'government');
    await expect(page.getByText(/National public health overview/i)).toBeVisible();
  });
});
