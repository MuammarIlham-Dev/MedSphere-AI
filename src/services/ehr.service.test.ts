import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ehrService } from './ehr.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
    storage: { from: vi.fn() },
  },
}));

describe('ehr.service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps an empty lab report result safely', async () => {
    const limit = vi.fn().mockResolvedValue({ data: [], error: null });
    const eq = vi.fn().mockReturnValue({ limit });
    const select = vi.fn().mockReturnValue({ eq });
    (supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ select });
    await expect(ehrService.labReports('patient-1')).resolves.toEqual([]);
    expect(supabase.from).toHaveBeenCalledWith('lab_orders');
  });

  it('sends the structured encounter payload to the canonical RPC', async () => {
    const mockRpc = (supabase.rpc as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: 'record-123', error: null });
    await ehrService.recordConsultation({
      appointmentId: 'app-1',
      title: 'Consultation note',
      diagnosis: 'Flu',
      notes: 'Rest',
      prescriptionNotes: 'Take after food',
      prescriptionItems: [],
      vitals: { temperature_c: 38.2, heart_rate_bpm: 96 },
      subjectiveNotes: 'Fever for two days',
      objectiveNotes: 'Febrile',
      assessmentNotes: 'Likely viral illness',
      carePlan: 'Hydration and rest',
      followUpAt: null,
      followUpInstructions: '',
    });
    expect(mockRpc).toHaveBeenCalledWith('record_consultation', expect.objectContaining({
      p_appointment_id: 'app-1',
      p_vitals: { temperature_c: 38.2, heart_rate_bpm: 96 },
      p_subjective_notes: 'Fever for two days',
      p_assessment_notes: 'Likely viral illness',
    }));
  });

  it('creates a lab order through the protected encounter RPC', async () => {
    const mockRpc = (supabase.rpc as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: { id: 'order-1' }, error: null });
    await ehrService.createLabOrder({
      appointmentId: 'app-1', labId: 'lab-1', priority: 'high', testIds: ['test-1']
    });
    expect(mockRpc).toHaveBeenCalledWith('create_lab_order_for_encounter', {
      p_appointment_id: 'app-1',
      p_lab_id: 'lab-1',
      p_priority: 'high',
      p_test_ids: ['test-1'],
    });
  });

  it('handles encounter context, lab document signed URLs, and prescription sharing RPCs', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ appointment_id: 'app-1', patient_name: 'Nadia' }], error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'share-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: { status: 'revoked' }, error: null } as never);

    const ctx = await ehrService.encounterContext('app-1');
    expect(ctx?.patient_name).toBe('Nadia');
    await ehrService.labReportHistory('rep-1');
    await ehrService.labReportAccessHistory('rep-1');
    await ehrService.sharePrescription('rx-1', 'ph-1');
    await ehrService.cancelPrescriptionShare('share-1');

    (supabase.functions.invoke as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { signedUrl: 'https://signed.example/doc.pdf' },
      error: null,
    });
    expect(await ehrService.openLabReportDocument('rep-1')).toBe('https://signed.example/doc.pdf');
  });

  it('loads medical records, populated lab reports, medicines, pharmacies, shares, and medication reminders', async () => {
    const limit = vi.fn()
      .mockResolvedValueOnce({ data: [{ id: 'rec-1', title: 'Visit' }], error: null })
      .mockResolvedValueOnce({ data: [{ id: 'ord-1' }], error: null })
      .mockResolvedValueOnce({ data: [{ id: 'med-1', name: 'Napa' }], error: null })
      .mockResolvedValueOnce({ data: [{ id: 'ph-1', name: 'HealthPharma', city: 'Dhaka' }], error: null })
      .mockResolvedValueOnce({
        data: [{ id: 'sh-1', prescription_id: 'rx-1', pharmacy_id: 'ph-1', status: 'shared', pharmacy: [{ id: 'ph-1', name: 'HealthPharma', city: 'Dhaka' }] }],
        error: null,
      })
      .mockResolvedValueOnce({ data: [{ id: 't1', code: 'CBC', name: 'CBC' }], error: null })
      .mockResolvedValueOnce({ data: [{ id: 'lab-1', name: 'Central Lab', city: 'Dhaka' }], error: null });

    const order = vi.fn().mockImplementation(() => ({
      limit,
      order: vi.fn().mockReturnValue({ limit }),
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve({
          data: [
            {
              id: 'rep-1',
              report_code: 'LR-1',
              status: 'delivered',
              result_json: {},
              created_at: '2026-11-27T00:00:00Z',
              file_id: null,
              version_no: 1,
              is_current: true,
              amendment_reason: null,
              lab_tests: { name: 'CBC' },
            },
          ],
          error: null,
        }).then(res),
    }));

    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: 'rem-1' }, error: null }) }) }),
      delete: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
      order,
      limit,
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);

    expect(await ehrService.records('p1')).toHaveLength(1);
    const reports = await ehrService.labReports('p1');
    expect(reports[0]?.test_name).toBe('CBC');
    expect(await ehrService.searchMedicines('Na')).toHaveLength(1);
    expect(await ehrService.pharmacies()).toHaveLength(1);
    const shares = await ehrService.prescriptionShares('p1');
    expect(shares[0]?.pharmacy?.name).toBe('HealthPharma');
    await ehrService.labTests();
    await ehrService.laboratories();
    await ehrService.createMedicationReminder('p1', { label: 'Morning', times: ['08:00'], start_date: '2026-11-27' });
    await ehrService.deleteMedicationReminder('rem-1');
  });

  it('manages patient clinical profile, safety summary, vaccinations, refills, and pharmacy stock', async () => {
    const maybeSingle = vi.fn().mockResolvedValueOnce({
      data: { profile_id: 'p1', allergies: ['Penicillin'], chronic_conditions: ['Asthma'], insurance: { provider: 'MetLife' } },
      error: null,
    });
    const upsertSingle = vi.fn().mockResolvedValueOnce({
      data: { profile_id: 'p1', allergies: ['Penicillin'], chronic_conditions: ['Asthma'], insurance: { provider: 'MetLife' } },
      error: null,
    });
    const vacLimit = vi.fn().mockResolvedValueOnce({ data: [{ id: 'v1', vaccine_name: 'Tdap', dose_no: 1 }], error: null });
    const vacSingle = vi.fn().mockResolvedValueOnce({ data: { id: 'v2', vaccine_name: 'Hepatitis B', dose_no: 1 }, error: null });
    const vacDeleteEq = vi.fn().mockResolvedValueOnce({ data: null, error: null });
    const refillLimit = vi.fn().mockResolvedValueOnce({ data: [{ id: 'rf-1', status: 'pending' }], error: null });

    vi.mocked(supabase.from)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle }) }) } as never)
      .mockReturnValueOnce({ upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: upsertSingle }) }) } as never)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ order: vi.fn().mockReturnValue({ limit: vacLimit }) }) }) } as never)
      .mockReturnValueOnce({ insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: vacSingle }) }) } as never)
      .mockReturnValueOnce({ delete: vi.fn().mockReturnValue({ eq: vacDeleteEq }) } as never)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ order: vi.fn().mockReturnValue({ limit: refillLimit }) }) }) } as never);

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ patient_id: 'p1', allergies: ['Penicillin'], chronic_conditions: ['Asthma'] }], error: null } as never)
      .mockResolvedValueOnce({ data: [{ pharmacy_id: 'ph-1', total_items: 2, in_stock_items: 2, estimated_total_bdt: 150 }], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'rf-1', status: 'pending' }, error: null } as never)
      .mockResolvedValueOnce({ data: [{ id: 'rf-1', patient_name: 'Nadia' }], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'rf-1', status: 'approved' }, error: null } as never)
      .mockResolvedValueOnce({ data: { appointments: [], lab_orders: [] }, error: null } as never);

    expect((await ehrService.patientClinicalProfile('p1'))?.allergies).toEqual(['Penicillin']);
    await ehrService.upsertPatientClinicalProfile('p1', {
      allergies: ['Penicillin'],
      chronic_conditions: ['Asthma'],
      insurance: { provider: 'MetLife' },
    });
    expect(await ehrService.vaccinations('p1')).toHaveLength(1);
    await ehrService.addVaccination({
      patientId: 'p1',
      vaccine_name: 'Hepatitis B',
      dose_no: 1,
      administered_at: '2026-11-01',
    });
    await ehrService.deleteVaccination('v1');
    expect(await ehrService.myRefillRequests('p1')).toHaveLength(1);

    expect((await ehrService.encounterSafetyProfile('apt-1'))?.allergies).toEqual(['Penicillin']);
    expect(await ehrService.pharmacyStockForPrescription('rx-1')).toHaveLength(1);
    await ehrService.requestPrescriptionRefill('rx-1', 'Out of tablets');
    await ehrService.doctorRefillRequests();
    await ehrService.respondPrescriptionRefill('rf-1', true, 'Approved');
    expect(await ehrService.billingSummary()).toEqual({ appointments: [], lab_orders: [] });
  });

  it('validates patient vault uploads and creates signed URLs for patient documents', async () => {
    const badMime = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(
      ehrService.uploadPatientDocument('p1', badMime, { recordType: 'lab', title: 'Bad MIME' }),
    ).rejects.toThrow('Only PDF, JPG, or PNG documents are allowed');

    const tooLarge = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(tooLarge, 'size', { value: 11 * 1024 * 1024 });
    await expect(
      ehrService.uploadPatientDocument('p1', tooLarge, { recordType: 'lab', title: 'Huge PDF' }),
    ).rejects.toThrow('Document size must not exceed 10 MB');

    const goodPdf = new File(['%PDF-1.4'], 'scan report.pdf', { type: 'application/pdf' });
    const upload = vi.fn().mockResolvedValueOnce({ data: { path: 'p1/scan.pdf' }, error: null });
    const createSignedUrl = vi.fn().mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example/scan.pdf' }, error: null });
    vi.mocked(supabase.storage.from)
      .mockReturnValueOnce({ upload } as never)
      .mockReturnValueOnce({ createSignedUrl } as never);

    const fileSingle = vi.fn().mockResolvedValueOnce({ data: { id: 'file-1' }, error: null });
    vi.mocked(supabase.from).mockReturnValueOnce({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: fileSingle }) }),
    } as never);
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: 'rec-doc-1', error: null } as never)
      .mockResolvedValueOnce({ data: [{ bucket: 'documents', path: 'p1/scan.pdf' }], error: null } as never);

    expect(await ehrService.uploadPatientDocument('p1', goodPdf, { recordType: 'imaging', title: 'X-Ray' })).toBe('rec-doc-1');
    expect(await ehrService.openPatientDocument('file-1')).toBe('https://signed.example/scan.pdf');
    expect(supabase.rpc).toHaveBeenCalledWith('attach_patient_document_record', {
      p_file_id: 'file-1',
      p_record_type: 'imaging',
      p_title: 'X-Ray',
      p_notes: null,
    });
  });

  it('supports Track 4 dependents CRUD, citizen lab orders, referrals, payments, insurance claims, and GDPR export/erasure', async () => {
    const depLimit = vi.fn().mockResolvedValueOnce({ data: [{ id: 'dep-1', full_name: 'Ayaan', relation: 'child' }], error: null });
    const depInsertSingle = vi.fn().mockResolvedValueOnce({ data: { id: 'dep-2', full_name: 'Sara', relation: 'child' }, error: null });
    const depUpdateSingle = vi.fn().mockResolvedValueOnce({ data: { id: 'dep-2', full_name: 'Sara K', relation: 'child' }, error: null });
    const depDeleteEq = vi.fn().mockResolvedValueOnce({ data: null, error: null });
    const refLimit = vi.fn().mockResolvedValueOnce({ data: [{ id: 'ref-1', target_specialty: 'Cardiology', status: 'open' }], error: null });
    const wearableSingle = vi.fn().mockResolvedValueOnce({ data: { profile_id: 'p1', wearable_links: { connected: true } }, error: null });

    vi.mocked(supabase.from)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ order: vi.fn().mockReturnValue({ limit: depLimit }) }) }) } as never)
      .mockReturnValueOnce({ insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: depInsertSingle }) }) } as never)
      .mockReturnValueOnce({ update: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: depUpdateSingle }) }) }) } as never)
      .mockReturnValueOnce({ delete: vi.fn().mockReturnValue({ eq: depDeleteEq }) } as never)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ order: vi.fn().mockReturnValue({ limit: refLimit }) }) }) } as never)
      .mockReturnValueOnce({ upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: wearableSingle }) }) } as never);

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'ord-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: [{ order_id: 'ord-1', collection_type: 'home_collection' }], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'tx-1', invoice_number: 'INV-20261128-ABC123' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'cl-1', status: 'submitted' }, error: null } as never)
      .mockResolvedValueOnce({ data: { exported_at: '2026-11-28T00:00:00Z' }, error: null } as never)
      .mockResolvedValueOnce({ data: 'p1', error: null } as never);

    expect(await ehrService.dependents('p1')).toHaveLength(1);
    expect((await ehrService.addDependent('p1', { full_name: 'Sara', relation: 'child' })).id).toBe('dep-2');
    expect((await ehrService.updateDependent('dep-2', { full_name: 'Sara K' })).full_name).toBe('Sara K');
    await ehrService.deleteDependent('dep-2');
    expect(await ehrService.myReferrals('p1')).toHaveLength(1);
    await ehrService.updateWearableLinks('p1', { connected: true });

    await ehrService.createCitizenLabOrder({
      labId: 'lab-1',
      testIds: ['test-1'],
      collectionType: 'home_collection',
      collectionAddress: 'Banani Road 11',
      collectionWindow: '08:00-10:00',
      priority: 'high',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('create_citizen_lab_order', {
      p_lab_id: 'lab-1',
      p_test_ids: ['test-1'],
      p_collection_type: 'home_collection',
      p_collection_address: 'Banani Road 11',
      p_collection_window: '08:00-10:00',
      p_priority: 'high',
    });

    expect(await ehrService.myLabOrders()).toHaveLength(1);
    const tx = await ehrService.recordCarePayment({
      referenceType: 'appointment',
      referenceId: 'apt-1',
      paymentMethod: 'clinic_cash',
    });
    expect(tx.invoice_number).toMatch(/^INV-/);

    const claim = await ehrService.submitInsuranceClaim({
      referenceType: 'lab_order',
      referenceId: 'ord-1',
      notes: 'Annual check',
    });
    expect(claim.status).toBe('submitted');

    expect(await ehrService.exportPersonalHealthData()).toHaveProperty('exported_at');
    expect(await ehrService.requestAccountErasure('Moving away')).toBe('p1');
  });
});
