// Tryb autora PilnujAuto — hasło administratora sprawdza SERWER
// (Michał 2026-12-25: „Wdrażaj sprawdzanie hasła autora na serwerze,
// hasło ustawię sam”). Wcześniej (5.37) sól i skrót hasła były w APK:
// jedno wspólne hasło działało w każdej kopii aplikacji, bez limitu
// prób i bez możliwości unieważnienia bez nowej wersji.
//
// Zasady:
// - hasło ustawia sam autor przy pierwszym włączeniu trybu autora
//   (aplikacja każe wpisać je dwa razy); serwer trzyma wyłącznie
//   skrót scrypt z losową solą — hasła nie zna ani kod, ani raport;
// - błędne próby są limitowane per IP+instalacja (blokada czasowa),
//   poprawne hasło zwraca token autora (HMAC) zapisywany na telefonie;
// - unieważnienie hasła na serwerze działa od razu, bez nowej APK:
//   tokeny są podpisane sekretem wyprowadzonym z rekordu hasła, więc
//   usunięcie/zmiana rekordu unieważnia wszystkie wydane tokeny;
// - trwałość: rekord z ustawienia w aplikacji zapisuje się w pliku
//   danych (na Renderze system plików jest ulotny — po restarcie
//   serwera hasło trzeba ustawić ponownie, a stare tokeny przestają
//   działać). Trwały wariant: zmienna środowiskowa
//   AUTHOR_PASSWORD_RECORD w formacie „scrypt:<sól hex>:<skrót hex>”
//   ustawiona przez autora w panelu hostingu — wtedy ustawianie hasła
//   z aplikacji jest na stałe zamknięte, a unieważnienie na stałe to
//   zmiana/usunięcie tej zmiennej (endpoint revoke blokuje od razu
//   do restartu). Rekord zwracany przy ustawieniu hasła służy właśnie
//   do wklejenia w tę zmienną; pokazuje go tylko aplikacja autora
//   po odblokowaniu.

import crypto from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const DATA_PATH =
  process.env.PILNUJAUTO_AUTHOR_PATH ||
  join(process.env.PILNUJAUTO_DATA_DIR || '/tmp/pilnujauto-data', 'author.json');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };
const TOKEN_TTL_MS = 180 * 24 * 3600_000; // token autora: 180 dni
const MAX_FAILURES = 5; // błędnych prób przed blokadą
const FAILURE_WINDOW_MS = 15 * 60_000; // okno liczenia błędów / blokady
export const AUTHOR_PASSWORD_MIN = 8;
export const AUTHOR_PASSWORD_MAX = 128;

function scryptHash(password, saltHex) {
  return crypto
    .scryptSync(password, Buffer.from(saltHex, 'hex'), SCRYPT.keylen, {
      N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    })
    .toString('hex');
}

function makeRecord(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: scryptHash(password, salt), createdAt: new Date().toISOString() };
}

function parseEnvRecord(value) {
  const match = /^scrypt:([0-9a-f]{32}):([0-9a-f]{64})$/i.exec(String(value || '').trim());
  if (!match) return null;
  return { salt: match[1].toLowerCase(), hash: match[2].toLowerCase(), createdAt: null };
}

function loadFileRecord() {
  try {
    const parsed = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
    if (/^[0-9a-f]{32}$/.test(parsed?.salt || '') && /^[0-9a-f]{64}$/.test(parsed?.hash || '')) {
      return { salt: parsed.salt, hash: parsed.hash, createdAt: parsed.createdAt || null };
    }
  } catch { /* brak pliku = hasło jeszcze nieustawione */ }
  return null;
}

export class AuthorAuth {
  constructor() {
    this.envRecord = parseEnvRecord(process.env.AUTHOR_PASSWORD_RECORD);
    this.fileRecord = this.envRecord ? null : loadFileRecord();
    // Unieważnienie rekordu ze zmiennej środowiskowej: blokada w RAM
    // do restartu; trwałe unieważnienie = zmiana zmiennej w panelu.
    this.envRevoked = false;
    this.failures = new Map(); // klucz IP+instalacja -> znaczniki błędów
  }

  get record() {
    if (this.envRecord) return this.envRevoked ? null : this.envRecord;
    return this.fileRecord;
  }

  get configured() {
    return Boolean(this.record);
  }

  /** Czy ustawianie hasła z aplikacji jest otwarte (pierwsze włączenie). */
  get setupOpen() {
    return !this.envRecord && !this.fileRecord;
  }

  recordString() {
    const record = this.record;
    return record ? `scrypt:${record.salt}:${record.hash}` : null;
  }

  saveFileRecord() {
    try {
      mkdirSync(dirname(DATA_PATH), { recursive: true });
      writeFileSync(DATA_PATH, JSON.stringify(this.fileRecord), { mode: 0o600 });
    } catch { /* RAM nadal trzyma rekord do restartu serwera */ }
  }

  clearFileRecord() {
    try { rmSync(DATA_PATH, { force: true }); } catch { /* brak pliku */ }
  }

  passwordOk(password) {
    const record = this.record;
    if (!record || typeof password !== 'string' || !password) return false;
    const candidate = Buffer.from(scryptHash(password, record.salt), 'hex');
    const expected = Buffer.from(record.hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  }

  // Sekret podpisu tokenów wyprowadzony z rekordu hasła: zmiana albo
  // unieważnienie hasła unieważnia wszystkie wcześniej wydane tokeny.
  tokenSecret() {
    const record = this.record;
    if (!record) return null;
    return crypto.createHash('sha256')
      .update(`pilnujauto-author-token:${record.salt}:${record.hash}`)
      .digest();
  }

  issueToken(now = Date.now()) {
    const secret = this.tokenSecret();
    if (!secret) return null;
    const payload = Buffer.from(JSON.stringify({
      role: 'author', iat: now, exp: now + TOKEN_TTL_MS,
    })).toString('base64url');
    const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    return { token: `${payload}.${signature}`, expiresAt: new Date(now + TOKEN_TTL_MS).toISOString() };
  }

  verifyToken(token, now = Date.now()) {
    const secret = this.tokenSecret();
    if (!secret || typeof token !== 'string') return false;
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return false;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return data.role === 'author' && Number(data.exp) > now;
    } catch {
      return false;
    }
  }

  /** Blokada po błędnych próbach; zwraca sekundy do końca blokady albo 0. */
  lockoutSeconds(key, now = Date.now()) {
    const list = (this.failures.get(key) || []).filter((t) => now - t < FAILURE_WINDOW_MS);
    this.failures.set(key, list);
    if (list.length < MAX_FAILURES) return 0;
    return Math.max(1, Math.ceil((list[0] + FAILURE_WINDOW_MS - now) / 1000));
  }

  noteFailure(key, now = Date.now()) {
    const list = (this.failures.get(key) || []).filter((t) => now - t < FAILURE_WINDOW_MS);
    list.push(now);
    this.failures.set(key, list);
    if (this.failures.size > 10000) this.failures.clear();
  }

  noteSuccess(key) {
    this.failures.delete(key);
  }

  /**
   * Pierwsze ustawienie hasła przez autora. Zwraca {token, expiresAt,
   * record} albo {error}. Rekord służy autorowi do trwałego zapisu
   * w zmiennej AUTHOR_PASSWORD_RECORD (patrz nagłówek modułu).
   */
  setup(password) {
    if (!this.setupOpen) return { error: 'already_configured' };
    if (typeof password !== 'string' ||
        password.length < AUTHOR_PASSWORD_MIN || password.length > AUTHOR_PASSWORD_MAX) {
      return { error: 'weak_password' };
    }
    this.fileRecord = makeRecord(password);
    this.saveFileRecord();
    return { ...this.issueToken(), record: this.recordString() };
  }

  unlock(password, key) {
    if (!this.configured) return { error: 'not_configured' };
    const locked = this.lockoutSeconds(key);
    if (locked > 0) return { error: 'locked', retryAfterSeconds: locked };
    if (!this.passwordOk(password)) {
      this.noteFailure(key);
      const retry = this.lockoutSeconds(key);
      return retry > 0
        ? { error: 'locked', retryAfterSeconds: retry }
        : { error: 'bad_password' };
    }
    this.noteSuccess(key);
    return { ...this.issueToken() };
  }

  /** Unieważnienie hasła: od razu, bez nowej APK. Wymaga hasła. */
  revoke(password, key) {
    if (!this.configured) return { error: 'not_configured' };
    const locked = this.lockoutSeconds(key);
    if (locked > 0) return { error: 'locked', retryAfterSeconds: locked };
    if (!this.passwordOk(password)) {
      this.noteFailure(key);
      return { error: 'bad_password' };
    }
    this.noteSuccess(key);
    if (this.envRecord) {
      this.envRevoked = true;
      return { ok: true, durable: false };
    }
    this.fileRecord = null;
    this.clearFileRecord();
    return { ok: true, durable: true };
  }
}

export const authorAuth = new AuthorAuth();
