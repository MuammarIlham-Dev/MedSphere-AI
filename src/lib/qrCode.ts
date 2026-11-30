/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1–6).
 * Generates scannable verification matrices without external runtime dependencies.
 */

interface VersionSpec {
  version: number;
  size: number;
  totalCodewords: number;
  ecPerBlock: number;
  blocks: number;
  dataPerBlock: number;
  alignmentCenter: number | null;
}

const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, size: 21, totalCodewords: 26, ecPerBlock: 10, blocks: 1, dataPerBlock: 16, alignmentCenter: null },
  { version: 2, size: 25, totalCodewords: 44, ecPerBlock: 16, blocks: 1, dataPerBlock: 28, alignmentCenter: 18 },
  { version: 3, size: 29, totalCodewords: 70, ecPerBlock: 26, blocks: 1, dataPerBlock: 44, alignmentCenter: 22 },
  { version: 4, size: 33, totalCodewords: 100, ecPerBlock: 18, blocks: 2, dataPerBlock: 32, alignmentCenter: 26 },
  { version: 5, size: 37, totalCodewords: 134, ecPerBlock: 24, blocks: 2, dataPerBlock: 43, alignmentCenter: 30 },
  { version: 6, size: 41, totalCodewords: 172, ecPerBlock: 16, blocks: 4, dataPerBlock: 27, alignmentCenter: 34 },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function buildRsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j] ?? 0) ^ poly[j]!;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function computeRsEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount);
  const msg = new Uint8Array(data.length + ecCount);
  msg.set(data, 0);
  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        msg[i + j] = msg[i + j]! ^ gfMul(gen[j]!, coef);
      }
    }
  }
  return msg.slice(data.length);
}

function encodeFormatInfo(maskPattern: number): number {
  // ECC Level M = 00
  const data = maskPattern & 0x07;
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >> bit) & 1) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function evaluatePenalty(grid: boolean[][]): number {
  const n = grid.length;
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in row or column
  for (let r = 0; r < n; r += 1) {
    let runLen = 1;
    for (let c = 1; c < n; c += 1) {
      if (grid[r]![c] === grid[r]![c - 1]) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c += 1) {
    let runLen = 1;
    for (let r = 1; r < n; r += 1) {
      if (grid[r]![c] === grid[r - 1]![c]) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < n - 1; r += 1) {
    for (let c = 0; c < n - 1; c += 1) {
      const v = grid[r]![c];
      if (v === grid[r]![c + 1] && v === grid[r + 1]![c] && v === grid[r + 1]![c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark/light balance
  let dark = 0;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (grid[r]![c]) dark += 1;
    }
  }
  const pct = (dark * 100) / (n * n);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

function buildBaseMatrix(spec: VersionSpec): { modules: boolean[][]; isFunction: boolean[][] } {
  const n = spec.size;
  const modules: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const isFunction: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const setFunc = (r: number, c: number, val: boolean) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    modules[r]![c] = val;
    isFunction[r]![c] = true;
  };

  // Finder patterns + 1-module white separators
  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isDark =
          inBox &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, isDark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment pattern for Versions 2–6 (center [alignmentCenter, alignmentCenter])
  if (spec.alignmentCenter !== null) {
    const cr = spec.alignmentCenter;
    const cc = spec.alignmentCenter;
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunc(cr + dr, cc + dc, dist === 2 || dist === 0);
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Dark module & reserved format info cells
  setFunc(n - 8, 8, true);
  for (let i = 0; i < 9; i += 1) {
    if (!isFunction[8]![i]) setFunc(8, i, false);
    if (!isFunction[i]![8]) setFunc(i, 8, false);
  }
  for (let i = n - 8; i < n; i += 1) {
    if (!isFunction[8]![i]) setFunc(8, i, false);
  }
  for (let i = n - 7; i < n; i += 1) {
    if (!isFunction[i]![8]) setFunc(i, 8, false);
  }

  return { modules, isFunction };
}

function applyFormatInfo(modules: boolean[][], maskPattern: number): void {
  const n = modules.length;
  const bits = encodeFormatInfo(maskPattern);
  for (let i = 0; i <= 5; i += 1) {
    const bit = ((bits >> (14 - i)) & 1) === 1;
    modules[8]![i] = bit;
    modules[n - 1 - i]![8] = bit;
  }
  modules[8]![7] = ((bits >> 8) & 1) === 1;
  modules[n - 7]![8] = ((bits >> 8) & 1) === 1;
  modules[8]![8] = ((bits >> 7) & 1) === 1;
  modules[8]![n - 8] = ((bits >> 7) & 1) === 1;
  modules[7]![8] = ((bits >> 6) & 1) === 1;
  modules[8]![n - 7] = ((bits >> 6) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) {
    const bit = ((bits >> (5 - i)) & 1) === 1;
    modules[5 - i]![8] = bit;
    modules[8]![n - 6 + i] = bit;
  }
}

export function sliceUtf8Bytes(bytes: Uint8Array, maxLen: number): Uint8Array {
  if (bytes.length <= maxLen) return bytes;
  let end = maxLen;
  if ((bytes[end]! & 0xc0) === 0x80) {
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) {
      end -= 1;
    }
  }
  return bytes.slice(0, end);
}

export function encodeQrMatrix(text: string): boolean[][] {
  const encoder = new TextEncoder();
  const maxCapacity = 106; // Version 6-M byte-mode capacity
  const bytes = sliceUtf8Bytes(encoder.encode(text || 'MEDSPHERE'), maxCapacity);

  const spec =
    VERSION_SPECS.find((s) => bytes.length <= s.dataPerBlock * s.blocks - 2) ??
    VERSION_SPECS[VERSION_SPECS.length - 1]!;

  const totalDataBytes = spec.dataPerBlock * spec.blocks;
  const bitBuffer: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bitBuffer.push((val >> i) & 1);
    }
  };

  // Byte mode indicator (0100) + 8-bit char count
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  // Terminator (up to 4 zeros) + byte boundary padding
  const maxDataBits = totalDataBytes * 8;
  const termLen = Math.min(4, maxDataBits - bitBuffer.length);
  pushBits(0, termLen);
  while (bitBuffer.length % 8 !== 0) {
    bitBuffer.push(0);
  }

  // Pad codewords 0xEC, 0x11
  let padToggle = 0;
  while (bitBuffer.length < maxDataBits) {
    pushBits(padToggle === 0 ? 0xec : 0x11, 8);
    padToggle ^= 1;
  }

  const dataCodewords = new Uint8Array(totalDataBytes);
  for (let i = 0; i < totalDataBytes; i += 1) {
    let byteVal = 0;
    for (let bit = 0; bit < 8; bit += 1) {
      byteVal = (byteVal << 1) | (bitBuffer[i * 8 + bit] ?? 0);
    }
    dataCodewords[i] = byteVal;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b += 1) {
    const start = b * spec.dataPerBlock;
    const blockData = dataCodewords.slice(start, start + spec.dataPerBlock);
    dataBlocks.push(blockData);
    ecBlocks.push(computeRsEc(blockData, spec.ecPerBlock));
  }

  const finalBits: number[] = [];
  for (let i = 0; i < spec.dataPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) {
      const byteVal = dataBlocks[b]![i]!;
      for (let bit = 7; bit >= 0; bit -= 1) {
        finalBits.push((byteVal >> bit) & 1);
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) {
      const byteVal = ecBlocks[b]![i]!;
      for (let bit = 7; bit >= 0; bit -= 1) {
        finalBits.push((byteVal >> bit) & 1);
      }
    }
  }

  const { modules: base, isFunction } = buildBaseMatrix(spec);
  const n = spec.size;

  // Zigzag placement
  let bitIdx = 0;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step += 1) {
      const r = upward ? n - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = right + dc;
        if (!isFunction[r]![c]) {
          base[r]![c] = (finalBits[bitIdx] ?? 0) === 1;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  let bestGrid = base;
  let bestPenalty = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = base.map((row, r) =>
      row.map((val, c) => (isFunction[r]![c] ? val : maskCondition(mask, r, c) ? !val : val)),
    );
    applyFormatInfo(candidate, mask);
    const penalty = evaluatePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGrid = candidate;
    }
  }

  return bestGrid;
}
