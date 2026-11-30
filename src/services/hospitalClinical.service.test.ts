import { describe, it, expect, vi, beforeEach } from 'vitest';
import { notificationService } from './notification.service';
import { hospitalService } from './hospital.service';
import { hospitalClinicalService } from './hospitalClinical.service';
import { hospitalOperationsService } from './hospitalOperations.service';
import { hospitalBloodService } from './hospitalBlood.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
  },
}));

describe('hospital & notification services', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('notificationService queries notifications table', async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);

    await notificationService.list();
    await notificationService.markAllRead('u1');
    expect(supabase.from).toHaveBeenCalledWith('notifications');
  });

  it('hospitalClinical, hospitalOperations, and hospitalBlood invoke their scoped RPCs', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    await hospitalClinicalService.queue('h1', true);
    await hospitalClinicalService.confirm('a1');
    await hospitalClinicalService.checkIn('a1');
    await hospitalClinicalService.noShow('a1', '  Late  ');

    await hospitalOperationsService.clinicians('h1');
    await hospitalOperationsService.rejectBedRequest('r1', '  Full  ');
    await hospitalOperationsService.assignAdmissionDoctor('adm-1', 'd1');
    await hospitalOperationsService.transferAdmission('adm-1', 'b2', '  Step down ', '  Notes ');
    await hospitalOperationsService.dischargeAdmission('adm-1', ' Stable ');

    await hospitalBloodService.requests('h1');
    await hospitalBloodService.create('h1', { patientName: 'Nadia', bloodGroup: 'O+', units: 2, urgency: 'high' });
    await hospitalBloodService.cancel('br-1');
    await hospitalBloodService.bankRequests('bank-1');
    await hospitalBloodService.fulfill('br-1', 'bank-1', 2);

    const depts = await hospitalService.getDepartments();
    expect(depts).toContain('ICU');

    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValueOnce({ data: { id: 'h1', name: 'DMC' }, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [{ city: 'Dhaka' }], error: null }).then(res),
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);

    expect((await hospitalService.getMyHospital('owner-1'))?.id).toBe('h1');
    expect(await hospitalService.getHospitalsByCity('Dhaka')).toHaveLength(1);
    expect(await hospitalService.getCities()).toEqual(['Dhaka']);
    expect(supabase.rpc).toHaveBeenCalledWith('hospital_mark_no_show', { p_appointment_id: 'a1', p_reason: 'Late' });
    expect(supabase.rpc).toHaveBeenCalledWith('transfer_admission', {
      p_admission_id: 'adm-1',
      p_target_bed_id: 'b2',
      p_reason: 'Step down',
      p_notes: 'Notes',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('fulfill_hospital_blood_request', {
      p_request_id: 'br-1',
      p_bank_id: 'bank-1',
      p_units: 2,
    });
  });

  it('supports 0042 hospital departments, ER status, walk-in triage, affiliation review, procedures, lab feed, and structured discharge', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    const deptOrder = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ name: 'Cardiology' }, { name: 'Emergency' }, { name: 'Cardiology' }], error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    const deptChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: deptOrder,
    };
    const opsChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };

    vi.mocked(supabase.from)
      .mockReturnValueOnce(deptChain as never)
      .mockReturnValueOnce(deptChain as never)
      .mockReturnValueOnce(opsChain as never)
      .mockReturnValueOnce(opsChain as never);

    expect(await hospitalService.getDepartments('h1')).toEqual(['Cardiology', 'Emergency']);
    expect(await hospitalService.getDepartments('h1')).toContain('ICU');

    await hospitalService.setHospitalErStatus('h1', true, 1);
    await hospitalClinicalService.walkInTriage({
      hospitalId: 'h1',
      patientDhi: ' DHI-1001 ',
      doctorId: 'd1',
      acuityLevel: 2,
      reason: ' Chest tightness ',
    });

    await hospitalOperationsService.affiliationRequests('h1');
    await hospitalOperationsService.reviewAffiliation('req-1', true, ' Approved ');
    await hospitalOperationsService.procedureSchedules('h1');
    await hospitalOperationsService.scheduleProcedure({
      hospitalId: 'h1',
      patientDhi: ' DHI-1001 ',
      doctorId: 'd1',
      otRoom: ' OT-1 ',
      procedureName: ' Appendectomy ',
      scheduledAt: '2026-12-01T10:00:00.000Z',
      notes: ' NPO ',
    });
    await hospitalOperationsService.allLabOrders('h1');
    await hospitalOperationsService.dischargeAdmission(
      'adm-1',
      ' Ready for home ',
      { primary_diagnosis: 'Pneumonia', hospital_course: 'IV therapy', follow_up_instructions: '7d clinic' },
      4500,
    );

    expect(supabase.rpc).toHaveBeenCalledWith('set_hospital_er_status', {
      p_hospital_id: 'h1',
      p_er_diversion: true,
      p_trauma_level: 1,
    });
    expect(supabase.rpc).toHaveBeenCalledWith('walk_in_triage_appointment', {
      p_hospital_id: 'h1',
      p_patient_dhi: 'DHI-1001',
      p_doctor_id: 'd1',
      p_acuity_level: 2,
      p_reason: 'Chest tightness',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('review_hospital_affiliation', {
      p_request_id: 'req-1',
      p_approve: true,
      p_notes: 'Approved',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('schedule_hospital_procedure', {
      p_hospital_id: 'h1',
      p_patient_dhi: 'DHI-1001',
      p_doctor_id: 'd1',
      p_ot_room: 'OT-1',
      p_procedure_name: 'Appendectomy',
      p_scheduled_at: '2026-12-01T10:00:00.000Z',
      p_notes: 'NPO',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('get_hospital_all_lab_orders', { p_hospital_id: 'h1' });
    expect(supabase.rpc).toHaveBeenCalledWith('discharge_admission', {
      p_admission_id: 'adm-1',
      p_discharge_notes: 'Ready for home',
      p_discharge_summary: {
        primary_diagnosis: 'Pneumonia',
        hospital_course: 'IV therapy',
        follow_up_instructions: '7d clinic',
      },
      p_stay_fee_bdt: 4500,
    });
  });
});
