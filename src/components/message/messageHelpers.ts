import {
  CircleSlash,
  Clock,
  FileWarning,
  Gauge,
  HardDrive,
  KeyRound,
  Scissors,
  SearchX,
  ServerCrash,
  ShieldAlert,
  Unplug,
  Wallet,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';

export type MessageTFunc = (key: string, opts?: Record<string, unknown>) => string;

export const formatSeconds = (s: number, t: MessageTFunc): string =>
  s >= 60 ? t('timeMinSec', { m: Math.floor(s / 60), s: s % 60 }) : t('timeSec', { s });

export const ERROR_ICON_BY_CATEGORY: Record<string, LucideIcon> = {
  offline: WifiOff,
  network: Unplug,
  timeout: Clock,
  auth: KeyRound,
  quota: Wallet,
  rateLimit: Gauge,
  modelNotFound: SearchX,
  contextLength: Scissors,
  payloadTooLarge: FileWarning,
  contentFilter: ShieldAlert,
  emptyResponse: CircleSlash,
  server: ServerCrash,
  storage: HardDrive,
};

export interface ErrorToneStyles {
  card: string;
  icon: string;
  title: string;
  badge: string;
  detail: string;
}

export const getErrorToneStyles = (tone: string | undefined, isDark: boolean): ErrorToneStyles => {
  if (tone === 'amber') {
    return isDark
      ? {
          card: 'bg-[#2a251c] border-[#4f422b]',
          icon: 'text-[#e2be76]',
          title: 'text-[#f6e6c3]',
          badge: 'bg-[#e2be76]/15 text-[#e9ca8d] border-[#e2be76]/25',
          detail: 'bg-[#201c15] text-[#cfc2a7]',
        }
      : {
          card: 'bg-[#fbf7ee] border-[#e7dac0]',
          icon: 'text-[#956817]',
          title: 'text-[#4d3712]',
          badge: 'bg-[#956817]/10 text-[#7d5610] border-[#956817]/20',
          detail: 'bg-[#f4ecdc] text-[#5f4a27]',
        };
  }
  if (tone === 'slate') {
    return isDark
      ? {
          card: 'bg-[#222427] border-[#393f47]',
          icon: 'text-[#9fb3c8]',
          title: 'text-[#e2e8f0]',
          badge: 'bg-[#9fb3c8]/15 text-[#b6c6d6] border-[#9fb3c8]/25',
          detail: 'bg-[#181a1d] text-[#adb8c4]',
        }
      : {
          card: 'bg-[#f3f5f7] border-[#d6dce2]',
          icon: 'text-[#465b70]',
          title: 'text-[#1f2e3d]',
          badge: 'bg-[#465b70]/10 text-[#384b5d] border-[#465b70]/20',
          detail: 'bg-[#e9edf1] text-[#3d4d5c]',
        };
  }
  return isDark
    ? {
        card: 'bg-[#2f2624] border-[#4a3935]',
        icon: 'text-[#e0a292]',
        title: 'text-[#f6dfd8]',
        badge: 'bg-[#e0a292]/15 text-[#e9b6a8] border-[#e0a292]/25',
        detail: 'bg-[#221c1a] text-[#c7b9b5]',
      }
    : {
        card: 'bg-[#faf3f1] border-[#e8d5cf]',
        icon: 'text-[#9a4d3c]',
        title: 'text-[#4f261c]',
        badge: 'bg-[#9a4d3c]/10 text-[#863f30] border-[#9a4d3c]/20',
        detail: 'bg-[#f4ebe8] text-[#5e443d]',
      };
};
