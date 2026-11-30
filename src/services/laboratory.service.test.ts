import { describe, it, expect, vi, beforeEach } from 'vitest';
import { laboratoryService } from './laboratory.service';
import { hospitalLaboratoryService } from './hospitalLaboratory.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: {
      getUser: vi.fn(),
    },
    storage: {
      from: vi.fn(),
    },
    functions: {
      invoke: vi.fn(),
    },
  },
}));

describe('laboratory & hospitalLaboratory services', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('groups flat worklist rows by order_id and invokes hospital lab orders RPC', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({
        data: [
          {
            order_id: 'ord-1',
            appointment_id: 'apt-1',
            patient_id: 'p1',
            patient_name: 'Nadia',
            doctor_id: 'd1',
            doctor_name: 'Karim',
            hospital_name: 'Square',
            priority: 'urgent',
            order_status: 'accepted',
            booked_at: '2026-11-27T08:00:00Z',
            accepted_at: '2026-11-27T08:10:00Z',
            test_id: 't1',
            test_code: 'CBC',
            test_name: 'Complete Blood Count',
            sample_status: 'collected',
            collected_at: '2026-11-27T08:20:00Z',
            report_id: null,
            report_status: null,
            report_code: null,
            report_file_id: null,
            report_authored_by: null,
            report_version_no: 1,
            report_is_current: true,
          },
          {
            order_id: 'ord-1',
            appointment_id: 'apt-1',
            patient_id: 'p1',
            patient_name: 'Nadia',
            doctor_id: 'd1',
            doctor_name: 'Karim',
            hospital_name: 'Square',
            priority: 'urgent',
            order_status: 'accepted',
            booked_at: '2026-11-27T08:00:00Z',
            accepted_at: '2026-11-27T08:10:00Z',
            test_id: 't2',
            test_code: 'CRP',
            test_name: 'C-Reactive Protein',
            sample_status: 'pending',
            collected_at: null,
            report_id: null,
            report_status: null,
            report_code: null,
            report_file_id: null,
            report_authored_by: null,
            report_version_no: 1,
            report_is_current: true,
          },
        ],
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: [{ order_id: 'ord-1' }], error: null } as never);

    const orders = await laboratoryService.worklist('lab-1');
    expect(orders).toHaveLength(1);
    expect(orders[0]?.items).toHaveLength(2);
    expect(orders[0]?.items.map((i) => i.test_code)).toEqual(['CBC', 'CRP']);

    const hospOrders = await hospitalLaboratoryService.orders('h1');
    expect(hospOrders).toHaveLength(1);
    expect(supabase.rpc).toHaveBeenCalledWith('get_hospital_lab_orders', { p_hospital_id: 'h1' });
  });

  it('validates report uploads and routes workspace, verification, delivery, and signed URLs', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: null }, error: null } as never);
    const badFile = new File(['hello'], 'bad.exe', { type: 'application/octet-stream' });

    await expect(
      laboratoryService.createReport({
        orderId: 'o1',
        testId: 't1',
        result: { summary: 'Normal', parameters: [], flag: 'normal' } as never,
        file: badFile,
      }),
    ).rejects.toMatchObject({ code: 'AUTH' });

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    await expect(
      laboratoryService.createReport({
        orderId: 'o1',
        testId: 't1',
        result: { summary: 'Normal', parameters: [], flag: 'normal' } as never,
        file: badFile,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ laboratory_id: 'lab-1', laboratory_name: 'MedLab' }], error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: { status: 'verified' }, error: null } as never)
      .mockResolvedValueOnce({ data: { status: 'delivered' }, error: null } as never);

    const ws = await laboratoryService.workspace();
    expect(ws?.laboratory_id).toBe('lab-1');
    await laboratoryService.members('lab-1');
    await laboratoryService.addMember('lab-1', 'MSH-1', 'technician');
    await laboratoryService.removeMember('mem-1');
    await laboratoryService.acceptOrder('ord-1');
    await laboratoryService.advanceSample('item-1');
    await laboratoryService.reportArchive('lab-1');
    await laboratoryService.reportHistory('rep-1');
    await laboratoryService.verifyReport('rep-1');
    await laboratoryService.deliverReport('rep-1');

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: { signedUrl: 'https://storage.example/report.pdf' },
      error: null,
    });
    expect(await laboratoryService.openReportDocument('rep-1')).toBe('https://storage.example/report.pdf');
  });

  it('uploads report PDFs and rolls back uploaded storage files if createReport RPC fails', async () => {
    const pdf = new File(['%PDF-1.4'], 'cbc.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdf, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('%PDF-1.4').buffer,
    });

    vi.mocked(supabase.auth.getUser).mockResolvedValue({ data: { user: { id: 'tech-1' } }, error: null } as never);
    const upload = vi.fn().mockResolvedValue({ data: { path: 'tech-1/lab-reports/x.pdf' }, error: null });
    const remove = vi.fn().mockResolvedValue({ data: [], error: null });
    vi.mocked(supabase.storage.from).mockReturnValue({ upload, remove } as never);

    const single = vi.fn().mockResolvedValue({ data: { id: 'file-1' }, error: null });
    const delEq = vi.fn().mockResolvedValue({ data: null, error: null });
    vi.mocked(supabase.from).mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }),
      delete: vi.fn().mockReturnValue({ eq: delEq }),
    } as never);

    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: null, error: new Error('RPC rejected') } as never);

    await expect(
      laboratoryService.createReport({
        orderId: 'o1',
        testId: 't1',
        result: { summary: 'Abnormal', parameters: [], flag: 'high' } as never,
        file: pdf,
      }),
    ).rejects.toThrow('RPC rejected');

    expect(remove).toHaveBeenCalled();
    expect(delEq).toHaveBeenCalledWith('id', 'file-1');
  });

  it('supports lab status, specimen barcode enrichment, sample rejection, critical flag, and QC logs', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ id: 'lab-1', name: 'MedLab', verification: 'pending' }], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'item-1', sample_status: 'ordered', sample_rejection_reason: 'Hemolyzed' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'qc-1', passed: true }, error: null } as never)
      .mockResolvedValueOnce({
        data: [
          {
            order_id: 'ord-2',
            appointment_id: null,
            patient_id: 'p2',
            patient_name: 'Tariq',
            doctor_id: null,
            doctor_name: null,
            hospital_name: null,
            priority: 'standard',
            order_status: 'in_progress',
            booked_at: '2026-11-28T09:00:00Z',
            accepted_at: '2026-11-28T09:05:00Z',
            test_id: 't1',
            test_code: 'CBC',
            test_name: 'Complete Blood Count',
            sample_status: 'collected',
            collected_at: '2026-11-28T09:10:00Z',
            report_id: null,
            report_status: null,
            report_code: null,
            report_file_id: null,
            report_authored_by: null,
            report_version_no: 1,
            report_is_current: true,
          },
        ],
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: { id: 'rep-2' }, error: null } as never);

    vi.mocked(supabase.from)
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({
            data: [{ id: 'item-uuid-1', order_id: 'ord-2', test_id: 't1', specimen_barcode: 'ACC-1234', sample_rejection_reason: 'Clotted', sample_rejected_at: null }],
            error: null,
          }),
        }),
      } as never)
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({ data: [{ id: 'qc-1', instrument_name: 'Sysmex', analyte_code: 'HGB' }], error: null }),
            }),
          }),
        }),
      } as never);

    const status = await laboratoryService.myStatus();
    expect(status?.verification).toBe('pending');

    await laboratoryService.rejectSample('item-uuid-1', 'Hemolyzed specimen');
    expect(supabase.rpc).toHaveBeenCalledWith('reject_lab_sample', { p_item_id: 'item-uuid-1', p_reason: 'Hemolyzed specimen' });

    await laboratoryService.logQc({
      laboratoryId: 'lab-1',
      instrumentName: 'Sysmex XN-1000',
      analyteCode: 'hgb',
      controlLevel: 'level_2',
      measuredValue: '14.1 g/dL',
      passed: true,
    });
    expect(supabase.rpc).toHaveBeenCalledWith('log_lab_qc', {
      p_laboratory_id: 'lab-1',
      p_instrument_name: 'Sysmex XN-1000',
      p_analyte_code: 'HGB',
      p_control_level: 'level_2',
      p_measured_value: '14.1 g/dL',
      p_passed: true,
      p_notes: null,
    });

    const orders = await laboratoryService.worklist('lab-1');
    expect(orders[0]?.items[0]?.id).toBe('item-uuid-1');
    expect(orders[0]?.items[0]?.specimen_barcode).toBe('ACC-1234');
    expect(orders[0]?.items[0]?.sample_rejection_reason).toBe('Clotted');

    const logs = await laboratoryService.qcLogs('lab-1');
    expect(logs).toHaveLength(1);

    await laboratoryService.createReport({
      orderId: 'ord-2',
      testId: 't1',
      isCritical: true,
      result: {
        schema_version: 1,
        result_type: 'numeric',
        value: 2.5,
        unit: 'mmol/L',
        reference_range: { low: 3.5, high: 5.0, text: null },
        abnormal_flag: 'low',
        specimen: null,
        method: null,
        comment: null,
        analytes: [],
      },
    });
    expect(supabase.rpc).toHaveBeenLastCalledWith(
      'create_lab_report',
      expect.objectContaining({
        p_result_json: expect.objectContaining({ abnormal_flag: 'critical_low' }),
      }),
    );
  });
});
