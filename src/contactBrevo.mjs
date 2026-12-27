// Serwerowa wysyłka formularza kontaktowego PilnujAuto przez Brevo.
// Klucz API jest wyłącznie w zmiennej środowiskowej BREVO_API_KEY (Render),
// nigdy w repozytorium ani w kodzie strony.

const MAX_BODY_BYTES = 16 * 1024;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const recentByIp = new Map();

// Rodzaje zgłoszeń zgodne z formularzem na stronie (site/index.html).
const ALLOWED_TYPES = new Set([
  'Kontakt / pytanie',
  'Opinia o aplikacji',
  'Zgłoszenie błędu',
  'Pomysł na funkcję',
  'Testy aplikacji',
]);

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const recent = (recentByIp.get(ip) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    recentByIp.set(ip, recent);
    return true;
  }
  recent.push(now);
  recentByIp.set(ip, recent);
  return false;
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('payload_too_large');
      error.code = 'payload_too_large';
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function clean(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

// Zwraca { status, body } — server.mjs odpowiada przez swoje done(status, body).
// Imię i e-mail są w formularzu opcjonalne, wiadomość jest wymagana.
export async function handleContactForm(req) {
  if (isRateLimited(clientIp(req))) {
    return { status: 429, body: { ok: false, error: 'rate_limited' } };
  }

  let data;
  try {
    data = await readJsonBody(req);
  } catch (error) {
    const status = error?.code === 'payload_too_large' ? 413 : 400;
    return { status, body: { ok: false, error: 'invalid_body' } };
  }

  // Honeypot: pole ukryte dla ludzi; boty, które je wypełnią, dostają pozorny sukces.
  if (clean(data.firma, 100)) {
    return { status: 200, body: { ok: true } };
  }

  const imie = clean(data.imie, 100);
  const email = clean(data.email, 254).toLowerCase();
  const rodzaj = clean(data.rodzaj, 100) || 'Kontakt / pytanie';
  const wiadomosc = clean(data.wiadomosc, 4000);

  if (wiadomosc.length < 5 || !ALLOWED_TYPES.has(rodzaj)) {
    return { status: 400, body: { ok: false, error: 'validation' } };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { status: 400, body: { ok: false, error: 'validation' } };
  }

  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.error('[contact] Brak zmiennej BREVO_API_KEY');
    return { status: 503, body: { ok: false, error: 'not_configured' } };
  }

  const senderEmail = process.env.BREVO_SENDER_EMAIL || 'pilnujauto@gmail.com';
  const senderName = process.env.BREVO_SENDER_NAME || 'PilnujAuto';
  const recipientEmail = process.env.BREVO_CONTACT_TO || 'pilnujauto@gmail.com';

  const textContent = [
    'Nowa wiadomość z formularza kontaktowego PilnujAuto',
    '',
    `Imię / firma: ${imie || 'nie podano'}`,
    `E-mail: ${email || 'nie podano'}`,
    `Rodzaj: ${rodzaj}`,
    '',
    wiadomosc,
  ].join('\n');

  const htmlContent = [
    '<h2>Nowa wiadomość z formularza PilnujAuto</h2>',
    `<p><strong>Imię / firma:</strong> ${escapeHtml(imie || 'nie podano')}<br>`,
    `<strong>E-mail:</strong> ${escapeHtml(email || 'nie podano')}<br>`,
    `<strong>Rodzaj:</strong> ${escapeHtml(rodzaj)}</p>`,
    `<p>${escapeHtml(wiadomosc).replaceAll('\n', '<br>')}</p>`,
  ].join('\n');

  let response;
  try {
    response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: recipientEmail, name: 'PilnujAuto' }],
        ...(email ? { replyTo: { email, name: imie || 'Formularz PilnujAuto' } } : {}),
        subject: `PilnujAuto – formularz: ${rodzaj}`,
        textContent,
        htmlContent,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    console.error('[contact] Błąd połączenia z Brevo:', error?.name || 'fetch_failed');
    return { status: 502, body: { ok: false, error: 'send_failed' } };
  }

  if (!response.ok) {
    // Logujemy tylko status — bez treści zgłoszenia i bez klucza API.
    console.error('[contact] Brevo odrzuciło wysyłkę, status:', response.status);
    return { status: 502, body: { ok: false, error: 'send_failed' } };
  }

  return { status: 200, body: { ok: true } };
}
