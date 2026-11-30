import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fhirService } from './fhir.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: vi.fn(),
    },
  },
}));

describe('fhir.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pushes a valid FHIR Observation for wearable heart rate', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: { success: true, message: 'ok' },
      error: null,
    });

    const res = await fhirService.syncWearableHeartRate(76, 'patient-1');

    expect(res).toEqual({ success: true, message: 'ok' });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('fhir-gateway', {
      body: expect.objectContaining({
        resourceType: 'Observation',
        status: 'final',
        subject: { reference: 'Patient/patient-1' },
        valueQuantity: expect.objectContaining({ value: 76, unit: 'beats/minute' }),
      }),
    });
  });

  it('raises structured ApiError on invocation failure or validation rejection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: null, error: new Error('network') });
    await expect(fhirService.pushResource({})).rejects.toMatchObject({ code: 'FHIR_SYNC_FAILED' });

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: { error: 'Bad FHIR' }, error: null });
    await expect(fhirService.pushResource({})).rejects.toMatchObject({ code: 'FHIR_VALIDATION_ERROR', message: 'Bad FHIR' });

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: null, error: null });
    await expect(fhirService.pushResource({})).rejects.toMatchObject({ code: 'FHIR_SYNC_FAILED' });
  });

  it('ingests arbitrary FHIR observations and exports a FHIR bundle', async () => {
    vi.mocked(supabase.functions.invoke)
      .mockResolvedValueOnce({ data: { success: true, message: 'ingested' }, error: null })
      .mockResolvedValueOnce({ data: { resourceType: 'Bundle', type: 'collection', entry: [] }, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('gateway down') });

    const obsRes = await fhirService.ingestObservation({
      patientId: 'p1',
      code: '59408-5',
      display: 'Oxygen saturation (SpO2)',
      value: 98,
      unit: '%',
    });
    expect(obsRes.success).toBe(true);
    expect(supabase.functions.invoke).toHaveBeenCalledWith('fhir-gateway', {
      body: expect.objectContaining({
        resourceType: 'Observation',
        valueQuantity: expect.objectContaining({ value: 98, unit: '%' }),
      }),
    });

    const bundle = await fhirService.exportBundle();
    expect(supabase.functions.invoke).toHaveBeenCalledWith('fhir-gateway', {
      body: { action: 'export_bundle' },
    });
    expect(bundle).toEqual({ resourceType: 'Bundle', type: 'collection', entry: [] });

    await expect(fhirService.exportBundle()).rejects.toMatchObject({ code: 'FHIR_EXPORT_FAILED' });
  });
});
