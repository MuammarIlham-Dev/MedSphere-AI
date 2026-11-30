import { describe, it, expect, vi, beforeEach } from 'vitest';
import { aiService } from './ai.service';
import { supabase } from './supabase';

vi.mock('./supabase', () => ({
  supabase: {
    functions: {
      invoke: vi.fn(),
    },
  },
}));

describe('ai.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invokes ai-assistant for symptom_check, summarize_timeline, and forecast_demand', async () => {
    vi.mocked(supabase.functions.invoke)
      .mockResolvedValueOnce({ data: { guidance: 'Rest and hydrate', confidence: 'Medium', disclaimer: true }, error: null })
      .mockResolvedValueOnce({ data: { summary: 'Stable BP trend' }, error: null })
      .mockResolvedValueOnce({ data: { forecast: 'O+ demand rising', confidence: 'High' }, error: null });

    const s = await aiService.checkSymptoms({ symptoms: 'Fever', duration: '2 days', severity: 'mild' });
    const t = await aiService.summarizeTimeline([{ title: 'Checkup' }]);
    const f = await aiService.forecastDemand([{ blood_group: 'O+', units_available: 10 }]);

    expect(s.confidence).toBe('Medium');
    expect(t.summary).toBe('Stable BP trend');
    expect(f.confidence).toBe('High');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('ai-assistant', {
      body: { task: 'symptom_check', payload: { symptoms: 'Fever', duration: '2 days', severity: 'mild' } },
    });
  });

  it('throws sanitized ApiError on invocation failure or structured error payload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: null, error: new Error('500') });

    await expect(aiService.checkSymptoms({ symptoms: 'Headache', duration: '1d', severity: 'low' }))
      .rejects.toMatchObject({ code: 'AI_INVOCATION_FAILED' });

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: { error: 'Rate limit exceeded' }, error: null });

    await expect(aiService.summarizeTimeline([]))
      .rejects.toMatchObject({ code: 'AI_INTERNAL_ERROR', message: 'Rate limit exceeded' });
  });

  it('invokes ai-assistant for draft_soap_note and extract_report_summary', async () => {
    vi.mocked(supabase.functions.invoke)
      .mockResolvedValueOnce({
        data: {
          subjective: 'Dry cough for 4 days, mild fever.',
          objective: 'Temp 100.4F, SpO2 98%',
          assessment: 'Possible acute viral upper respiratory infection.',
          care_plan: 'Supportive hydration, antipyretics as needed, return precautions.',
          disclaimer: true,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          summary: 'Mild anemia noted with low hemoglobin.',
          biomarkers: [{ name: 'Hemoglobin', value: '10.8 g/dL', reference_range: '12.0-15.5 g/dL', status: 'low' }],
          takeaways: ['Hemoglobin is slightly below reference range'],
          disclaimer: 'Informational summary only. Review with a licensed clinician.',
        },
        error: null,
      });

    const soap = await aiService.draftSoapNote({
      bulletNotes: '4d dry cough, mild fever',
      vitals: { temp: '100.4F', spo2: '98%' },
      diagnosisHint: 'Viral URI',
    });
    const ocr = await aiService.extractReportSummary({
      documentTitle: 'CBC Lab Panel',
      rawText: 'Hemoglobin: 10.8 g/dL (Ref 12.0-15.5)',
    });

    expect(soap.subjective).toContain('Dry cough');
    expect(soap.care_plan).toContain('Supportive hydration');
    expect(ocr.biomarkers?.[0]?.name).toBe('Hemoglobin');
    expect(ocr.disclaimer).toContain('licensed clinician');
    expect(supabase.functions.invoke).toHaveBeenNthCalledWith(1, 'ai-assistant', {
      body: {
        task: 'draft_soap_note',
        payload: {
          bulletNotes: '4d dry cough, mild fever',
          vitals: { temp: '100.4F', spo2: '98%' },
          diagnosisHint: 'Viral URI',
        },
      },
    });
    expect(supabase.functions.invoke).toHaveBeenNthCalledWith(2, 'ai-assistant', {
      body: {
        task: 'extract_report_summary',
        payload: {
          documentTitle: 'CBC Lab Panel',
          rawText: 'Hemoglobin: 10.8 g/dL (Ref 12.0-15.5)',
        },
      },
    });
  });
});
