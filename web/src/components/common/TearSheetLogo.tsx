import React from 'react';
import { cn } from '@/lib/utils';

interface TearSheetLogoProps {
  variant?: 'full' | 'compact' | 'mark';
  subtitle?: string;
  badgeText?: string;
  className?: string;
}

export function TearSheetLogoMark({
  size = 38,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center transition-transform duration-200 ease-out hover:-rotate-2',
        className,
      )}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="[filter:drop-shadow(0_1.5px_2px_rgb(58_44_30/0.2))]"
      >
        {/* Sage rounded backing so mark is recognizable & never clipped */}
        <rect x="2" y="2" width="36" height="36" rx="9" fill="#A8C8BB" />

        {/* Top Clamped Stub + Single Center Binder Clip */}
        <g transform="rotate(-1.6 20 11)">
          <path
            d="M10.2 9.4C15.6 9.2 24.4 9.3 29.8 9.4C30.3 9.4 30.7 9.8 30.7 10.3L30.6 13.8L27.7 12.9L24.6 14.1L21.5 12.9L18.4 14.2L15.3 12.9L12.3 14.0L10.1 13.3L10.2 10.2Z"
            fill="var(--ll-marker)"
            stroke="var(--ll-ink)"
            strokeWidth="1.5"
          />
          <path
            d="M17.6 8.0L18.5 5.6H21.5L22.4 8.0"
            stroke="var(--ll-ink)"
            strokeWidth="1.35"
          />
          <rect
            x="16.2"
            y="7.8"
            width="7.6"
            height="3.7"
            rx="0.9"
            fill="var(--ll-ink)"
          />
        </g>

        {/* Torn-Off Lower Paper Sheet */}
        <g transform="rotate(2.2 20 24.5)">
          <path
            d="M10.1 16.9L12.8 17.9L15.8 16.5L18.9 18.0L22.0 16.6L25.1 17.9L28.0 16.6L30.6 17.5L30.4 31.6C30.4 32.2 29.9 32.6 29.3 32.6L11.2 32.4C10.6 32.4 10.1 32.0 10.1 31.4Z"
            fill="var(--ll-photo)"
            stroke="var(--ll-ink)"
            strokeWidth="1.55"
          />
          <path
            d="M13.4 22.1L27.2 21.9"
            stroke="var(--ll-hi)"
            strokeWidth="3.0"
          />
          <path
            d="M13.0 22.0L14.3 23.3L16.6 20.7"
            stroke="var(--ll-green)"
            strokeWidth="1.65"
          />
          <path
            d="M18.6 22.0L27.2 21.9M13.4 26.2L25.7 26.1M13.4 29.5L22.1 29.5"
            stroke="var(--ll-ink-you)"
            strokeWidth="1.45"
          />
        </g>
      </svg>
    </span>
  );
}

export function TearSheetLogo({
  variant = 'full',
  subtitle,
  badgeText,
  className,
}: TearSheetLogoProps) {
  if (variant === 'mark') {
    return <TearSheetLogoMark className={className} />;
  }

  const isCompact = variant === 'compact';

  return (
    <div className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <TearSheetLogoMark size={isCompact ? 36 : 42} />
      <div className="min-w-0">
        <div className="flex items-baseline gap-1.5 whitespace-nowrap leading-none">
          <span
            className={cn(
              'll-riso font-script font-bold tracking-tight text-ink [--ll-riso:rgb(223_107_60/0.26)]',
              isCompact ? 'text-[1.4rem]' : 'text-[1.6rem] sm:text-[1.75rem]',
            )}
          >
            落纸
          </span>
          <span aria-hidden="true" className="text-sm text-pencil-mark">
            ·
          </span>
          <span
            className={cn(
              'font-hand text-ink-soft',
              isCompact ? 'text-[0.98rem]' : 'text-[1.08rem]',
            )}
          >
            TearSheet
          </span>
          {badgeText && (
            <span className="hidden rounded-xs bg-hi/55 px-2 py-0.5 font-hand text-xs font-bold text-ink sm:inline-block">
              {badgeText}
            </span>
          )}
        </div>
        {subtitle && (
          <p className="mt-0.5 font-hand text-[12.5px] leading-snug text-ink-muted">{subtitle}</p>
        )}
      </div>
    </div>
  );
}
