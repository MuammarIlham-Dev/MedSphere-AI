import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSlots } from '@/lib/utils';
import type { DoctorSchedule } from '@/types';
import { doctorService, type TimeSlot } from './doctor.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
  },
}));

const clinicSchedule: DoctorSchedule = {
  id: 'schedule-1',
  doctor_id: 'doctor-1',
  weekday: 4,
  start_time: '09:00:00',
  end_time: '10:00:00',
  slot_minutes: 20,
  type: 'clinic',
  is_active: true,
};

describe('generateSlots', () => {
  it('uses configured intervals and excludes other weekdays', () => {
    vi.setSystemTime(new Date('2099-01-01T00:00:00Z'));
    const slots = generateSlots([
      clinicSchedule,
      { ...clinicSchedule, id: 'other-day', weekday: 5, type: 'video' },
    ], [], '2099-01-08');

    const times = slots.map((s: TimeSlot) => {
      // The start string is formatted as `YYYY-MM-DDTHH:mm:00+06:00`.
      // We can just extract the time part directly from the string to avoid timezone drift in tests.
      return s.start.substring(11, 16);
    });
    expect(times).toEqual(['03:00', '03:20', '03:40']);
    expect(slots.every((slot: TimeSlot) => slot.type === 'clinic' && slot.available)).toBe(true);
  });

  it('marks a persisted appointment as unavailable', () => {
    vi.setSystemTime(new Date('2099-01-01T00:00:00Z'));
    const initialSlots = generateSlots([clinicSchedule], [], '2099-01-08');
    const booked = initialSlots[1]?.start ?? '';
    const slots = generateSlots([clinicSchedule], [booked], '2099-01-08');

    expect(slots[1]?.available).toBe(false);
    expect(slots.filter((slot: TimeSlot) => slot.available)).toHaveLength(2);
  });
});

describe('doctor.service 0042 inpatient and affiliation workflows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles hospital affiliation, inpatient admissions, care entries, lab orders, and structured discharge', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    const affiliationChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const careEntriesChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    vi.mocked(supabase.from)
      .mockReturnValueOnce(affiliationChain as never)
      .mockReturnValueOnce(careEntriesChain as never);

    await doctorService.myAffiliationRequests('d1');
    await doctorService.requestHospitalAffiliation('h1', ' ICU privileges ');
    await doctorService.inpatientAdmissions();
    await doctorService.inpatientCareEntries('adm-1');
    await doctorService.addInpatientCareEntry({
      admissionId: 'adm-1',
      entryType: 'mar',
      medicationName: ' Ceftriaxone ',
      dose: ' 1g IV ',
      marStatus: 'given',
      notes: ' Tolerated well ',
    });
    await doctorService.createInpatientLabOrder({
      admissionId: 'adm-1',
      labId: 'lab-1',
      priority: 'high',
      testIds: ['test-1', 'test-2'],
    });
    await doctorService.dischargeInpatient({
      admissionId: 'adm-1',
      notes: ' Discharged stable ',
      summary: {
        primary_diagnosis: ' Community pneumonia ',
        hospital_course: ' IV antibiotics ',
        follow_up_instructions: ' Return in 1 week ',
      },
      stayFeeBdt: 3200,
    });

    expect(supabase.from).toHaveBeenCalledWith('hospital_doctor_requests');
    expect(supabase.from).toHaveBeenCalledWith('inpatient_care_entries');
    expect(supabase.rpc).toHaveBeenCalledWith('request_hospital_affiliation', {
      p_hospital_id: 'h1',
      p_notes: 'ICU privileges',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('get_doctor_inpatient_admissions');
    expect(supabase.rpc).toHaveBeenCalledWith('add_inpatient_care_entry', {
      p_admission_id: 'adm-1',
      p_entry_type: 'mar',
      p_vitals: {},
      p_medication_name: 'Ceftriaxone',
      p_dose: '1g IV',
      p_mar_status: 'given',
      p_notes: 'Tolerated well',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('create_lab_order_for_inpatient', {
      p_admission_id: 'adm-1',
      p_lab_id: 'lab-1',
      p_priority: 'high',
      p_test_ids: ['test-1', 'test-2'],
    });
    expect(supabase.rpc).toHaveBeenCalledWith('discharge_admission', {
      p_admission_id: 'adm-1',
      p_discharge_notes: 'Discharged stable',
      p_discharge_summary: {
        primary_diagnosis: 'Community pneumonia',
        hospital_course: 'IV antibiotics',
        follow_up_instructions: 'Return in 1 week',
      },
      p_stay_fee_bdt: 3200,
    });
  });
});
