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
  compactCard: string;
  icon: string;
  title: string;
  detail: string;
}

export const getErrorToneStyles = (tone: string | undefined, isDark: boolean): ErrorToneStyles => {
  const card = isDark
    ? 'bg-[#22201d] border-[rgba(243,239,231,0.10)]'
    : 'bg-[#efeae1]/75 border-[rgba(31,29,26,0.10)]';
  const compactCard = isDark
    ? 'bg-[#22201d]/75 border-[rgba(243,239,231,0.08)]'
    : 'bg-[#efeae1]/55 border-[rgba(31,29,26,0.08)]';
  const title = isDark ? 'text-[#f3efe7]' : 'text-[#1f1d1a]';
  const detail = isDark
    ? 'bg-[#191816] border border-[rgba(243,239,231,0.08)] text-[#aba59a]'
    : 'bg-[#e9e3d8] text-[#59544c]';

  if (tone === 'amber') {
    return {
      card,
      compactCard,
      icon: isDark ? 'text-[#e2b969]' : 'text-[#8a5b14]',
      title,
      detail,
    };
  }
  if (tone === 'slate') {
    return {
      card,
      compactCard,
      icon: isDark ? 'text-[#aba59a]' : 'text-[#59544c]',
      title,
      detail,
    };
  }
  return {
    card,
    compactCard,
    icon: isDark ? 'text-[#e58f82]' : 'text-[#9e3528]',
    title,
    detail,
  };
};
