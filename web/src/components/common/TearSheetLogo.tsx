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
        {/* Upper Spiral Sheet (tilted -3.5 deg) */}
        <g transform="rotate(-3.5 20 17)">
          {/* Cream paper body with jagged hand-torn bottom edge */}
          <path
            d="M9.6 5.4C16.2 5.1 25.2 5.2 32.4 5.5C33.0 5.5 33.4 6.0 33.4 6.6L33.2 24.6L30.1 23.3L27.0 25.0L23.7 23.5L20.4 25.1L17.1 23.4L13.7 24.9L9.5 23.9L9.6 6.4Z"
            fill="var(--ll-photo)"
            stroke="var(--ll-ink)"
            strokeWidth="1.75"
          />

          {/* Warm terracotta top header band */}
          <path
            d="M9.6 6.4C9.6 5.7 10.1 5.4 10.7 5.4L32.3 5.5C32.9 5.5 33.4 5.9 33.4 6.6L33.3 10.5L9.6 10.4Z"
            fill="var(--ll-marker)"
          />
          <path
            d="M9.6 10.5L33.3 10.5"
            stroke="var(--ll-ink)"
            strokeWidth="1.55"
          />

          {/* Subtle red vertical margin rule */}
          <path
            d="M13.3 10.8L13.2 24.1"
            stroke="var(--ll-rule-red)"
            strokeWidth="0.95"
            opacity="0.75"
          />

          {/* Warm yellow highlighter swipe behind first todo */}
          <path
            d="M15.2 15.1L29.6 14.9"
            stroke="var(--ll-hi)"
            strokeWidth="3.6"
          />

          {/* Forest-green checkmark + ballpoint-blue handwritten lines */}
          <path
            d="M14.7 15.0L16.1 16.4L18.6 13.5"
            stroke="var(--ll-green)"
            strokeWidth="1.8"
          />
          <path
            d="M20.6 15.0L29.7 14.9M15.0 19.5L27.2 19.4"
            stroke="var(--ll-ink-you)"
            strokeWidth="1.7"
          />

          {/* 4 Wire spiral binder rings along left spine */}
          <circle cx="11.3" cy="8.1" r="0.95" fill="var(--ll-ink)" />
          <circle cx="11.3" cy="13.0" r="0.95" fill="var(--ll-ink)" />
          <circle cx="11.3" cy="17.9" r="0.95" fill="var(--ll-ink)" />
          <circle cx="11.3" cy="22.4" r="0.95" fill="var(--ll-ink)" />
          <path
            d="M11.1 7.8C6.5 7.2 6.5 9.6 10.9 9.0M11.1 12.7C6.5 12.1 6.5 14.5 10.9 13.9M11.1 17.6C6.5 17.0 6.5 19.4 10.9 18.8M11.1 22.1C6.5 21.5 6.5 23.9 10.9 23.3"
            stroke="var(--ll-ink)"
            strokeWidth="1.45"
          />
        </g>

        {/* Freshly Torn-Off Bottom Stub (angled +4.8 deg — "撕下一截落纸") */}
        <g transform="rotate(4.8 22 31.5)">
          <path
            d="M10.8 28.4L14.3 29.6L17.7 27.9L21.0 29.5L24.3 27.8L27.7 29.4L30.8 27.9L33.7 29.0L33.5 34.3C33.5 34.9 33.0 35.3 32.4 35.3L11.8 35.1C11.2 35.1 10.7 34.6 10.7 34.0Z"
            fill="var(--ll-card)"
            stroke="var(--ll-ink)"
            strokeWidth="1.65"
          />
          {/* Perforated tear dashes + small stamp mark on torn stub */}
          <path
            d="M14.2 32.1L24.6 32.2"
            stroke="var(--ll-red)"
            strokeWidth="1.45"
            strokeDasharray="1.9 2.3"
          />
          <path
            d="M27.6 32.2L30.6 32.2"
            stroke="var(--ll-marker)"
            strokeWidth="2.3"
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
          <p className="mt-0.5 truncate font-hand text-[12.5px] text-ink-muted">{subtitle}</p>
        )}
      </div>
    </div>
  );
}
