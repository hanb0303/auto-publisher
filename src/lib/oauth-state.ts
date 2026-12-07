import crypto from 'crypto';
import { Platform } from './types';

export interface OAuthStatePayload {
  channelId: string;
  platform: Platform;
  nonce: string;
  iat: number;
  exp: number;
}

function getSigningKey(): Buffer {
  const raw = process.env.OAUTH_STATE_SECRET || process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('OAUTH_STATE_SECRET 또는 TOKEN_ENCRYPTION_KEY 환경변수가 필요해요.');
    }
    return crypto.createHmac('sha256', 'dev-fallback-key-32-bytes-long!!').update('oauth-state-v1').digest();
  }
  return crypto.createHmac('sha256', raw).update('oauth-state-v1').digest();
}

export function signOAuthState(params: {
  channelId: string;
  platform: Platform;
  nonce: string;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: OAuthStatePayload = {
    channelId: params.channelId,
    platform: params.platform,
    nonce: params.nonce,
    iat: now,
    exp: now + 600,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', getSigningKey()).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function verifyOAuthState(
  token: string,
  expectedPlatform: Platform,
  expectedNonce: string
): OAuthStatePayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(payloadB64).digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as OAuthStatePayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.channelId || parsed.platform !== expectedPlatform || parsed.exp < now) return null;
    const na = Buffer.from(parsed.nonce || '');
    const nb = Buffer.from(expectedNonce || '');
    if (na.length === 0 || na.length !== nb.length || !crypto.timingSafeEqual(na, nb)) return null;
    return parsed;
  } catch {
    return null;
  }
}
