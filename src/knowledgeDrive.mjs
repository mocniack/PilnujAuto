// Pobieranie bazy wiedzy PilnujAuto z Google Drive (plan 2026-12-28).
//
// Konto usługi tylko do odczytu jednego pliku bazy wiedzy. Klucz
// prywatny istnieje wyłącznie w zmiennych środowiskowych Rendera:
//   GOOGLE_SERVICE_ACCOUNT_JSON
//     albo GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
//   PILNUJAUTO_KNOWLEDGE_DRIVE_FILE_ID
// Opcjonalnie PILNUJAUTO_KNOWLEDGE_DRIVE_REFRESH_MS (domyślnie 15 min).
//
// JWT RS256 podpisujemy wbudowanym crypto, bez nowych zależności.
// Błędny plik / brak dostępu nigdy nie nadpisuje ostatniej dobrej
// kopii w pamięci; po restarcie bez Dysku działa lokalny seed.

import crypto from 'node:crypto';

export const KNOWLEDGE_DRIVE_DEFAULT_REFRESH_MS = 15 * 60 * 1000;
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const FETCH_TIMEOUT_MS = 15_000;

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function normalizePrivateKey(value) {
  return String(value || '').replace(/\\n/g, '\n').trim();
}

/**
 * Konfiguracja z env. Zwraca null, gdy brakuje kompletu danych —
 * serwer działa wtedy jak dotąd na lokalnym seedzie.
 */
export function knowledgeDriveConfig(env = process.env) {
  const fileId = String(env.PILNUJAUTO_KNOWLEDGE_DRIVE_FILE_ID || '').trim();
  if (!fileId) return null;
  let email = String(env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  let privateKey = normalizePrivateKey(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);
  const rawJson = String(env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      email = String(parsed.client_email || email).trim();
      privateKey = normalizePrivateKey(parsed.private_key || privateKey);
    } catch {
      return null;
    }
  }
  if (!email || !privateKey.includes('PRIVATE KEY')) return null;
  const refreshRaw = Number(env.PILNUJAUTO_KNOWLEDGE_DRIVE_REFRESH_MS);
  const refreshMs = Number.isFinite(refreshRaw) && refreshRaw >= 60_000
    ? Math.floor(refreshRaw)
    : KNOWLEDGE_DRIVE_DEFAULT_REFRESH_MS;
  return { fileId, email, privateKey, refreshMs };
}

/** JWT RS256 dla konta usługi (scope tylko odczyt Dysku). */
export function buildServiceAccountJwt({ email, privateKey }, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: email,
    scope: DRIVE_SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600,
  }));
  const signingInput = `${header}.${claims}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey);
  return `${signingInput}.${base64url(signature)}`;
}

class DriveSyncError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function createKnowledgeDriveSync({
  knowledgeBase,
  env = process.env,
  config = knowledgeDriveConfig(env),
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  logger = console,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
} = {}) {
  let accessToken = '';
  let accessTokenExpiresAt = 0;
  let lastGoodVersion = '';
  let source = 'seed';
  let lastSuccessAt = null;
  let lastCheckAt = null;
  let lastError = null;
  let timer = null;
  let inFlight = null;

  const status = () => ({
    configured: Boolean(config),
    source,
    entries: knowledgeBase?.entries?.size ?? 0,
    lastSuccessAt,
    lastCheckAt,
    lastError,
    refreshMs: config?.refreshMs ?? KNOWLEDGE_DRIVE_DEFAULT_REFRESH_MS,
  });

  async function fetchWithTimeout(url, options = {}) {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      return await fetchImpl(url, { ...options, signal: ctrl.signal });
    } catch {
      throw new DriveSyncError('drive_network_error');
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getAccessToken() {
    if (accessToken && now() < accessTokenExpiresAt - 60_000) return accessToken;
    let jwt;
    try {
      jwt = buildServiceAccountJwt(config, now());
    } catch {
      throw new DriveSyncError('drive_auth_failed');
    }
    const res = await fetchWithTimeout(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }).toString(),
    });
    if (!res.ok) throw new DriveSyncError('drive_auth_failed');
    const data = await res.json().catch(() => null);
    if (!data?.access_token) throw new DriveSyncError('drive_auth_failed');
    accessToken = String(data.access_token);
    const expiresIn = Number(data.expires_in);
    accessTokenExpiresAt = now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000;
    return accessToken;
  }

  async function driveGet(path, errorCode) {
    const token = await getAccessToken();
    const res = await fetchWithTimeout(`${DRIVE_API}/${encodeURIComponent(config.fileId)}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      accessToken = '';
      accessTokenExpiresAt = 0;
    }
    if (!res.ok) throw new DriveSyncError(errorCode);
    return res;
  }

  async function checkOnce() {
    if (!config) return { ok: false, configured: false, source, error: 'drive_not_configured' };
    lastCheckAt = new Date(now()).toISOString();
    try {
      const metaRes = await driveGet(
        '?fields=id,name,mimeType,modifiedTime,version,size,md5Checksum&supportsAllDrives=true',
        'drive_metadata_failed',
      );
      const meta = await metaRes.json().catch(() => null);
      if (!meta || typeof meta !== 'object') throw new DriveSyncError('drive_metadata_failed');
      const version = [meta.version, meta.modifiedTime, meta.md5Checksum, meta.size]
        .filter((v) => v !== undefined && v !== null && v !== '')
        .join('|');
      if (version && version === lastGoodVersion) {
        lastError = null;
        return { ok: true, configured: true, source, unchanged: true, entries: status().entries };
      }
      const mediaRes = await driveGet('?alt=media&supportsAllDrives=true', 'drive_download_failed');
      const text = await mediaRes.text().catch(() => '');
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new DriveSyncError('drive_bad_json');
      }
      const list = Array.isArray(parsed) ? parsed : parsed?.entries;
      if (!Array.isArray(list)) throw new DriveSyncError('drive_bad_json');
      // replaceEntries waliduje normalizeEntry i przy zerze poprawnych
      // wpisów zwraca 0 bez ruszania obecnej (dobrej) kopii.
      const applied = knowledgeBase.replaceEntries(list);
      if (!applied) throw new DriveSyncError('drive_no_valid_entries');
      lastGoodVersion = version;
      source = 'drive';
      lastSuccessAt = new Date(now()).toISOString();
      lastError = null;
      return { ok: true, configured: true, source, unchanged: false, entries: applied };
    } catch (e) {
      const code = e instanceof DriveSyncError ? e.code : 'drive_network_error';
      lastError = code;
      logger?.error?.(JSON.stringify({
        t: new Date(now()).toISOString(),
        path: 'knowledge-drive',
        driveError: code,
        source,
      }));
      return { ok: false, configured: true, source, error: code, entries: status().entries };
    }
  }

  function checkNow() {
    if (!inFlight) {
      inFlight = checkOnce().finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  function start() {
    if (!config || timer) return status();
    void checkNow();
    timer = setIntervalImpl(() => { void checkNow(); }, config.refreshMs);
    timer?.unref?.();
    return status();
  }

  function stop() {
    if (timer) clearIntervalImpl(timer);
    timer = null;
  }

  return { checkNow, start, stop, status, configured: Boolean(config) };
}
