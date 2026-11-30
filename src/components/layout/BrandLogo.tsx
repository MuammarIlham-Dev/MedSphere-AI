import { useId } from 'react';

export function BrandLogo({ compact = false }: { compact?: boolean }) {
  const gradId = useId();
  return (
    <div className="flex items-center gap-2.5 select-none">
      <svg
        viewBox="0 0 48 48"
        className={compact ? 'h-9 w-9 shrink-0' : 'h-10 w-10 shrink-0'}
        role="img"
        aria-label="MedSphere AI logo"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0891b2" />
            <stop offset="100%" stopColor="#0e7490" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="44" height="44" rx="12" fill={`url(#${gradId})`} />
        <path d="M24 12v24M12 24h24" stroke="#ffffff" strokeWidth="4.5" strokeLinecap="round" />
        <circle cx="38" cy="10" r="4" fill="#22d3ee" />
      </svg>
      <div className="min-w-0 leading-tight">
        <div className="text-[17px] font-black tracking-tight text-slate-900 dark:text-white">
          MedSphere <span className="text-brand-600 dark:text-brand-400">AI</span>
        </div>
        <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
          Connected Healthcare
        </div>
      </div>
    </div>
  );
}
