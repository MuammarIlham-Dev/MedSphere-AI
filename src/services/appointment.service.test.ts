import { describe, it, expect, vi, beforeEach } from 'vitest';
import { appointmentService } from './appointment.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: {
      getUser: vi.fn(),
    }
  }
}));

describe('appointment.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('valid booking passes correct duration to RPC', async () => {
    const mockRpc = vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: { id: 'app-123' }, error: null } as never);
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'p1' } }, error: null } as never);
    
    await appointmentService.book({
      doctor_id: 'd1',
      hospital_id: 'h1',
      scheduled_at: '2026-10-03T10:00:00Z',
      type: 'video',
      duration_min: 30,
      reason: 'Checkup'
    });

    expect(mockRpc).toHaveBeenCalledWith('book_appointment', {
      p_doctor_id: 'd1',
      p_hospital_id: 'h1',
      p_scheduled_at: '2026-10-03T10:00:00Z',
      p_type: 'video',
      p_duration_min: 30,
      p_reason: 'Checkup'
    });
  });

  it('throws error if auth is missing', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: null }, error: null } as never);
    
    await expect(appointmentService.book({
      doctor_id: 'd1',
      hospital_id: 'h1',
      scheduled_at: '2026-10-03T10:00:00Z',
      type: 'video',
      duration_min: 30
    })).rejects.toThrow('Not signed in');
  });

  it('rejects unauthorized booking transition', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: null, error: new Error('Unauthorized') } as never);
    
    await expect(appointmentService.setStatus('app-123', 'completed')).rejects.toThrow('Unauthorized');
  });

  it('uses scoped 0040 RPCs for mine, todayQueue, and reschedule', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    await appointmentService.mine();
    await appointmentService.todayQueue('doc-1');
    await appointmentService.reschedule('apt-1', '2026-12-01T10:00:00Z');

    expect(supabase.rpc).toHaveBeenCalledWith('get_my_appointments');
    expect(supabase.rpc).toHaveBeenCalledWith('get_doctor_today_queue', {
      p_doctor_id: 'doc-1',
      p_day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(supabase.rpc).toHaveBeenCalledWith('reschedule_appointment', {
      p_appointment_id: 'apt-1',
      p_scheduled_at: '2026-12-01T10:00:00Z',
    });
  });

  it('fetches and submits patient appointment feedback safely', async () => {
    expect(await appointmentService.getMyFeedback([])).toEqual([]);
    expect(supabase.from).not.toHaveBeenCalled();

    const inFn = vi.fn().mockResolvedValueOnce({
      data: [{ id: 'fb-1', appointment_id: 'apt-1', rating: 5, comment: 'Clear instructions' }],
      error: null,
    });
    const single = vi.fn().mockResolvedValueOnce({
      data: { id: 'fb-1', appointment_id: 'apt-1', rating: 5, comment: 'Clear instructions' },
      error: null,
    });
    vi.mocked(supabase.from)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ in: inFn }) } as never)
      .mockReturnValueOnce({
        upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }),
      } as never);

    const feedbackList = await appointmentService.getMyFeedback(['apt-1']);
    expect(feedbackList).toHaveLength(1);

    const saved = await appointmentService.submitFeedback({
      appointmentId: 'apt-1',
      rating: 5,
      comment: '  Clear instructions  ',
    });
    expect(saved.rating).toBe(5);
  });

  it('attaches pre-visit intake, referral, and dependent context and loads public reviews', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'apt-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: [{ rating: 5, comment: 'Very attentive', reviewer_label: 'Nadia', created_at: '2026-11-28T00:00:00Z' }], error: null } as never);

    await appointmentService.attachContext({
      appointmentId: 'apt-1',
      intakeJson: { symptomDuration: '3 days', currentMedications: 'None', allergiesConfirmed: true },
      referralId: 'ref-1',
      dependentId: 'dep-1',
    });

    expect(supabase.rpc).toHaveBeenCalledWith('attach_appointment_context', {
      p_appointment_id: 'apt-1',
      p_intake_json: { symptomDuration: '3 days', currentMedications: 'None', allergiesConfirmed: true },
      p_referral_id: 'ref-1',
      p_dependent_id: 'dep-1',
    });

    const reviews = await appointmentService.getDoctorPublicReviews('doc-1');
    expect(supabase.rpc).toHaveBeenCalledWith('get_doctor_public_reviews', { p_doctor_id: 'doc-1' });
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.reviewer_label).toBe('Nadia');
  });
});
