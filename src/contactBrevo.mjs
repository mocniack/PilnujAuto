// Formularz kontaktowy strony PilnujAuto (Michał 2026-12-27:
// „Nie chce zeby sie otwierala poczta tylko ma wysylac wszystko
// przez nasza strone”). Wiadomość wysyła serwer na
// pilnujauto@gmail.com, użytkownik nie otwiera własnej poczty.
//
// Trasy wysyłki, wszystkie z sekretami wyłącznie w zmiennych
// środowiskowych Rendera (nigdy w kodzie, czacie ani logach):
// 1. Brevo API po HTTPS — darmowy plan, działa na darmowym
//    Renderze (port 443), wymaga konta Brevo i zweryfikowanego
//    nadawcy pilnujauto@gmail.com.
// 2. Gmail API po HTTPS (OAuth2) — też darmowy Render, ale
//    refresh token aplikacji w trybie Testing wygasa po 7 dniach.
// 3. SMTP smtp.gmail.com:465 z hasłem aplikacji Gmail — działa
//    dopiero na płatnej instancji Rendera (darmowa blokuje SMTP).
// Hasło aplikacji i tokeny OAuth ustawia wyłącznie Michał
// w panelu Rendera. Treść wiadomości nie jest zapisywana ani
// logowana; serwer trzyma ją tylko w RAM na czas wysyłki.
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

export const CONTACT_CATEGORIES = [
  'Kontakt / pytanie',
  'Opinia o aplikacji',
  'Zgłoszenie błędu',
  'Pomysł na funkcję',
  'Testy aplikacji',
];

export const CONTACT_LIMITS = {
  name: 80,
  email: 254,
  messageMin: 5,
  messageMax: 4000,
  maxLinks: 3,
  minFillMs: 2500,
  maxFormAgeMs: 2 * 3600_000,
};

const cleanLine = (value, max) => String(value ?? '')
  .replace(/[\u0000-\u001f\u007f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

const cleanMessage = (value) => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .trim();

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

// Walidacja + anty-spam treści. Honeypot obsługuje endpoint
// (udaje sukces i nic nie wysyła), tu odrzucamy: za szybkie
// wysłanie po otwarciu formularza, przeterminowany formularz,
// nadmiar linków i pola poza listą kategorii.
export function validateContactPayload(payload, now = Date.now()) {
  const fail = (error, message, field) => ({ ok: false, error, message, field });
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return fail('bad_payload', 'Wypełnij formularz i spróbuj ponownie.');

  const name = cleanLine(payload.name ?? payload.imie, CONTACT_LIMITS.name);
  const email = cleanLine(payload.email, CONTACT_LIMITS.email).toLowerCase();
  const category = cleanLine(payload.category ?? payload.rodzaj, 60);
  const message = cleanMessage(payload.message ?? payload.wiadomosc);
  const startedAt = Number(payload.startedAt);

  if (!CONTACT_CATEGORIES.includes(category))
    return fail('bad_category', 'Wybierz rodzaj wiadomości z listy.', 'category');
  if (email && !EMAIL_RE.test(email))
    return fail('bad_email', 'Podany e-mail do odpowiedzi wygląda na nieprawidłowy. Popraw go albo zostaw pole puste.', 'email');
  if (message.length < CONTACT_LIMITS.messageMin)
    return fail('message_too_short', 'Napisz wiadomość — co najmniej kilka słów, żebyśmy wiedzieli, o co chodzi.', 'message');
  if (message.length > CONTACT_LIMITS.messageMax)
    return fail('message_too_long', `Wiadomość jest za długa (maks. ${CONTACT_LIMITS.messageMax} znaków). Skróć ją i wyślij ponownie.`, 'message');
  const links = (message.match(/https?:\/\/|www\./gi) || []).length;
  if (links > CONTACT_LIMITS.maxLinks)
    return fail('too_many_links', 'Wiadomość ma za dużo linków i wygląda jak spam. Usuń linki i wyślij ponownie.', 'message');
  if (!Number.isFinite(startedAt) || startedAt <= 0)
    return fail('bad_form', 'Odśwież stronę i wypełnij formularz ponownie.');
  const age = now - startedAt;
  if (age < CONTACT_LIMITS.minFillMs)
    return fail('too_fast', 'Chwila — formularz wysłany za szybko. Odczekaj kilka sekund i spróbuj ponownie.');
  if (age > CONTACT_LIMITS.maxFormAgeMs)
    return fail('form_expired', 'Formularz był otwarty za długo. Odśwież stronę i wyślij wiadomość ponownie.');

  return { ok: true, value: { name, email, category, message } };
}

export function isHoneypotFilled(payload) {
  return Boolean(cleanLine(payload?.website ?? payload?.firma, 200));
}

const encodeHeader = (text) => (/^[\x20-\x7e]*$/.test(text)
  ? text
  : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`);

// Surowa wiadomość RFC 822 (tekst, UTF-8). Nadawca zawsze konto
// PilnujAuto; adres użytkownika trafia tylko do Reply-To i treści,
// więc formularza nie da się użyć do podszywania się pod cudzy adres.
export function contactEmailParts(value) {
  return {
    subject: `PilnujAuto — ${value.category.toLowerCase()} ze strony`,
    body: [
      'Wiadomość z formularza kontaktowego strony PilnujAuto:',
      '',
      value.message,
      '',
      `Imię: ${value.name || 'nie podano'}`,
      `E-mail do odpowiedzi: ${value.email || 'nie podano'}`,
      `Rodzaj wiadomości: ${value.category}`,
      'Źródło: formularz kontaktowy na stronie PilnujAuto (wysłane przez serwer)',
    ].join('\n'),
  };
}

export function buildContactEmail(value, {
  from = 'pilnujauto@gmail.com',
  to = 'pilnujauto@gmail.com',
  date = new Date(),
  messageId = `<${crypto.randomUUID()}@pilnujauto.onrender.com>`,
} = {}) {
  const { subject, body } = contactEmailParts(value);
  const headers = [
    `From: ${encodeHeader('PilnujAuto — formularz strony')} <${from}>`,
    `To: <${to}>`,
    ...(value.email ? [`Reply-To: <${value.email}>`] : []),
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    'X-PilnujAuto-Form: contact',
  ];
  const encodedBody = Buffer.from(body, 'utf8').toString('base64')
    .replace(/.{1,76}/g, '$&\r\n').trimEnd();
  return `${headers.join('\r\n')}\r\n\r\n${encodedBody}\r\n`;
}

function smtpError(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

// Minimalny klient SMTP (implicit TLS, port 465) bez zależności:
// EHLO, AUTH LOGIN, MAIL FROM, RCPT TO, DATA z dot-stuffingiem.
// Odpowiedzi wieloliniowe i timeouty obsłużone; błąd nie zawiera
// hasła ani treści wiadomości.
export function sendSmtpMail({
  host = 'smtp.gmail.com', port = 465, secure = true,
  user, password, from, to, raw, timeoutMs = 15000,
} = {}) {
  return new Promise((resolve, reject) => {
    let socket;
    let buffer = '';
    let settled = false;
    const waiters = [];
    const timer = setTimeout(() => finish(smtpError('smtp_timeout')), timeoutMs);

    function finish(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.destroy(); } catch { /* już zamknięte */ }
      if (err) reject(err); else resolve({ ok: true });
    }
    function onData(chunk) {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const m = line.match(/^(\d{3})([ -])(.*)$/);
        if (!m) continue;
        if (m[2] === '-') continue; // ciąg dalszy odpowiedzi wieloliniowej
        const waiter = waiters.shift();
        if (waiter) waiter(Number(m[1]));
      }
    }
    const nextReply = () => new Promise((res) => waiters.push(res));
    async function expect(codes, code) {
      const got = await nextReply();
      if (!codes.includes(got)) throw smtpError(code);
      return got;
    }
    const write = (line) => socket.write(`${line}\r\n`);

    socket = secure
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    socket.on('data', onData);
    socket.on('error', () => finish(smtpError('smtp_connect_failed')));
    socket.on('close', () => { if (!settled) finish(smtpError('smtp_closed')); });

    (async () => {
      await expect([220], 'smtp_greeting_failed');
      write('EHLO pilnujauto.onrender.com');
      await expect([250], 'smtp_ehlo_failed');
      write('AUTH LOGIN');
      await expect([334], 'smtp_auth_failed');
      write(Buffer.from(user, 'utf8').toString('base64'));
      await expect([334], 'smtp_auth_failed');
      write(Buffer.from(password, 'utf8').toString('base64'));
      await expect([235], 'smtp_auth_failed');
      write(`MAIL FROM:<${from}>`);
      await expect([250], 'smtp_sender_failed');
      write(`RCPT TO:<${to}>`);
      await expect([250, 251], 'smtp_recipient_failed');
      write('DATA');
      await expect([354], 'smtp_data_failed');
      socket.write(`${raw.replace(/\r\n\./g, '\r\n..').replace(/\r?\n/g, '\r\n')}\r\n.\r\n`);
      await expect([250], 'smtp_send_failed');
      write('QUIT');
      finish(null);
    })().catch(finish);
  });
}

const base64Url = (text) => Buffer.from(text, 'utf8').toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Gmail API po HTTPS: refresh token -> access token (cache w RAM)
// -> messages.send. Działa na darmowym Renderze (port 443).
export function createGmailApiSender({
  clientId, clientSecret, refreshToken, fetchImpl = fetch, timeoutMs = 15000,
} = {}) {
  let cachedToken = '';
  let cachedUntil = 0;
  async function accessToken() {
    if (cachedToken && Date.now() < cachedUntil) return cachedToken;
    let res;
    try {
      res = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId, client_secret: clientSecret,
          refresh_token: refreshToken, grant_type: 'refresh_token',
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch { throw smtpError('gmail_token_failed'); }
    if (!res.ok) throw smtpError('gmail_token_failed');
    const json = await res.json().catch(() => ({}));
    if (!json.access_token) throw smtpError('gmail_token_failed');
    cachedToken = json.access_token;
    cachedUntil = Date.now() + Math.max(60, (Number(json.expires_in) || 3600) - 60) * 1000;
    return cachedToken;
  }
  return async function sendViaGmailApi(raw) {
    const token = await accessToken();
    let res;
    try {
      res = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: base64Url(raw) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch { throw smtpError('gmail_send_failed'); }
    if (!res.ok) throw smtpError('gmail_send_failed');
    return { ok: true };
  };
}

// Brevo transactional API po HTTPS: klucz tylko w env Rendera,
// nadawca musi być zweryfikowany w koncie Brevo Michała.
export function createBrevoSender({ apiKey, from, to, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  return async function sendViaBrevo(value) {
    const { subject, body } = contactEmailParts(value);
    let res;
    try {
      res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: 'PilnujAuto — formularz strony', email: from },
          to: [{ email: to, name: 'PilnujAuto' }],
          ...(value.email ? { replyTo: { email: value.email, name: value.name || value.email } } : {}),
          subject, textContent: body,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch { throw smtpError('brevo_send_failed'); }
    if (!res.ok) throw smtpError('brevo_send_failed');
    return { ok: true };
  };
}

// Konfiguracja z env. Kolejność auto: Brevo HTTPS, Gmail API
// HTTPS, potem SMTP z hasłem aplikacji (płatny Render).
// CONTACT_MAIL_TRANSPORT=brevo|gmail-api|smtp wymusza jedną trasę.
export function contactMailConfig(env = process.env) {
  const from = cleanLine(env.CONTACT_FROM || env.CONTACT_SMTP_USER || 'pilnujauto@gmail.com', 254);
  const to = cleanLine(env.CONTACT_TO || 'pilnujauto@gmail.com', 254);
  const gmailApi = {
    clientId: String(env.GMAIL_OAUTH_CLIENT_ID || '').trim(),
    clientSecret: String(env.GMAIL_OAUTH_CLIENT_SECRET || '').trim(),
    refreshToken: String(env.GMAIL_OAUTH_REFRESH_TOKEN || '').trim(),
  };
  const smtp = {
    host: cleanLine(env.CONTACT_SMTP_HOST || 'smtp.gmail.com', 120),
    port: Number(env.CONTACT_SMTP_PORT || 465),
    user: cleanLine(env.CONTACT_SMTP_USER || from, 254),
    password: String(env.GMAIL_APP_PASSWORD || env.CONTACT_SMTP_APP_PASSWORD || '').replace(/\s+/g, ''),
  };
  const brevoApiKey = String(env.BREVO_API_KEY || '').trim();
  const brevoReady = Boolean(brevoApiKey);
  const gmailApiReady = Boolean(gmailApi.clientId && gmailApi.clientSecret && gmailApi.refreshToken);
  const smtpReady = Boolean(smtp.user && smtp.password);
  const forced = String(env.CONTACT_MAIL_TRANSPORT || 'auto').trim().toLowerCase();
  let transport = null;
  if (forced === 'brevo') transport = brevoReady ? 'brevo' : null;
  else if (forced === 'gmail-api') transport = gmailApiReady ? 'gmail-api' : null;
  else if (forced === 'smtp') transport = smtpReady ? 'smtp' : null;
  else transport = brevoReady ? 'brevo' : (gmailApiReady ? 'gmail-api' : (smtpReady ? 'smtp' : null));
  return { from, to, brevoApiKey, gmailApi, smtp, brevoReady, gmailApiReady, smtpReady, transport, configured: Boolean(transport) };
}

export function createContactMailer(env = process.env, deps = {}) {
  const config = contactMailConfig(env);
  const gmailSend = config.gmailApiReady
    ? createGmailApiSender({ ...config.gmailApi, fetchImpl: deps.fetchImpl || fetch })
    : null;
  const brevoSend = config.brevoReady
    ? createBrevoSender({ apiKey: config.brevoApiKey, from: config.from, to: config.to, fetchImpl: deps.fetchImpl || fetch })
    : null;
  return {
    configured: config.configured,
    transport: config.transport,
    async send(value) {
      if (!config.configured) throw smtpError('contact_mail_not_configured');
      if (config.transport === 'brevo') return brevoSend(value);
      const raw = buildContactEmail(value, { from: config.from, to: config.to });
      if (config.transport === 'gmail-api') return gmailSend(raw);
      return (deps.sendSmtpMail || sendSmtpMail)({
        host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
        user: config.smtp.user, password: config.smtp.password,
        from: config.from, to: config.to, raw,
      });
    },
  };
}
