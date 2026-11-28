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
        className="overflow-visible [filter:drop-shadow(0_1.5px_2px_rgb(58_44_30/0.22))]"
      >
        {/* Top Clamped Stub + Single Center Binder Clip */}
        <g transform="rotate(-1.8 20 8)">
          <path
            d="M8.6 6.2C15.5 5.9 24.8 6.0 31.4 6.2C32.0 6.2 32.4 6.6 32.4 7.2L32.3 11.4L28.8 10.4L25.2 11.8L21.5 10.3L17.9 11.9L14.2 10.4L10.8 11.7L8.5 10.9L8.6 7.0Z"
            fill="var(--ll-marker)"
            stroke="var(--ll-ink)"
            strokeWidth="1.65"
          />
          {/* Binder clip wire handles & steel body centered at top */}
          <path
            d="M17.2 4.6L18.2 1.8H21.8L22.8 4.6"
            stroke="var(--ll-ink)"
            strokeWidth="1.45"
          />
          <rect
            x="15.6"
            y="4.4"
            width="8.8"
            height="4.3"
            rx="1"
            fill="var(--ll-ink)"
          />
        </g>

        {/* Torn-Off Lower Paper Sheet */}
        <g transform="rotate(2.8 20 24)">
          <path
            d="M8.5 15.1L11.6 16.3L15.1 14.7L18.7 16.4L22.3 14.8L25.9 16.3L29.4 14.8L32.4 15.9L32.2 33.4C32.2 34.1 31.7 34.6 31.0 34.6L9.7 34.4C9.0 34.4 8.5 33.9 8.5 33.2Z"
            fill="var(--ll-photo)"
            stroke="var(--ll-ink)"
            strokeWidth="1.7"
          />
          <path
            d="M12.2 21.3L28.6 21.1"
            stroke="var(--ll-hi)"
            strokeWidth="3.5"
          />
          <path
            d="M11.8 21.2L13.3 22.7L16.0 19.6"
            stroke="var(--ll-green)"
            strokeWidth="1.85"
          />
          <path
            d="M18.2 21.2L28.6 21.1M12.2 26.4L26.8 26.3M12.2 30.6L22.4 30.6"
            stroke="var(--ll-ink-you)"
            strokeWidth="1.65"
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
