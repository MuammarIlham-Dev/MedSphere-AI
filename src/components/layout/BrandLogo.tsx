import { cn } from '@/lib/utils';

interface BrandLogoProps {
  compact?: boolean;
  inverted?: boolean;
  className?: string;
}

/** Renders the primary MedSphere AI horizontal logo with dark-mode contrast backing. */
export function BrandLogo({ compact = false, inverted = false, className }: BrandLogoProps) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full shrink-0 select-none items-center transition',
        inverted
          ? 'rounded-xl bg-white/95 px-2.5 py-1 shadow-[0_2px_12px_rgba(34,211,238,0.16)] ring-1 ring-cyan-300/25'
          : 'dark:rounded-xl dark:bg-white/95 dark:px-2.5 dark:py-1 dark:shadow-[0_2px_12px_rgba(34,211,238,0.16)] dark:ring-1 dark:ring-cyan-300/25',
        className,
      )}
    >
      <img
        src="/medshereai.logo.png"
        alt="MedSphere AI"
        width={2040}
        height={384}
        decoding="async"
        className={cn('w-auto max-w-full object-contain', compact ? 'h-8' : 'h-8 sm:h-9')}
      />
    </span>
  );
}
