import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
  type JsonWebKey,
} from 'node:crypto';

export const GOOGLE_OAUTH_COOKIE_NAME = 'iching_google_oauth';
export const GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS = 600; // 10 minutes

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_HTTP_TIMEOUT_MS = 10_000;
const RETURN_TO_MAX_LENGTH = 512;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWKS_MIN_TTL_MS = 60_000;
const JWKS_MAX_TTL_MS = 86_400_000;
const JWKS_DEFAULT_TTL_MS = 3_600_000;
const JWKS_FORCED_REFRESH_COOLDOWN_MS = 30_000;

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GoogleOAuthStatePayload {
  state: string;
  codeVerifier: string;
  nonce: string;
  returnTo: string;
  locale: 'en' | 'zh';
  claimChartId?: string;
  issuedAt: number;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export type GoogleIdTokenErrorCode = 'google_email_unverified' | 'google_token_invalid';

export class GoogleIdTokenError extends Error {
  readonly code: GoogleIdTokenErrorCode;

  constructor(code: GoogleIdTokenErrorCode, message: string) {
    super(message);
    this.name = 'GoogleIdTokenError';
    this.code = code;
  }
}

export function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: `${getAppBaseUrl()}/api/auth/google/callback`,
  };
}

export function isGoogleOAuthEnabled(): boolean {
  return getGoogleOAuthConfig() !== null;
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function sanitizeReturnTo(raw: string | null | undefined, fallback = '/account'): string {
  if (!raw) return fallback;
  const candidate = raw.trim();
  if (!candidate || candidate.length > RETURN_TO_MAX_LENGTH) return fallback;
  if (!candidate.startsWith('/')) return fallback;
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) return fallback;
  if (candidate.includes('\\') || candidate.includes('\r') || candidate.includes('\n')) {
    return fallback;
  }
  for (let i = 0; i < candidate.length; i += 1) {
    const code = candidate.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  if (candidate.startsWith('/api/')) return fallback;

  try {
    const parsed = new URL(candidate, 'http://local.invalid');
    if (parsed.origin !== 'http://local.invalid') return fallback;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return fallback;
    if (parsed.pathname.startsWith('/api/')) return fallback;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return fallback;
  }
}

export function sanitizeClaimChartId(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return UUID_RE.test(trimmed) ? trimmed : undefined;
}

function deriveOAuthStateSigningKey(clientSecret: string): Buffer {
  return createHmac('sha256', clientSecret).update('iching-google-oauth-state-v1').digest();
}

export function signGoogleOAuthState(
  payload: GoogleOAuthStatePayload,
  clientSecret: string,
): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const key = deriveOAuthStateSigningKey(clientSecret);
  const sig = createHmac('sha256', key).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyGoogleOAuthState(
  rawCookie: string | null | undefined,
  clientSecret: string,
  nowMs = Date.now(),
): GoogleOAuthStatePayload | null {
  if (!rawCookie || !clientSecret) return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [data, sig] = parts;
  const key = deriveOAuthStateSigningKey(clientSecret);
  const expectedSig = createHmac('sha256', key).update(data).digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj.state !== 'string' ||
    !obj.state ||
    typeof obj.codeVerifier !== 'string' ||
    !obj.codeVerifier ||
    typeof obj.nonce !== 'string' ||
    !obj.nonce ||
    typeof obj.returnTo !== 'string' ||
    (obj.locale !== 'en' && obj.locale !== 'zh') ||
    typeof obj.issuedAt !== 'number' ||
    !Number.isFinite(obj.issuedAt)
  ) {
    return null;
  }

  if (obj.issuedAt > nowMs + 60_000) return null;
  if (nowMs - obj.issuedAt > GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000) return null;

  const claimChartId =
    typeof obj.claimChartId === 'string' ? sanitizeClaimChartId(obj.claimChartId) : undefined;

  return {
    state: obj.state,
    codeVerifier: obj.codeVerifier,
    nonce: obj.nonce,
    returnTo: sanitizeReturnTo(obj.returnTo, '/account'),
    locale: obj.locale,
    ...(claimChartId ? { claimChartId } : {}),
    issuedAt: obj.issuedAt,
  };
}

export function googleOAuthCookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${GOOGLE_OAUTH_COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS}${secure}`;
}

export function createGoogleAuthorizationRequest(params: {
  config: GoogleOAuthConfig;
  returnTo?: string | null;
  locale?: 'en' | 'zh';
  claimChartId?: string | null;
  nowMs?: number;
}): {
  authorizeUrl: string;
  cookieValue: string;
  payload: GoogleOAuthStatePayload;
} {
  const state = randomBytes(32).toString('hex');
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const nonce = randomBytes(24).toString('hex');
  const returnTo = sanitizeReturnTo(params.returnTo, '/account');
  const locale: 'en' | 'zh' = params.locale === 'zh' ? 'zh' : 'en';
  const claimChartId = sanitizeClaimChartId(params.claimChartId);
  const issuedAt = params.nowMs ?? Date.now();

  const payload: GoogleOAuthStatePayload = {
    state,
    codeVerifier,
    nonce,
    returnTo,
    locale,
    ...(claimChartId ? { claimChartId } : {}),
    issuedAt,
  };

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set('client_id', params.config.clientId);
  authUrl.searchParams.set('redirect_uri', params.config.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  return {
    authorizeUrl: authUrl.toString(),
    cookieValue: signGoogleOAuthState(payload, params.config.clientSecret),
    payload,
  };
}

export async function exchangeGoogleCodeForTokens(params: {
  code: string;
  codeVerifier: string;
  config: GoogleOAuthConfig;
  fetchImpl?: typeof fetch;
}): Promise<{ idToken: string }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    redirect_uri: params.config.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: params.codeVerifier,
  });

  const res = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
    signal: AbortSignal.timeout(GOOGLE_HTTP_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Google token exchange failed with status ${res.status}.`);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new Error('Google token exchange returned malformed JSON.');
  }

  if (!data || typeof data !== 'object') {
    throw new Error('Google token exchange returned invalid payload.');
  }

  const idToken = (data as Record<string, unknown>).id_token;
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Google token exchange response missing id_token.');
  }

  return { idToken };
}

interface JwksCache {
  keys: Map<string, JsonWebKey>;
  expiresAtMs: number;
  lastFetchedAtMs: number;
}

let jwksCache: JwksCache | null = null;

export function __resetGoogleJwksCacheForTests(): void {
  jwksCache = null;
}

function parseMaxAgeMs(cacheControlHeader: string | null): number {
  if (!cacheControlHeader) return JWKS_DEFAULT_TTL_MS;
  const match = cacheControlHeader.match(/max-age=(\d+)/i);
  if (!match) return JWKS_DEFAULT_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds)) return JWKS_DEFAULT_TTL_MS;
  const ms = seconds * 1000;
  return Math.max(JWKS_MIN_TTL_MS, Math.min(JWKS_MAX_TTL_MS, ms));
}

async function fetchGoogleJwks(fetchFn: typeof fetch, nowMs: number): Promise<JwksCache> {
  const res = await fetchFn(GOOGLE_JWKS_ENDPOINT, {
    cache: 'no-store',
    signal: AbortSignal.timeout(GOOGLE_HTTP_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new GoogleIdTokenError(
      'google_token_invalid',
      `Failed to fetch Google JWKS (${res.status}).`,
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new GoogleIdTokenError('google_token_invalid', 'Google JWKS returned malformed JSON.');
  }

  const rawKeys =
    data && typeof data === 'object' ? (data as Record<string, unknown>).keys : null;
  if (!Array.isArray(rawKeys)) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google JWKS payload missing keys array.');
  }

  const keys = new Map<string, JsonWebKey>();
  for (const item of rawKeys) {
    if (item && typeof item === 'object') {
      const k = item as JsonWebKey & { kid?: unknown; use?: unknown; alg?: unknown };
      if (
        typeof k.kid === 'string' &&
        k.kid.length > 0 &&
        k.kty === 'RSA' &&
        (k.use === undefined || k.use === 'sig') &&
        (k.alg === undefined || k.alg === 'RS256')
      ) {
        keys.set(k.kid, k);
      }
    }
  }

  if (keys.size === 0) {
    throw new GoogleIdTokenError(
      'google_token_invalid',
      'Google JWKS returned no usable RSA signing keys.',
    );
  }

  const ttlMs = parseMaxAgeMs(res.headers.get('cache-control'));
  const nextCache: JwksCache = {
    keys,
    expiresAtMs: nowMs + ttlMs,
    lastFetchedAtMs: nowMs,
  };
  jwksCache = nextCache;
  return nextCache;
}

async function getGooglePublicKeyByKid(
  kid: string,
  fetchFn: typeof fetch,
  nowMs: number,
): Promise<JsonWebKey | null> {
  if (!jwksCache || nowMs >= jwksCache.expiresAtMs) {
    const fresh = await fetchGoogleJwks(fetchFn, nowMs);
    return fresh.keys.get(kid) ?? null;
  }

  const cached = jwksCache.keys.get(kid);
  if (cached) return cached;

  if (nowMs - jwksCache.lastFetchedAtMs >= JWKS_FORCED_REFRESH_COOLDOWN_MS) {
    const fresh = await fetchGoogleJwks(fetchFn, nowMs);
    return fresh.keys.get(kid) ?? null;
  }

  return null;
}

function sanitizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 120);
}

function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function verifyGoogleIdToken(params: {
  idToken: string;
  expectedClientId: string;
  expectedNonce: string;
  nowMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedGoogleIdentity> {
  const fetchFn = params.fetchImpl ?? fetch;
  const nowMs = params.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  const segments = params.idToken.split('.');
  if (segments.length !== 3 || !segments[0] || !segments[1] || !segments[2]) {
    throw new GoogleIdTokenError('google_token_invalid', 'Malformed Google ID token.');
  }
  const [headerB64, payloadB64, sigB64] = segments;

  let header: Record<string, unknown>;
  try {
    const parsed = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Header is not an object');
    }
    header = parsed as Record<string, unknown>;
  } catch {
    throw new GoogleIdTokenError('google_token_invalid', 'Invalid Google ID token header.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new GoogleIdTokenError('google_token_invalid', 'Unsupported Google ID token algorithm or missing kid.');
  }

  const jwk = await getGooglePublicKeyByKid(header.kid, fetchFn, nowMs);
  if (!jwk) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google signing key not found.');
  }

  let signatureValid = false;
  try {
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    signatureValid = verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      publicKey,
      Buffer.from(sigB64, 'base64url'),
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google ID token signature verification failed.');
  }

  let claims: Record<string, unknown>;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Payload is not an object');
    }
    claims = parsed as Record<string, unknown>;
  } catch {
    throw new GoogleIdTokenError('google_token_invalid', 'Invalid Google ID token payload.');
  }

  const iss = claims.iss;
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw new GoogleIdTokenError('google_token_invalid', 'Invalid Google ID token issuer.');
  }

  if (claims.aud !== params.expectedClientId) {
    throw new GoogleIdTokenError('google_token_invalid', 'Invalid Google ID token audience.');
  }

  if (claims.azp !== undefined && claims.azp !== params.expectedClientId) {
    throw new GoogleIdTokenError('google_token_invalid', 'Invalid Google ID token authorized party.');
  }

  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || nowSec >= claims.exp + 60) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google ID token has expired.');
  }

  if (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > nowSec + 300) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google ID token issued-at time is invalid.');
  }

  if (typeof claims.nonce !== 'string' || !safeEqual(claims.nonce, params.expectedNonce)) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google ID token nonce mismatch.');
  }

  const sub = typeof claims.sub === 'string' ? claims.sub.trim() : '';
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!sub || !email) {
    throw new GoogleIdTokenError('google_token_invalid', 'Google ID token missing sub or email.');
  }

  if (claims.email_verified !== true) {
    throw new GoogleIdTokenError(
      'google_email_unverified',
      'Google account email is not verified.',
    );
  }

  return {
    sub,
    email,
    displayName: sanitizeDisplayName(claims.name),
    avatarUrl: sanitizeAvatarUrl(claims.picture),
  };
}
