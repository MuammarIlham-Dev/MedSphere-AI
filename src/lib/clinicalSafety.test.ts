import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildPrescriptionPrintHtml,
  buildRxVerificationCode,
  buildVerificationMatrix,
  escapeHtml,
  evaluatePrescriptionSafety,
  openPrintablePrescriptionWindow,
} from './clinicalSafety';

describe('clinicalSafety', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('evaluatePrescriptionSafety', () => {
    it('flags direct drug allergy and class cross-reactivity (Penicillins & Sulfonamides)', () => {
      const penReport = evaluatePrescriptionSafety({
        allergies: ['Penicillin'],
        draftedMeds: [{ name: 'Amoxicillin 500mg' }],
      });
      expect(penReport.hasHighSeverity).toBe(true);
      expect(penReport.alerts).toHaveLength(1);
      expect(penReport.alerts[0]?.category).toBe('allergy');
      expect(penReport.alerts[0]?.severity).toBe('high');

      const sulfaReport = evaluatePrescriptionSafety({
        allergies: ['Sulfamethoxazole'],
        draftedMeds: ['Cotrimoxazole DS'],
      });
      expect(sulfaReport.hasHighSeverity).toBe(true);
      expect(sulfaReport.alerts[0]?.title).toContain('Sulfonamides');
    });

    it('issues high severity warning for Cephalosporins with severe penicillin allergy and moderate for non-severe', () => {
      const severe = evaluatePrescriptionSafety({
        allergies: ['Severe Penicillin anaphylaxis'],
        draftedMeds: ['Ceftriaxone 1g'],
      });
      expect(severe.hasHighSeverity).toBe(true);
      expect(severe.alerts[0]?.severity).toBe('high');
      expect(severe.alerts[0]?.title).toContain('Beta-lactam cross-reactivity');

      const mild = evaluatePrescriptionSafety({
        allergies: ['Penicillin rash'],
        draftedMeds: ['Cefixime 200mg'],
      });
      expect(mild.hasHighSeverity).toBe(false);
      expect(mild.hasModerateSeverity).toBe(true);
      expect(mild.alerts[0]?.severity).toBe('moderate');
    });

    it('detects all high & moderate drug-drug interactions across drafted and active meds', () => {
      const highDdis = evaluatePrescriptionSafety({
        activeMeds: ['Warfarin 5mg', 'Enalapril 10mg', 'Theophylline 200mg', 'Nitroglycerin SL'],
        draftedMeds: ['Ibuprofen 400mg', 'Spironolactone 25mg', 'Ciprofloxacin 500mg', 'Sildenafil 50mg'],
      });
      expect(highDdis.hasHighSeverity).toBe(true);
      const titles = highDdis.alerts.map((a) => a.title).join(' | ');
      expect(titles).toContain('Major bleeding risk');
      expect(titles).toContain('Hyperkalemia risk');
      expect(titles).toContain('Theophylline toxicity risk');
      expect(titles).toContain('Severe hypotension contraindication');

      const amiodaroneAndStatin = evaluatePrescriptionSafety({
        activeMeds: ['Amiodarone 200mg', 'Atorvastatin 20mg'],
        draftedMeds: ['Levofloxacin 500mg', 'Clarithromycin 500mg'],
      });
      expect(amiodaroneAndStatin.hasHighSeverity).toBe(true);
      expect(amiodaroneAndStatin.hasModerateSeverity).toBe(true);
      expect(amiodaroneAndStatin.alerts.some((a) => a.title.includes('QTc prolongation'))).toBe(true);
      expect(amiodaroneAndStatin.alerts.some((a) => a.title.includes('myopathy risk') && a.severity === 'moderate')).toBe(true);
    });

    it('detects drug-condition contraindications for NSAIDs, Beta-blockers, and Metformin', () => {
      const report = evaluatePrescriptionSafety({
        conditions: ['Asthma', 'CKD Stage 3', 'Peptic ulcer disease', 'COPD', 'Severe renal failure (eGFR 22)'],
        draftedMeds: ['Diclofenac 50mg', 'Propranolol 40mg', 'Metformin 500mg'],
      });
      expect(report.hasHighSeverity).toBe(true);
      expect(report.hasModerateSeverity).toBe(true);
      const titles = report.alerts.map((a) => a.title);
      expect(titles.some((t) => t.includes('Asthma') && t.includes('Diclofenac'))).toBe(true);
      expect(titles.some((t) => t.includes('CKD/Renal') && t.includes('Diclofenac'))).toBe(true);
      expect(titles.some((t) => t.includes('Peptic ulcer') && t.includes('Diclofenac'))).toBe(true);
      expect(titles.some((t) => t.includes('Asthma') && t.includes('Propranolol'))).toBe(true);
      expect(titles.some((t) => t.includes('COPD') && t.includes('Propranolol'))).toBe(true);
      expect(titles.some((t) => t.includes('Severe renal disease') && t.includes('Metformin'))).toBe(true);
    });

    it('detects new high-severity DDI rules (opioid+benzo, SSRI+MAOI, lithium+NSAID) and duplicate therapy', () => {
      const ddiReport = evaluatePrescriptionSafety({
        activeMeds: ['Diazepam 5mg', 'Sertraline 50mg', 'Lithium carbonate 300mg'],
        draftedMeds: ['Tramadol 50mg', 'Linezolid 600mg', 'Naproxen 500mg'],
      });
      expect(ddiReport.hasHighSeverity).toBe(true);
      const titles = ddiReport.alerts.map((a) => a.title).join(' | ');
      expect(titles).toContain('Fatal respiratory depression risk');
      expect(titles).toContain('Serotonin syndrome contraindication');
      expect(titles).toContain('Lithium toxicity risk');

      const dupReport = evaluatePrescriptionSafety({
        activeMeds: ['Atorvastatin 20mg'],
        draftedMeds: ['Rosuvastatin 10mg'],
      });
      expect(dupReport.hasModerateSeverity).toBe(true);
      expect(dupReport.alerts.some((a) => a.category === 'duplicate' && a.title.includes('Duplicate Statins'))).toBe(true);

      // Routine renewal of identical active medication must NOT trigger false-positive duplicate alert
      const renewalReport = evaluatePrescriptionSafety({
        activeMeds: ['Atorvastatin 20mg'],
        draftedMeds: ['Atorvastatin 20mg'],
      });
      expect(renewalReport.alerts).toHaveLength(0);

      // Intra-draft identical unclassed drug SHOULD be flagged once
      const intraDraftDup = evaluatePrescriptionSafety({
        draftedMeds: ['Paracetamol 500mg', 'Paracetamol 500mg'],
      });
      expect(intraDraftDup.hasModerateSeverity).toBe(true);
      expect(intraDraftDup.alerts.some((a) => a.category === 'duplicate' && a.title.includes('Paracetamol 500mg'))).toBe(true);

      // Intra-draft identical classed drug should emit ONLY exact duplicate alert (no redundant class duplicate)
      const intraDraftClassedDup = evaluatePrescriptionSafety({
        draftedMeds: ['Atorvastatin 20mg', 'Atorvastatin 20mg'],
      });
      expect(intraDraftClassedDup.alerts).toHaveLength(1);
      expect(intraDraftClassedDup.alerts[0]?.id).toMatch(/^dup:exact:/);
    });

    it('returns clean summary when no conflicts exist', () => {
      const report = evaluatePrescriptionSafety({
        allergies: ['Peanuts'],
        conditions: ['Mild rhinitis'],
        activeMeds: ['Cetirizine 10mg'],
        draftedMeds: ['Paracetamol 500mg'],
      });
      expect(report.alerts).toHaveLength(0);
      expect(report.hasHighSeverity).toBe(false);
      expect(report.hasModerateSeverity).toBe(false);
      expect(report.summary).toContain('No clinical safety alerts');
    });
  });

  describe('Verification QR & Safe Printable Prescription', () => {
    it('builds deterministic verification codes and valid ISO/IEC 18004 finder matrix', () => {
      const code1 = buildRxVerificationCode('a1b2c3d4-5555-6666-7777-888899990000', 'DHI-998877');
      const code2 = buildRxVerificationCode('a1b2c3d4-5555-6666-7777-888899990000', 'DHI-998877');
      expect(code1).toBe(code2);
      expect(code1).toMatch(/^MSRX-[A-Z0-9]{6}-8877-[A-Z0-9]{6}$/);

      const matrix = buildVerificationMatrix(code1);
      const size = matrix.length;
      expect(size).toBeGreaterThanOrEqual(21);
      expect((size - 21) % 4).toBe(0);
      expect(matrix[0]?.slice(0, 7)).toEqual([true, true, true, true, true, true, true]);
      expect(matrix[0]?.slice(size - 7, size)).toEqual([true, true, true, true, true, true, true]);
      expect(matrix[size - 7]?.slice(0, 7)).toEqual([true, true, true, true, true, true, true]);
      expect(matrix[6]?.[8]).toBe(true);
      expect(matrix[6]?.[9]).toBe(false);
      expect(matrix[size - 8]?.[8]).toBe(true);
    });

    it('strictly escapes all XSS payloads in HTML output', () => {
      const payload = `<script>alert("xss")</script><img src=x onerror='alert(1)'>`;
      expect(escapeHtml(payload)).not.toContain('<script>');
      expect(escapeHtml(payload)).not.toContain('<img');

      const html = buildPrescriptionPrintHtml({
        rxId: 'rx-1',
        patientName: payload,
        patientDhi: 'DHI-<1234>',
        doctorName: 'Dr "Test"',
        doctorSpecialty: 'Medicine & <Care>',
        issuedAt: '2026-11-28',
        notes: payload,
        items: [
          {
            name: payload,
            dosage: '<b>500mg</b>',
            frequency: 'BD',
            durationDays: 5,
            instructions: '<svg onload=alert(1)>',
          },
        ],
      });

      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<img');
      expect(html).not.toContain('<svg onload');
      expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;');
    });

    it('renders safe DOM nodes via textContent inside print popup window without innerHTML or document.write', () => {
      const doc = document.implementation.createHTMLDocument('Rx');
      const fakePopup = {
        document: doc,
        opener: window,
        focus: vi.fn(),
        print: vi.fn(),
      };
      vi.spyOn(window, 'open').mockReturnValueOnce(fakePopup as unknown as Window);

      const xssName = `<script>window.pwned=true</script>Nadia`;
      const opened = openPrintablePrescriptionWindow({
        rxId: 'rx-safe-1',
        patientName: xssName,
        patientDhi: 'DHI-1001',
        doctorName: 'Rahman',
        doctorSpecialty: 'Cardiology',
        issuedAt: '28 Nov 2026',
        notes: '<img src=x onerror=alert(1)>Take after meal',
        receiptCode: 'RX-AABB1122',
        dispensedTotal: 420,
        isPartial: true,
        items: [
          { name: 'Atorvastatin', dosage: '20mg', frequency: 'ON', durationDays: 30 },
        ],
      });

      expect(opened).toBe(true);
      expect(fakePopup.opener).toBeNull();
      expect(fakePopup.focus).toHaveBeenCalled();
      expect(fakePopup.print).toHaveBeenCalled();
      expect(doc.querySelector('script')).toBeNull();
      expect(doc.querySelector('img')).toBeNull();
      expect(doc.body.textContent).toContain(xssName);
      expect(doc.body.textContent).toContain('RX-AABB1122 (Partial)');
    });
  });
});
