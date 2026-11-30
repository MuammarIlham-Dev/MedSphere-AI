import { describe, it, expect } from 'vitest';
import { encodeQrMatrix, sliceUtf8Bytes } from './qrCode';

function assertFinderBox(matrix: boolean[][], top: number, left: number) {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const expected =
        r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      expect(matrix[top + r]?.[left + c]).toBe(expected);
    }
  }
}

describe('encodeQrMatrix (ISO/IEC 18004)', () => {
  it('encodes short payloads into Version 1 (21x21) with valid finder, timing, and dark modules', () => {
    const matrix = encodeQrMatrix('MSRX-SHORT1');
    expect(matrix).toHaveLength(21);
    expect(matrix[0]).toHaveLength(21);

    assertFinderBox(matrix, 0, 0);
    assertFinderBox(matrix, 0, 14);
    assertFinderBox(matrix, 14, 0);

    // Timing patterns on row 6 & col 6
    for (let i = 8; i <= 12; i += 1) {
      expect(matrix[6]?.[i]).toBe(i % 2 === 0);
      expect(matrix[i]?.[6]).toBe(i % 2 === 0);
    }
    // Mandatory dark module at (size - 8, 8)
    expect(matrix[21 - 8]?.[8]).toBe(true);
  });

  it('scales cleanly up to Version 2–6 for MSRX and AVS payloads deterministically', () => {
    const msrx = 'MSRX-A1B2C3-8877-Z9Y8X7';
    const m1 = encodeQrMatrix(msrx);
    const m2 = encodeQrMatrix(msrx);
    expect(m1).toEqual(m2);
    expect(m1).toHaveLength(25);
    assertFinderBox(m1, 0, 0);
    assertFinderBox(m1, 0, 18);
    assertFinderBox(m1, 18, 0);

    const avs = 'MEDSPHERE-AVS|11111111-2222-4333-8444-555555555555|MSH-1234567890|2026-11-29T00:00:00Z';
    const avsMatrix = encodeQrMatrix(avs);
    expect(avsMatrix.length).toBeGreaterThanOrEqual(37);
    expect((avsMatrix.length - 21) % 4).toBe(0);
    assertFinderBox(avsMatrix, 0, 0);
  });

  it('truncates oversized multi-byte UTF-8 payloads on valid codepoint boundaries', () => {
    const bengali = 'বাংলাদেশ'.repeat(20);
    const sliced = sliceUtf8Bytes(new TextEncoder().encode(bengali), 106);
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(sliced);
    expect(decoded.length).toBeGreaterThan(0);
    expect(sliced.length).toBeLessThanOrEqual(106);

    const matrix = encodeQrMatrix(bengali);
    expect(matrix).toHaveLength(41);
  });
});
