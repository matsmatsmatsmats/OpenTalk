import {Check} from 'lucide-react';
import type {BadgeColor} from '../types.ts';

export const BADGE_COLOR_OPTIONS: ReadonlyArray<{
  value: BadgeColor;
  label: string;
  bgClass: string;
  textClass: string;
  ringClass: string;
}> = [
  {
    value: 'blue',
    label: 'Blauw',
    bgClass: 'bg-blue-500',
    textClass: 'text-white',
    ringClass: 'ring-blue-400',
  },
  {
    value: 'red',
    label: 'Rood',
    bgClass: 'bg-red-500',
    textClass: 'text-white',
    ringClass: 'ring-red-400',
  },
  {
    value: 'emerald',
    label: 'Groen',
    bgClass: 'bg-emerald-500',
    textClass: 'text-white',
    ringClass: 'ring-emerald-400',
  },
  {
    value: 'amber',
    label: 'Goud',
    bgClass: 'bg-amber-400',
    textClass: 'text-black',
    ringClass: 'ring-amber-300',
  },
  {
    value: 'purple',
    label: 'Paars',
    bgClass: 'bg-purple-500',
    textClass: 'text-white',
    ringClass: 'ring-purple-400',
  },
  {
    value: 'pink',
    label: 'Roze',
    bgClass: 'bg-pink-500',
    textClass: 'text-white',
    ringClass: 'ring-pink-400',
  },
  {
    value: 'cyan',
    label: 'Cyaan',
    bgClass: 'bg-cyan-400',
    textClass: 'text-black',
    ringClass: 'ring-cyan-300',
  },
  {
    value: 'white',
    label: 'Wit',
    bgClass: 'bg-white',
    textClass: 'text-black',
    ringClass: 'ring-neutral-300',
  },
];

const BADGE_STYLE_MAP: Record<BadgeColor, {bgClass: string; textClass: string}> = {
  blue: {bgClass: 'bg-blue-500', textClass: 'text-white'},
  red: {bgClass: 'bg-red-500', textClass: 'text-white'},
  emerald: {bgClass: 'bg-emerald-500', textClass: 'text-white'},
  amber: {bgClass: 'bg-amber-400', textClass: 'text-black'},
  purple: {bgClass: 'bg-purple-500', textClass: 'text-white'},
  pink: {bgClass: 'bg-pink-500', textClass: 'text-white'},
  cyan: {bgClass: 'bg-cyan-400', textClass: 'text-black'},
  white: {bgClass: 'bg-white', textClass: 'text-black'},
};

export function getEffectiveBadgeColor(
  name: string | undefined | null,
  verifiedBadges?: Record<string, BadgeColor> | null,
): BadgeColor | null {
  const lower = (name || '').trim().toLowerCase();
  if (!lower) {
    return null;
  }
  if (lower === 'admin') {
    return 'red';
  }
  if (lower === 'mats' || lower === 'loek') {
    return 'blue';
  }
  return verifiedBadges?.[lower] ?? null;
}

interface VerifiedBadgeProps {
  color: BadgeColor | null | undefined;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export function VerifiedBadge({color, size = 'sm', className = ''}: VerifiedBadgeProps) {
  if (!color) {
    return null;
  }
  const style = BADGE_STYLE_MAP[color] ?? BADGE_STYLE_MAP.blue;
  const sizeClass =
    size === 'xs'
      ? 'w-3 h-3'
      : size === 'md'
        ? 'w-4 h-4'
        : 'w-3.5 h-3.5';
  const iconClass =
    size === 'xs'
      ? 'w-2 h-2'
      : size === 'md'
        ? 'w-2.5 h-2.5'
        : 'w-2 h-2';

  return (
    <span
      title="Geverifieerd account"
      aria-label="Geverifieerd account"
      className={`inline-flex items-center justify-center rounded-full shrink-0 select-none ${sizeClass} ${style.bgClass} ${style.textClass} ${className}`}
    >
      <Check className={`${iconClass} stroke-[3.25]`} />
    </span>
  );
}

export function GuestBadge({isGuest, className = ''}: {isGuest?: boolean; className?: string}) {
  if (!isGuest) {
    return null;
  }
  return (
    <span
      className={`text-[11px] font-normal text-neutral-500 shrink-0 whitespace-nowrap select-none ${className}`}
    >
      niet ingelogd
    </span>
  );
}

