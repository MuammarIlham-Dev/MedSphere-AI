import { describe, it, expect, vi, afterEach } from 'vitest';
import { downloadIcs } from './calendar';
import type { Appointment } from '@/types';

describe('calendar ICS export', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds a valid VCALENDAR ICS blob and triggers download', async () => {
    let capturedBlob: Blob | null = null;
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:mock-ics';
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const apt: Appointment = {
      id: 'apt-42',
      patient_id: 'p1',
      doctor_id: 'd1',
      hospital_id: null,
      scheduled_at: '2026-11-28T10:00:00.000Z',
      day: '2026-11-28',
      duration_min: 30,
      type: 'video',
      status: 'confirmed',
      token_number: 7,
      reason: 'Follow-up',
      cancel_reason: null,
      created_at: '2026-11-27T00:00:00.000Z',
      doctor_name: 'Karim',
    };

    downloadIcs(apt);

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(capturedBlob).not.toBeNull();
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
      reader.readAsText(capturedBlob!);
    });
    expect(text).toContain('BEGIN:VCALENDAR');
    expect(text).toContain('UID:apt-42');
    expect(text).toContain('SUMMARY:Consultation with Karim');
    expect(text).toContain('DESCRIPTION:Consultation Type: video. Token: 7');

    URL.createObjectURL = origCreate;
  });
});
