/**
 * Coin metadata (avatar + socials + description) and tax-allocation
 * helpers. On-chain (CoinFactory): description is the metadataURI
 * string (<= 256 bytes), avatar is a compressed data URI string
 * (<= 4096 bytes), socials is a JSON string (<= 1024 bytes).
 * Parsing is tolerant of legacy packed-JSON metadata so old coins
 * render without invented data.
 */
import type { SocialLinks, TaxAllocation } from '@/types/protocol';

export const SOCIAL_KEYS = [
  'telegram',
  'twitter',
  'github',
  'youtube',
  'debox',
  'website',
  'ave',
] as const;
export type SocialKey = (typeof SOCIAL_KEYS)[number];

export const SOCIAL_LABELS: Record<SocialKey, string> = {
  telegram: 'Telegram',
  twitter: 'Twitter',
  github: 'GitHub',
  youtube: 'YouTube',
  debox: 'DeBox',
  website: 'Website',
  ave: 'Ave',
};

export const SOCIAL_PLACEHOLDERS: Record<SocialKey, string> = {
  telegram: 'https://t.me/username',
  twitter: 'https://x.com/username',
  github: 'https://github.com/username',
  youtube: 'https://www.youtube.com/@channel',
  debox: 'https://m.debox.pro/group?id=groupid',
  website: 'https://example.com',
  ave: 'https://c.ave.ai/...',
};

/** Four tax-allocation buckets, in display order. Values are percents
 *  in the form and basis points (of the tax) on-chain. */
export const TAX_ALLOC_KEYS = ['creator', 'burn', 'dividend', 'liquidity'] as const;
export type TaxAllocKey = (typeof TAX_ALLOC_KEYS)[number];

/** Form default / reset target (whole percents, sums to 100). */
export const DEFAULT_TAX_ALLOC_PCT: TaxAllocation = {
  creator: 25,
  burn: 25,
  dividend: 40,
  liquidity: 10,
};

/** On-chain byte budgets (CoinFactory.createCoin). */
export const DESCRIPTION_MAX_BYTES = 256;
export const AVATAR_MAX_BYTES = 4096;
export const SOCIALS_MAX_BYTES = 1024;
/** Avatar data-URI character budget after compression. */
export const AVATAR_MAX_CHARS = 2600;

export interface CoinMetadata {
  avatar: string;
  socials: SocialLinks;
  description: string;
}

export const EMPTY_METADATA: CoinMetadata = { avatar: '', socials: {}, description: '' };

const byteLen = (s: string): number => new TextEncoder().encode(s).length;

/** Only inline images or https images are ever rendered as avatars. */
export function isSafeAvatar(v: string): boolean {
  return /^data:image\/(webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=]+$/.test(v) ||
    /^https:\/\/[^\s"'<>]+$/.test(v);
}

/** Social links render as anchors only when they are plain http(s) URLs. */
export function isSafeSocialUrl(v: string): boolean {
  return /^https?:\/\/[^\s"'<>]+$/.test(v.trim());
}

function cleanSocials(raw: unknown): SocialLinks {
  const out: SocialLinks = {};
  if (!raw || typeof raw !== 'object') return out;
  const rec = raw as Record<string, unknown>;
  for (const k of SOCIAL_KEYS) {
    const v = rec[k];
    if (typeof v === 'string' && v.trim() && isSafeSocialUrl(v)) out[k] = v.trim();
  }
  return out;
}

/** Parse the on-chain metadata string. Never throws. */
export function parseCoinMetadata(raw: string | null | undefined): CoinMetadata {
  const s = (raw || '').trim();
  if (!s) return { ...EMPTY_METADATA, socials: {} };
  if (s.startsWith('{')) {
    try {
      const obj = JSON.parse(s) as Record<string, unknown>;
      const avatar = typeof obj.avatar === 'string' && isSafeAvatar(obj.avatar) ? obj.avatar : '';
      const description =
        typeof obj.description === 'string'
          ? obj.description
          : typeof obj.tagline === 'string'
            ? obj.tagline
            : '';
      // Socials may be nested under `socials` or flat at top level.
      const socials = { ...cleanSocials(obj), ...cleanSocials(obj.socials) };
      return { avatar, socials, description };
    } catch {
      return { avatar: '', socials: {}, description: '' };
    }
  }
  if (isSafeAvatar(s) && s.startsWith('data:image/'))
    return { avatar: s, socials: {}, description: '' };
  // Legacy free-text / URI metadata: keep as description text only.
  return { avatar: '', socials: {}, description: s };
}

/** Pack form metadata into the on-chain JSON string ('' when empty). */
export function packCoinMetadata(meta: CoinMetadata): string {
  const socials: SocialLinks = {};
  for (const k of SOCIAL_KEYS) {
    const v = meta.socials[k]?.trim();
    if (v) socials[k] = v;
  }
  const obj: Record<string, unknown> = {};
  if (meta.avatar) obj.avatar = meta.avatar;
  if (meta.description.trim()) obj.description = meta.description.trim();
  if (Object.keys(socials).length) obj.socials = socials;
  return Object.keys(obj).length ? JSON.stringify(obj) : '';
}

export function metadataByteLen(meta: CoinMetadata): number {
  return byteLen(packCoinMetadata(meta));
}

export const byteLength = byteLen;

/** Socials as the on-chain JSON string ('' when none set). */
export function packSocials(socials: SocialLinks): string {
  const out: SocialLinks = {};
  for (const k of SOCIAL_KEYS) {
    const v = socials[k]?.trim();
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? JSON.stringify(out) : '';
}

/** Parse the on-chain socials JSON string. Never throws. */
export function parseSocials(raw: string | null | undefined): SocialLinks {
  const s = (raw || '').trim();
  if (!s.startsWith('{')) return {};
  try {
    return cleanSocials(JSON.parse(s));
  } catch {
    return {};
  }
}

/** 0 -> "0%", 250 -> "2.5%", 1000 -> "10%". */
export function fmtTaxBps(bps: number | null | undefined): string {
  if (bps == null || !isFinite(bps)) return '—';
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;
}
