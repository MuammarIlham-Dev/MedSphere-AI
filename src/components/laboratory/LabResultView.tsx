import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import type { LabAbnormalFlag, LabAnalyteResult, StructuredLabResult } from '@/types/laboratory';

interface Props {
  result: StructuredLabResult;
  isCritical?: boolean;
}

export interface LabResultAssessment {
  isCritical: boolean;
  isOutOfRange: boolean;
  suggestedFlag: LabAbnormalFlag | null;
  reason: string | null;
}

export function detectNumericFlag(
  rawValue: string | number | null | undefined,
  low: number | null | undefined,
  high: number | null | undefined,
): LabAbnormalFlag | null {
  if (typeof rawValue !== 'number' || Number.isNaN(rawValue)) return null;
  const hasLow = typeof low === 'number' && !Number.isNaN(low);
  const hasHigh = typeof high === 'number' && !Number.isNaN(high);
  if (!hasLow && !hasHigh) return null;

  const span = hasLow && hasHigh && high > low ? high - low : null;

  if (hasLow && rawValue < low) {
    const critLow =
      span !== null
        ? low - span * 0.5
        : low > 0
          ? low * 0.5
          : low - 1;
    return rawValue <= critLow ? 'critical_low' : 'low';
  }

  if (hasHigh && rawValue > high) {
    const critHigh =
      span !== null
        ? high + span * 0.5
        : high > 0
          ? high * 1.5
          : high + 1;
    return rawValue >= critHigh ? 'critical_high' : 'high';
  }

  return 'normal';
}

const isCriticalFlag = (flag?: LabAbnormalFlag | null) =>
  flag === 'critical_low' || flag === 'critical_high';

const isOutOfRangeFlag = (flag?: LabAbnormalFlag | null) =>
  flag === 'low' || flag === 'high' || flag === 'abnormal' || flag === 'positive' || isCriticalFlag(flag);

function assessAnalyte(analyte: LabAnalyteResult): { critical: boolean; outOfRange: boolean } {
  const numFlag = detectNumericFlag(
    analyte.value,
    analyte.reference_range?.low ?? null,
    analyte.reference_range?.high ?? null,
  );
  const effectiveFlag = analyte.abnormal_flag ?? numFlag;
  return {
    critical: isCriticalFlag(effectiveFlag) || isCriticalFlag(numFlag),
    outOfRange: isOutOfRangeFlag(effectiveFlag) || isOutOfRangeFlag(numFlag),
  };
}

export function assessLabResultStatus(
  result: StructuredLabResult,
  isCriticalOverride?: boolean,
): LabResultAssessment {
  const numericFlag = result.result_type === 'numeric'
    ? detectNumericFlag(result.value, result.reference_range.low, result.reference_range.high)
    : null;

  let panelCritical = false;
  let panelOutOfRange = false;
  if (result.result_type === 'panel') {
    for (const analyte of result.analytes) {
      const a = assessAnalyte(analyte);
      if (a.critical) panelCritical = true;
      if (a.outOfRange) panelOutOfRange = true;
    }
  }

  const flagCritical = isCriticalFlag(result.abnormal_flag);
  const numericCritical = isCriticalFlag(numericFlag);
  const isCritical = Boolean(isCriticalOverride) || flagCritical || numericCritical || panelCritical;

  const isOutOfRange =
    isCritical ||
    isOutOfRangeFlag(result.abnormal_flag) ||
    isOutOfRangeFlag(numericFlag) ||
    panelOutOfRange;

  const suggestedFlag = numericFlag ?? result.abnormal_flag;

  let reason: string | null = null;
  if (isCritical) {
    if (numericCritical) {
      reason = numericFlag === 'critical_low'
        ? 'Numeric value violates critical low threshold'
        : 'Numeric value violates critical high threshold';
    } else if (panelCritical) {
      reason = 'One or more panel analytes violate critical thresholds';
    } else if (flagCritical) {
      reason = `Marked ${(result.abnormal_flag ?? '').replaceAll('_', ' ')}`;
    } else {
      reason = 'Manually flagged as critical / panic value';
    }
  } else if (isOutOfRange) {
    reason = numericFlag === 'low' || result.abnormal_flag === 'low'
      ? 'Below reference range'
      : numericFlag === 'high' || result.abnormal_flag === 'high'
        ? 'Above reference range'
        : 'Outside expected reference bounds';
  }

  return { isCritical, isOutOfRange, suggestedFlag, reason };
}

export function LabResultView({ result, isCritical }: Props) {
  const assessment = assessLabResultStatus(result, isCritical);
  const value = result.result_type === 'panel'
    ? 'Panel'
    : result.value === null || result.value === '' ? 'Not specified' : String(result.value);

  const reference = result.reference_range.text
    || [result.reference_range.low, result.reference_range.high].filter((x) => x !== null).join(' – ')
    || 'Not specified';

  return (
    <div
      className={cn(
        'space-y-3 rounded-xl border p-3 text-sm',
        assessment.isCritical
          ? 'border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20'
          : assessment.isOutOfRange
            ? 'border-amber-300 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20'
            : 'border-border bg-surface-muted/50',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {assessment.isCritical && <Badge tone="danger">CRITICAL / PANIC VALUE</Badge>}
          {!assessment.isCritical && assessment.isOutOfRange && <Badge tone="warning">Out of Range</Badge>}
          {!assessment.isOutOfRange && result.abnormal_flag === 'normal' && <Badge tone="success">Within Range</Badge>}
        </div>
        {assessment.reason && (
          <span className={cn('text-xs font-medium', assessment.isCritical ? 'text-red-700 dark:text-red-300' : 'text-amber-700 dark:text-amber-300')}>
            {assessment.reason}
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><p className="text-xs text-slate-500">Result</p><p className="font-medium">{value}{result.unit ? ' ' + result.unit : ''}</p></div>
        <div><p className="text-xs text-slate-500">Reference range</p><p className="font-medium">{reference}</p></div>
        <div><p className="text-xs text-slate-500">Flag</p><p className="font-medium capitalize">{(result.abnormal_flag ?? assessment.suggestedFlag)?.replaceAll('_', ' ') || 'Not specified'}</p></div>
        <div><p className="text-xs text-slate-500">Specimen / method</p><p className="font-medium">{[result.specimen, result.method].filter(Boolean).join(' · ') || 'Not specified'}</p></div>
      </div>

      {result.result_type === 'panel' && result.analytes.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="min-w-full text-left text-xs">
            <thead><tr className="border-b border-border"><th className="px-3 py-2">Analyte</th><th className="px-3 py-2">Value</th><th className="px-3 py-2">Unit</th><th className="px-3 py-2">Flag</th></tr></thead>
            <tbody>
              {result.analytes.map((analyte, index) => {
                const analyteStatus = assessAnalyte(analyte);
                return (
                  <tr
                    key={analyte.name + ':' + index}
                    className={cn(
                      'border-b border-border last:border-0',
                      analyteStatus.critical
                        ? 'bg-red-50/70 dark:bg-red-950/30'
                        : analyteStatus.outOfRange
                          ? 'bg-amber-50/60 dark:bg-amber-950/20'
                          : '',
                    )}
                  >
                    <td className="px-3 py-2 font-medium">{analyte.name}</td>
                    <td className="px-3 py-2">{analyte.value === null ? '—' : String(analyte.value)}</td>
                    <td className="px-3 py-2">{analyte.unit || '—'}</td>
                    <td className="px-3 py-2 capitalize">{analyte.abnormal_flag?.replaceAll('_', ' ') || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {result.comment && <p className="text-xs text-slate-600 dark:text-slate-300"><span className="font-medium">Comment:</span> {result.comment}</p>}
    </div>
  );
}

export default LabResultView;
