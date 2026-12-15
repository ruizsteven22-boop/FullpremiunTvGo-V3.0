const http = require('http');
const https = require('https');
const url = require('url');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const express = require('express');
const rateLimit = require('express-rate-limit');

const SERVER_APP_VERSION = '6.11';

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
} catch (_) {}

let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (_) {}

const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'production';

// Credenciales y secretos exclusivamente desde variables de entorno
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const MP_PUBLIC_KEY = process.env.MP_PUBLIC_KEY || '';
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN || '';
const MP_WEBHOOK_SECRET = process.env.MP_WEBHOOK_SECRET || '';
const EMAIL_PASS = process.env.EMAIL_PASS || '';
const EMAIL_USER = process.env.EMAIL_USER || 'activaciones@app.fullpremiumtvcl.com';

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://app.fullpremiumtvcl.com,http://app.fullpremiumtvcl.com')
  .split(',')
  .map(o => o.trim().toLowerCase())
  .filter(Boolean);

const ALLOWED_HOSTS = ALLOWED_ORIGINS.map((o) => {
  try { return new URL(o).host.toLowerCase(); } catch (_) { return ''; }
}).filter(Boolean);

const ADMIN_COOKIE_NAME = 'tvgo_admin_session';
const ADMIN_SESSION_TTL_SEC = 8 * 60 * 60; // 8 horas

function resolveDataDir() {
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) {
    return path.resolve(process.env.DATA_DIR.trim());
  }
  if (NODE_ENV === 'production') {
    try {
      const persistentDir = path.join(os.homedir(), '.fullpremiumtvgo-data');
      if (!fs.existsSync(persistentDir)) {
        fs.mkdirSync(persistentDir, { recursive: true });
      }
      const legacyDb = path.join(__dirname, 'data', 'db.json');
      const newDb = path.join(persistentDir, 'db.json');
      if (fs.existsSync(legacyDb) && !fs.existsSync(newDb)) {
        fs.copyFileSync(legacyDb, newDb);
      }
      return persistentDir;
    } catch (_) {}
  }
  return path.join(__dirname, 'data');
}

const DATA_DIR = resolveDataDir();
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

let profilesCache = null;

function loadProfiles() {
  if (profilesCache) return profilesCache;
  try {
    if (!fs.existsSync(PROFILES_FILE)) {
      profilesCache = {};
      return profilesCache;
    }
    const raw = fs.readFileSync(PROFILES_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    profilesCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    return profilesCache;
  } catch (_) {
    profilesCache = {};
    return profilesCache;
  }
}

function saveProfiles(map) {
  profilesCache = map;
  try {
    const tmp = `${PROFILES_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2));
    fs.renameSync(tmp, PROFILES_FILE);
  } catch (err) {
    console.error('Error al guardar profiles.json:', err.message);
  }
}

function sanitizeResumeEntry(entry) {
  if (!entry || typeof entry !== 'object' || !entry.id) return null;
  const id = String(entry.id).trim().slice(0, 120);
  if (!id) return null;
  const timeSec = Math.max(0, Math.floor(Number(entry.timeSec) || 0));
  if (timeSec < 10) return null;
  return {
    id,
    type: String(entry.type || '').slice(0, 20),
    streamId: entry.streamId !== undefined && entry.streamId !== null ? entry.streamId : null,
    title: String(entry.title || '').slice(0, 240),
    shortTitle: String(entry.shortTitle || '').slice(0, 240),
    logo: String(entry.logo || '').slice(0, 500),
    categoryId: String(entry.categoryId || '').slice(0, 64),
    categoryName: String(entry.categoryName || '').slice(0, 120),
    ext: String(entry.ext || '').slice(0, 16),
    streamUrl: String(entry.streamUrl || '').slice(0, 600),
    fhdStreamUrl: entry.fhdStreamUrl ? String(entry.fhdStreamUrl).slice(0, 600) : null,
    seriesId: entry.seriesId !== undefined && entry.seriesId !== null ? entry.seriesId : null,
    seriesItemId: entry.seriesItemId ? String(entry.seriesItemId).slice(0, 120) : null,
    seriesTitle: String(entry.seriesTitle || '').slice(0, 240),
    seasonNum: String(entry.seasonNum || '').slice(0, 20),
    episodeNum: entry.episodeNum !== undefined && entry.episodeNum !== null ? entry.episodeNum : '',
    timeSec,
    durationSec: Math.max(0, Math.floor(Number(entry.durationSec) || 0)),
    updatedAt: Number(entry.updatedAt) || Date.now(),
    ...(entry.episodeId ? { episodeId: String(entry.episodeId).slice(0, 120) } : {}),
    ...(entry.isSeriesPointer ? { isSeriesPointer: true } : {})
  };
}

function sanitizeProfilePatch(raw, existing = null) {
  const cur = existing && typeof existing === 'object' ? existing : {};
  let favorites = Array.isArray(cur.favorites) ? cur.favorites : [];
  if (Array.isArray(raw.favorites)) {
    const seen = new Set();
    const cleaned = [];
    for (const item of raw.favorites) {
      const s = String(item || '').trim().slice(0, 120);
      if (s && !seen.has(s)) {
        seen.add(s);
        cleaned.push(s);
        if (cleaned.length >= 200) break;
      }
    }
    favorites = cleaned;
  }

  const nextResume = raw.replaceResumeMap ? {} : { ...(cur.resumeMap || {}) };
  if (Array.isArray(raw.clearResumeIds)) {
    for (const cid of raw.clearResumeIds) {
      const key = String(cid || '').trim().slice(0, 120);
      if (key) delete nextResume[key];
    }
  }
  if (raw.resumeMap && typeof raw.resumeMap === 'object' && !Array.isArray(raw.resumeMap)) {
    for (const [k, v] of Object.entries(raw.resumeMap)) {
      const clean = sanitizeResumeEntry(v);
      const key = String(k || '').trim().slice(0, 120);
      if (!clean || !key) continue;
      const prevRec = nextResume[key];
      if (!prevRec || (clean.updatedAt || 0) >= (prevRec.updatedAt || 0)) {
        nextResume[key] = clean;
      }
    }
  }
  const resumeKeys = Object.keys(nextResume);
  if (resumeKeys.length > 60) {
    resumeKeys
      .sort((a, b) => (nextResume[b]?.updatedAt || 0) - (nextResume[a]?.updatedAt || 0))
      .slice(60)
      .forEach((dropK) => delete nextResume[dropK]);
  }

  let parentalEnabled = typeof cur.parentalEnabled === 'boolean' ? cur.parentalEnabled : true;
  if (typeof raw.parentalEnabled === 'boolean') parentalEnabled = raw.parentalEnabled;

  let parentalPin = typeof cur.parentalPin === 'string' && /^\d{4}$/.test(cur.parentalPin) ? cur.parentalPin : '0000';
  if (typeof raw.parentalPin === 'string' && /^\d{4}$/.test(raw.parentalPin.trim())) {
    parentalPin = raw.parentalPin.trim();
  }

  let preferredAudio = typeof cur.preferredAudio === 'string' ? cur.preferredAudio : 'auto';
  if (typeof raw.preferredAudio === 'string') {
    const p = raw.preferredAudio.trim();
    if (p === 'auto' || p === 'es' || p === 'en' || /^track:\d{1,2}$/.test(p)) {
      preferredAudio = p;
    }
  }

  let autoNextEpisode = typeof cur.autoNextEpisode === 'boolean' ? cur.autoNextEpisode : true;
  if (typeof raw.autoNextEpisode === 'boolean') autoNextEpisode = raw.autoNextEpisode;

  return {
    favorites,
    resumeMap: nextResume,
    parentalEnabled,
    parentalPin,
    preferredAudio,
    autoNextEpisode,
    updatedAt: Date.now()
  };
}

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!ADMIN_PASSWORD) {
  console.warn('[SECURITY WARNING] ADMIN_PASSWORD no está configurada en process.env. El login de administrador permanecerá deshabilitado.');
}

const mailTransporter = (nodemailer && EMAIL_PASS) ? nodemailer.createTransport({
  host: 'smtp.hostinger.com',
  port: 465,
  secure: true,
  auth: {
    user: EMAIL_USER,
    pass: EMAIL_PASS
  }
}) : null;

async function sendActivationEmail(toEmail, deviceId, paymentId, tier) {
  if (!mailTransporter || !toEmail) return;
  const price = tier === 'OFFICIAL' ? '$4.000 CLP' : '$6.000 CLP';
  const mailOptions = {
    from: `"Full Premium TvGo" <${EMAIL_USER}>`,
    to: toEmail,
    subject: `Confirmación de Activación — Full Premium TvGo (${deviceId})`,
    html: `
      <div style="font-family: Arial, sans-serif; background-color: #0B0F19; color: #ffffff; padding: 25px; border-radius: 12px; max-width: 550px; margin: auto;">
        <h2 style="color: #8b5cf6; margin-top: 0;">¡Tu Suscripción Anual está Activa! 🎉</h2>
        <p style="font-size: 14px; color: #cbd5e1;">Tu pago ha sido procesado con éxito vía Mercado Pago Chile.</p>
        <div style="background-color: #1e293b; padding: 15px; border-radius: 8px; margin: 20px 0;">
          <p style="margin: 5px 0; font-size: 13px;"><strong>ID de Dispositivo:</strong> <code style="color: #a78bfa;">${deviceId}</code></p>
          <p style="margin: 5px 0; font-size: 13px;"><strong>Vigencia:</strong> 365 Días (1 Año Completo)</p>
          <p style="margin: 5px 0; font-size: 13px;"><strong>Plan:</strong> ${tier === 'OFFICIAL' ? 'Cliente Oficial' : 'Lista Propia'} (${price})</p>
          <p style="margin: 5px 0; font-size: 13px;"><strong>ID Pago:</strong> <code style="color: #94a3b8;">${paymentId}</code></p>
        </div>
        <p style="font-size: 11px; color: #64748b; text-align: center;">
          Soporte: +56979429123 | activations@app.fullpremiumtvcl.com
        </p>
      </div>
    `
  };

  try {
    await mailTransporter.sendMail(mailOptions);
  } catch (err) {
    console.error('Error enviando email:', err.message);
  }
}

const defaultDb = {
  settings: {
    priceOfficialCLP: 4000,
    priceExternalCLP: 6000,
    trialDays: 12,
    whatsappNumber: '+56979429123',
    officialEmail: 'activaciones@app.fullpremiumtvcl.com'
  },
  broadcastMessage: {
    text: '',
    active: false,
    audience: 'ALL', // 'ALL' | 'NO_PLAYLIST' | 'TRIAL'
    style: 'BANNER', // 'BANNER' | 'MODAL'
    showWhatsApp: true,
    updatedAt: Date.now()
  },
  devices: {},
  licenses: {}
};

function loadDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(defaultDb, null, 2));
      return JSON.parse(JSON.stringify(defaultDb));
    }
    const content = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(content);
    return {
      settings: { ...defaultDb.settings, ...(parsed.settings || {}) },
      broadcastMessage: { ...defaultDb.broadcastMessage, ...(parsed.broadcastMessage || {}) },
      devices: parsed.devices || {},
      licenses: parsed.licenses || {}
    };
  } catch (err) {
    return JSON.parse(JSON.stringify(defaultDb));
  }
}

function saveDb(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('Error al guardar db.json:', err);
  }
}

function computeAccess(device, settings) {
  const now = Date.now();
  const trialDurationMs = (settings.trialDays || 12) * 24 * 60 * 60 * 1000;

  if (device.blockedManually) {
    return { allowed: false, status: 'BLOCKED_ADMIN', daysLeft: 0, expiresAt: null, reason: 'Dispositivo bloqueado.' };
  }

  if (device.licenseEndsAt && device.licenseEndsAt > now) {
    const msLeft = device.licenseEndsAt - now;
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    return { allowed: true, status: 'LICENSED', daysLeft, expiresAt: device.licenseEndsAt };
  }

  const trialEndsAt = device.firstSeenAt + trialDurationMs;
  if (now < trialEndsAt) {
    const msLeft = trialEndsAt - now;
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    return { allowed: true, status: 'TRIAL', daysLeft, expiresAt: trialEndsAt };
  }

  return { allowed: false, status: 'EXPIRED_TRIAL', daysLeft: 0, expiresAt: trialEndsAt, reason: 'Periodo de prueba finalizado.' };
}

function safeCompareStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function signAdminJwt() {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(JSON.stringify({
    role: 'ADMIN',
    iat: nowSec,
    exp: nowSec + ADMIN_SESSION_TTL_SEC
  }));
  const signature = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

function verifyAdminJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  if (!safeCompareStrings(signature, expectedSig)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (decoded.role !== 'ADMIN') return null;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch (_) {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const cookies = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      cookies[k] = decodeURIComponent(v);
    }
  });
  return cookies;
}

function isAdminRequest(req) {
  const cookies = parseCookies(req);
  if (cookies[ADMIN_COOKIE_NAME] && verifyAdminJwt(cookies[ADMIN_COOKIE_NAME])) {
    return true;
  }
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return Boolean(verifyAdminJwt(authHeader.slice(7).trim()));
  }
  return false;
}

function setAdminCookie(req, res, token) {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https' || NODE_ENV === 'production';
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${ADMIN_SESSION_TTL_SEC}`
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAdminCookie(req, res) {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https' || NODE_ENV === 'production';
  const parts = [
    `${ADMIN_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function isOriginAllowed(originOrReferer) {
  if (!originOrReferer) return false;
  try {
    const parsed = new URL(originOrReferer);
    const origin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
    if (ALLOWED_ORIGINS.includes(origin)) return true;
    if (NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function isProxyRequestAllowed(req) {
  const secFetchSite = (req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    return isOriginAllowed(origin);
  }

  const referer = req.headers.referer;
  if (referer) {
    return isOriginAllowed(referer);
  }

  // Web Workers (mpegts.js / hls.js en blob:) y <video> en Smart TVs omiten Origin/Referer en peticiones same-origin
  if (secFetchSite === 'same-origin') return true;

  const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (reqHost && ALLOWED_HOSTS.includes(reqHost)) return true;
  if (NODE_ENV !== 'production' && (reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1'))) return true;

  return false;
}

function isPrivateOrBlockedHost(hostname) {
  if (!hostname) return true;
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower.endsWith('.local')) return true;
  if (net.isIPv4(lower)) {
    const octets = lower.split('.').map(Number);
    if (octets[0] === 10) return true;
    if (octets[0] === 127) return true;
    if (octets[0] === 0) return true;
    if (octets[0] === 169 && octets[1] === 254) return true;
    if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
    if (octets[0] === 192 && octets[1] === 168) return true;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function verifyMercadoPagoSignature(req, dataId) {
  if (!MP_WEBHOOK_SECRET) return true;
  const xSignature = req.headers['x-signature'];
  const xRequestId = req.headers['x-request-id'];
  if (!xSignature || !xRequestId || !dataId) return false;

  let ts = '';
  let v1 = '';
  xSignature.split(',').forEach((part) => {
    const [k, v] = part.split('=').map(s => s.trim());
    if (k === 'ts') ts = v;
    if (k === 'v1') v1 = v;
  });

  if (!ts || !v1) return false;
  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const expected = crypto.createHmac('sha256', MP_WEBHOOK_SECRET).update(manifest).digest('hex');
  return safeCompareStrings(v1, expected);
}

function callMercadoPago(apiPath, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    if (!MP_ACCESS_TOKEN) {
      return reject(new Error('MP_ACCESS_TOKEN no configurado en process.env'));
    }
    const bodyStr = data ? JSON.stringify(data) : '';
    const options = {
      hostname: 'api.mercadopago.com',
      port: 443,
      path: apiPath,
      method,
      headers: {
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': 'FullPremiumTvGo/6.0'
      }
    };
    if (data) {
      options.headers['Content-Length'] = Buffer.byteLength(bodyStr);
    }

    const mpReq = https.request(options, (mpRes) => {
      let resBody = '';
      mpRes.on('data', chunk => { resBody += chunk; });
      mpRes.on('end', () => {
        try {
          resolve({ status: mpRes.statusCode, body: JSON.parse(resBody) });
        } catch (_) {
          resolve({ status: mpRes.statusCode, body: resBody });
        }
      });
    });

    mpReq.on('error', reject);
    if (data) mpReq.write(bodyStr);
    mpReq.end();
  });
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// CORS estricto para orígenes permitidos
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Authorization');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Rate limiters anti-fuerza bruta
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentar.' }
});

const deviceSyncLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones de sincronización.' }
});

function isValidPlaylistObject(pl) {
  if (!pl || typeof pl !== 'object') return false;
  if (pl.type === 'M3U' && typeof pl.m3uUrl === 'string' && pl.m3uUrl.trim().length > 5) return true;
  if (pl.type === 'XTREAM' && typeof pl.host === 'string' && pl.host.trim().length > 5 && typeof pl.username === 'string' && pl.username.trim().length > 0 && typeof pl.password === 'string' && pl.password.trim().length > 0) return true;
  return false;
}

const IP_GEO_TTL_MS = 24 * 60 * 60 * 1000;
const ipGeoCache = new Map();
const ipGeoInFlight = new Set();

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  // Remover puerto si viene en IPv4:port
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip;
}

function extractClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (cfIp) return normalizeIp(String(cfIp).split(',')[0]);
  const xff = req.headers['x-forwarded-for'];
  if (xff) return normalizeIp(String(xff).split(',')[0]);
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
}

function detectPlatform(ua, hints) {
  const safeUa = String(ua || '');
  const h = (hints && typeof hints === 'object') ? hints : {};

  if (h.isAutomated || /HeadlessChrome|Playwright|Puppeteer|bot|crawler|spider|curl|wget|Lighthouse|Pingdom|UptimeRobot/i.test(safeUa)) {
    return { label: 'Bot / Prueba', isLikelyBot: true };
  }
  if (h.hasTizen || /Tizen|SMART-TV|SamsungBrowser.*TV/i.test(safeUa)) {
    return { label: 'Samsung Smart TV', isLikelyBot: false };
  }
  if (h.hasWebOS || /Web0S|webOS|NetCast/i.test(safeUa)) {
    return { label: 'LG Smart TV', isLikelyBot: false };
  }
  if (/Android TV|AFT|BRAVIA|MIBOX|Chromecast|SHIELD|TvGoAndroidTV/i.test(safeUa) || (/Android/i.test(safeUa) && !/Mobile/i.test(safeUa) && /TV|wv/i.test(safeUa))) {
    return { label: 'Google TV / Android TV', isLikelyBot: false };
  }
  if (/Android/i.test(safeUa)) {
    return { label: 'Android Móvil', isLikelyBot: false };
  }
  if (/iPhone|iPad|iPod/i.test(safeUa)) {
    return { label: 'iPhone / iPad', isLikelyBot: false };
  }
  if (/Windows/i.test(safeUa)) {
    return { label: 'PC Windows', isLikelyBot: false };
  }
  if (/Macintosh|Mac OS X/i.test(safeUa)) {
    return { label: 'Mac', isLikelyBot: false };
  }
  if (/Linux/i.test(safeUa)) {
    return { label: 'Linux / Smart Box', isLikelyBot: false };
  }
  return { label: 'Navegador Web', isLikelyBot: false };
}

function fetchJsonWithTimeout(targetUrl, timeoutMs = 3000) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'https:' ? https : http;
      const reqObj = client.get(targetUrl, { timeout: timeoutMs }, (resp) => {
        if (resp.statusCode < 200 || resp.statusCode >= 300) {
          resp.resume();
          return resolve(null);
        }
        let body = '';
        resp.on('data', (chunk) => {
          if (body.length < 32768) body += chunk;
        });
        resp.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (_) {
            resolve(null);
          }
        });
      });
      reqObj.on('timeout', () => {
        reqObj.destroy();
        resolve(null);
      });
      reqObj.on('error', () => resolve(null));
    } catch (_) {
      resolve(null);
    }
  });
}

async function lookupIpGeo(ip, reqHeaders) {
  if (!ip || isPrivateOrBlockedHost(ip)) return null;

  const cached = ipGeoCache.get(ip);
  if (cached && (Date.now() - cached.updatedAt) < IP_GEO_TTL_MS) {
    return cached;
  }

  let geo = null;
  const primary = await fetchJsonWithTimeout(`https://ipwho.is/${encodeURIComponent(ip)}`, 3000);
  if (primary && primary.success === true && primary.country) {
    geo = {
      ip,
      country: String(primary.country || ''),
      countryCode: String(primary.country_code || ''),
      region: String(primary.region || ''),
      city: String(primary.city || ''),
      isp: String(primary.connection?.isp || ''),
      updatedAt: Date.now()
    };
  } else {
    const fallback = await fetchJsonWithTimeout(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,isp`, 3000);
    if (fallback && fallback.status === 'success' && fallback.country) {
      geo = {
        ip,
        country: String(fallback.country || ''),
        countryCode: String(fallback.countryCode || ''),
        region: String(fallback.regionName || ''),
        city: String(fallback.city || ''),
        isp: String(fallback.isp || ''),
        updatedAt: Date.now()
      };
    } else if (reqHeaders && reqHeaders['cf-ipcountry']) {
      const cfCountry = String(reqHeaders['cf-ipcountry']).trim().toUpperCase();
      if (cfCountry && cfCountry !== 'XX' && cfCountry !== 'T1') {
        geo = {
          ip,
          country: cfCountry,
          countryCode: cfCountry,
          region: '',
          city: '',
          isp: '',
          updatedAt: Date.now()
        };
      }
    }
  }

  if (geo) {
    if (ipGeoCache.size >= 500) {
      const firstKey = ipGeoCache.keys().next().value;
      if (firstKey) ipGeoCache.delete(firstKey);
    }
    ipGeoCache.set(ip, geo);
  }
  return geo;
}

function enrichDeviceGeoAsync(deviceId, ip, reqHeaders) {
  if (!deviceId || !ip || isPrivateOrBlockedHost(ip)) return;
  const inflightKey = `${deviceId}|${ip}`;
  if (ipGeoInFlight.has(inflightKey)) return;
  ipGeoInFlight.add(inflightKey);

  lookupIpGeo(ip, reqHeaders)
    .then((geo) => {
      if (!geo) return;
      const freshDb = loadDb();
      const target = freshDb.devices[deviceId];
      if (!target) return;
      target.geo = geo;
      saveDb(freshDb);
    })
    .catch(() => {})
    .finally(() => {
      ipGeoInFlight.delete(inflightKey);
    });
}

function resolveAdminNoticeForDevice(device, db) {
  if (device && device.customMessage && String(device.customMessage).trim()) {
    return {
      text: String(device.customMessage).trim(),
      active: true,
      target: 'PRIVATE',
      style: device.customMessageStyle === 'BANNER' ? 'BANNER' : 'MODAL',
      showWhatsApp: device.customMessageShowWhatsApp !== false,
      updatedAt: device.customMessageUpdatedAt || device.lastSeenAt || 0
    };
  }

  const bm = db && db.broadcastMessage;
  if (bm && bm.active && bm.text && String(bm.text).trim()) {
    const audience = bm.audience || 'ALL';
    let applies = true;
    if (audience === 'NO_PLAYLIST') {
      applies = !(device && device.playlist);
    } else if (audience === 'TRIAL') {
      applies = computeAccess(device, db.settings).status === 'TRIAL';
    }
    if (applies) {
      return {
        text: String(bm.text).trim(),
        active: true,
        target: 'BROADCAST',
        audience,
        style: bm.style === 'MODAL' ? 'MODAL' : 'BANNER',
        showWhatsApp: Boolean(bm.showWhatsApp),
        updatedAt: bm.updatedAt || 0
      };
    }
  }

  return { text: '', active: false };
}

// 1. INICIALIZACIÓN DE LA PANTALLA
app.post('/api/device/init', deviceSyncLimiter, (req, res) => {
  try {
    const payload = req.body || {};
    const deviceId = (payload.deviceId || '').trim();
    if (!deviceId) return res.status(400).json({ error: 'deviceId es requerido' });

    const savedPin = typeof payload.savedPin === 'string' && /^\d{4}$/.test(payload.savedPin.trim())
      ? payload.savedPin.trim()
      : null;
    const savedPlaylist = isValidPlaylistObject(payload.savedPlaylist) ? payload.savedPlaylist : null;

    const ip = extractClientIp(req);
    const ua = String(req.headers['user-agent'] || '').slice(0, 240);
    const hints = (payload.clientHints && typeof payload.clientHints === 'object') ? payload.clientHints : {};
    const platform = detectPlatform(ua, hints);
    const screenSize = String(hints.screenSize || '').slice(0, 30);

    const db = loadDb();
    let device = db.devices[deviceId];
    const now = Date.now();

    if (!device) {
      const permanentPin = savedPin || Math.floor(1000 + Math.random() * 9000).toString();
      device = {
        deviceId,
        devicePin: permanentPin,
        firstSeenAt: now,
        lastSeenAt: now,
        clientType: payload.clientType === 'EXTERNAL' ? 'EXTERNAL' : 'OFFICIAL',
        providerLabel: payload.providerLabel || 'Full Premium TvGo',
        username: savedPlaylist?.username || payload.username || null,
        deviceModel: payload.deviceModel || platform.label,
        clientNote: payload.clientNote || '',
        playlist: savedPlaylist,
        playlistClearedAt: null,
        licenseCode: null,
        licenseEndsAt: null,
        customMessage: null,
        blockedManually: false,
        lastIp: ip,
        userAgent: ua,
        detectedPlatform: platform.label,
        isLikelyBot: platform.isLikelyBot,
        screenSize,
        visitsCount: 1,
        lastSessionStartAt: now,
        geo: null
      };
      db.devices[deviceId] = device;
    } else {
      const prevLastSeen = device.lastSeenAt || 0;
      device.lastSeenAt = now;
      const isNewVisit = (payload.isSessionStart === true && (now - (device.lastSessionStartAt || 0)) > 15000)
        || (now - prevLastSeen > 5 * 60 * 1000);
      if (isNewVisit) {
        device.visitsCount = (device.visitsCount || 1) + 1;
        device.lastSessionStartAt = now;
      } else if (!device.visitsCount) {
        device.visitsCount = 1;
      }

      device.lastIp = ip;
      device.userAgent = ua;
      device.detectedPlatform = platform.label;
      device.isLikelyBot = platform.isLikelyBot;
      if (screenSize) device.screenSize = screenSize;
      if (!device.deviceModel || device.deviceModel === 'Smart TV / PC') {
        device.deviceModel = platform.label;
      }

      if (!device.devicePin) {
        device.devicePin = savedPin || Math.floor(1000 + Math.random() * 9000).toString();
      }
      // Preservar lista cargada en la app si el servidor perdió el registro tras una actualización (y no fue borrada manualmente)
      if (!device.playlist && !device.playlistClearedAt && savedPlaylist) {
        device.playlist = savedPlaylist;
        if (savedPlaylist.username && !device.username) {
          device.username = savedPlaylist.username;
        }
      }
    }

    saveDb(db);
    if (ip && !isPrivateOrBlockedHost(ip) && (!device.geo || !device.geo.country || device.geo.ip !== ip)) {
      enrichDeviceGeoAsync(deviceId, ip, req.headers);
    }

    const access = computeAccess(device, db.settings);

    return res.status(200).json({
      serverVersion: SERVER_APP_VERSION,
      deviceId: device.deviceId,
      devicePin: device.devicePin,
      deviceModel: device.deviceModel,
      clientNote: device.clientNote,
      playlist: device.playlist || null,
      playlistCleared: Boolean(device.playlistClearedAt && !device.playlist),
      access,
      pricing: db.settings,
      adminNotice: resolveAdminNoticeForDevice(device, db),
      exchange: {
        base: 'CLP',
        rates: { CLP: 1, PEN: 0.00395, USD: 0.00105, EUR: 0.00097, ARS: 1.05, MXN: 0.021, COP: 4.45, BRL: 0.0059 }
      }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 2. CONSULTAR CONFIGURACIÓN REMOTA (POLLING DESDE LA TV)
app.get('/api/device/config', deviceSyncLimiter, (req, res) => {
  const deviceId = (req.query.deviceId || '').toString().trim();
  if (!deviceId) return res.status(400).json({ error: 'deviceId es requerido' });

  const db = loadDb();
  const device = db.devices[deviceId];
  if (!device) return res.status(404).json({ error: 'Dispositivo no encontrado' });

  return res.status(200).json({
    serverVersion: SERVER_APP_VERSION,
    deviceId: device.deviceId,
    devicePin: device.devicePin,
    deviceModel: device.deviceModel,
    clientNote: device.clientNote,
    playlist: device.playlist || null,
    adminNotice: resolveAdminNoticeForDevice(device, db),
    access: computeAccess(device, db.settings)
  });
});

// 2B. SINCRONIZACIÓN DE PERFIL POR DISPOSITIVO (FAVORITOS, PROGRESO, AUDIO Y CONTROL PARENTAL)
app.get('/api/device/profile', deviceSyncLimiter, (req, res) => {
  const deviceId = (req.query.deviceId || '').toString().trim();
  if (!deviceId || deviceId.length < 4 || deviceId.length > 64) {
    return res.status(400).json({ ok: false, error: 'deviceId inválido' });
  }
  const profiles = loadProfiles();
  return res.status(200).json({
    ok: true,
    deviceId,
    profile: profiles[deviceId] || null
  });
});

app.post('/api/device/profile', deviceSyncLimiter, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const deviceId = (body.deviceId || '').toString().trim();
  if (!deviceId || deviceId.length < 4 || deviceId.length > 64) {
    return res.status(400).json({ ok: false, error: 'deviceId inválido' });
  }
  const profiles = loadProfiles();
  const updated = sanitizeProfilePatch(body, profiles[deviceId]);
  profiles[deviceId] = updated;
  saveProfiles(profiles);
  return res.status(200).json({
    ok: true,
    deviceId,
    profile: updated
  });
});

// 3A. LOGIN DE ADMINISTRADOR (VALIDACIÓN BACKEND + COOKIE HTTPONLY)
app.post('/api/admin/login', authLimiter, (req, res) => {
  if (!ADMIN_PASSWORD) {
    return res.status(503).json({ error: 'Autenticación de administrador no configurada en el servidor.' });
  }
  const password = ((req.body && req.body.password) || '').toString().trim();
  if (!safeCompareStrings(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Contraseña de administrador incorrecta.' });
  }

  const token = signAdminJwt();
  setAdminCookie(req, res, token);

  const db = loadDb();
  const deviceList = Object.values(db.devices)
    .map(dev => ({
      ...dev,
      computed: computeAccess(dev, db.settings)
    }))
    .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));

  return res.status(200).json({
    ok: true,
    role: 'ADMIN',
    devices: deviceList,
    settings: db.settings,
    broadcastMessage: db.broadcastMessage,
    licenses: Object.values(db.licenses)
  });
});

app.get('/api/admin/session', (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(401).json({ ok: false, error: 'Sesión no válida' });
  }
  const db = loadDb();
  const deviceList = Object.values(db.devices)
    .map(dev => ({
      ...dev,
      computed: computeAccess(dev, db.settings)
    }))
    .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));

  return res.status(200).json({
    ok: true,
    role: 'ADMIN',
    devices: deviceList,
    settings: db.settings,
    broadcastMessage: db.broadcastMessage,
    licenses: Object.values(db.licenses)
  });
});

app.post('/api/admin/logout', (req, res) => {
  clearAdminCookie(req, res);
  return res.status(200).json({ ok: true });
});

// 3B. LOGIN DE CLIENTE (SOLO ID DE PANTALLA + PIN DE 4 DÍGITOS)
app.post('/api/client/login', authLimiter, (req, res) => {
  try {
    const payload = req.body || {};
    const inputId = (payload.deviceId || '').toString().trim();
    const inputPass = (payload.devicePin || '').toString().trim();

    if (!inputId || inputId.toUpperCase() === 'ADMIN') {
      return res.status(400).json({ error: 'Usa el acceso de administrador para ADMIN.' });
    }

    const db = loadDb();
    const device = db.devices[inputId];

    if (!device) {
      return res.status(404).json({ error: 'El ID de dispositivo no existe. Inicia la app en tu TV primero.' });
    }

    if (!safeCompareStrings(device.devicePin || '', inputPass)) {
      return res.status(401).json({ error: 'Clave PIN incorrecta. Revisa el código fijo en tu pantalla.' });
    }

    return res.status(200).json({
      ok: true,
      role: 'CLIENT',
      device: {
        deviceId: device.deviceId,
        devicePin: device.devicePin,
        deviceModel: device.deviceModel,
        clientNote: device.clientNote,
        playlist: device.playlist || null,
        access: computeAccess(device, db.settings)
      },
      pricing: db.settings
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 4. GUARDAR / EDITAR LISTA REMOTAMENTE
app.post('/api/client/save-playlist', (req, res) => {
  try {
    const payload = req.body || {};
    const targetId = (payload.deviceId || '').toString().trim();
    const pin = (payload.devicePin || '').toString().trim();
    const playlist = payload.playlist;
    const clientNote = (payload.clientNote || '').toString().trim();
    const deviceModel = (payload.deviceModel || '').toString().trim();

    const db = loadDb();
    const device = db.devices[targetId];
    if (!device) return res.status(404).json({ error: 'Dispositivo no encontrado' });

    const adminAuthorized = isAdminRequest(req);
    if (!adminAuthorized && !safeCompareStrings(device.devicePin || '', pin)) {
      return res.status(401).json({ error: 'No autorizado' });
    }

    device.playlist = playlist;
    device.playlistClearedAt = null;
    if (clientNote) device.clientNote = clientNote;
    if (deviceModel) device.deviceModel = deviceModel;
    if (playlist?.username) device.username = playlist.username;

    if (playlist?.type === 'XTREAM' && playlist.host && !playlist.host.includes('aejo-gqa.de')) {
      device.clientType = 'EXTERNAL';
    }

    saveDb(db);
    return res.status(200).json({
      ok: true,
      message: '¡Lista guardada con éxito! Tu pantalla se sincronizará automáticamente.',
      playlist: device.playlist
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 5. ELIMINAR LISTA DE UN DISPOSITIVO (POR CLIENTE O ADMIN)
app.post('/api/client/delete-playlist', (req, res) => {
  try {
    const payload = req.body || {};
    const targetId = (payload.deviceId || '').toString().trim();
    const pin = (payload.devicePin || '').toString().trim();

    const db = loadDb();
    const device = db.devices[targetId];
    if (!device) return res.status(404).json({ error: 'Dispositivo no encontrado' });

    const adminAuthorized = isAdminRequest(req);
    if (!adminAuthorized && !safeCompareStrings(device.devicePin || '', pin)) {
      return res.status(401).json({ error: 'No autorizado' });
    }

    device.playlist = null;
    device.playlistClearedAt = Date.now();
    saveDb(db);

    return res.status(200).json({ ok: true, message: 'Lista eliminada del dispositivo.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 6. ACCIONES ADMIN (PROTEGIDAS POR SESIÓN ADMIN)
app.post('/api/admin/device-action', (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(401).json({ error: 'Acceso no autorizado' });
  }

  try {
    const payload = req.body || {};
    const { deviceId, action } = payload;
    const db = loadDb();
    const device = db.devices[deviceId];

    if (!device && action !== 'DELETE') {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }

    const now = Date.now();
    if (action === 'DELETE') {
      delete db.devices[deviceId];
      saveDb(db);
      return res.status(200).json({ ok: true, message: 'Dispositivo eliminado permanentemente.' });
    } else if (action === 'EDIT_DETAILS') {
      if (payload.clientNote !== undefined) device.clientNote = String(payload.clientNote).trim();
      if (payload.deviceModel !== undefined) device.deviceModel = String(payload.deviceModel).trim();
      if (payload.devicePin !== undefined && String(payload.devicePin).trim()) {
        device.devicePin = String(payload.devicePin).trim();
      }
    } else if (action === 'SEND_MESSAGE') {
      device.customMessage = payload.text ? String(payload.text).trim().slice(0, 600) : null;
      device.customMessageStyle = payload.style === 'BANNER' ? 'BANNER' : 'MODAL';
      device.customMessageShowWhatsApp = payload.showWhatsApp !== false;
      device.customMessageUpdatedAt = now;
    } else if (action === 'RESET_TRIAL') {
      device.firstSeenAt = now;
      device.licenseEndsAt = null;
      device.blockedManually = false;
    } else if (action === 'ACTIVATE_1Y') {
      const oneYearMs = 365 * 24 * 60 * 60 * 1000;
      const currentEnd = (device.licenseEndsAt && device.licenseEndsAt > now) ? device.licenseEndsAt : now;
      device.licenseEndsAt = currentEnd + oneYearMs;
      device.blockedManually = false;
    }

    saveDb(db);
    return res.status(200).json({ ok: true, device, access: computeAccess(device, db.settings) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 6B. COMUNICADO GLOBAL / MASIVO A PANTALLAS
app.post('/api/admin/broadcast', (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(401).json({ error: 'Acceso no autorizado' });
  }
  try {
    const payload = req.body || {};
    const text = String(payload.text || '').trim().slice(0, 600);
    const audience = ['ALL', 'NO_PLAYLIST', 'TRIAL'].includes(payload.audience) ? payload.audience : 'ALL';
    const style = payload.style === 'MODAL' ? 'MODAL' : 'BANNER';
    const showWhatsApp = Boolean(payload.showWhatsApp);
    const active = Boolean(payload.active && text);

    const db = loadDb();
    db.broadcastMessage = {
      text,
      active,
      audience,
      style,
      showWhatsApp,
      updatedAt: Date.now()
    };
    saveDb(db);

    return res.status(200).json({ ok: true, broadcastMessage: db.broadcastMessage });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 6C. LIMPIAR PANTALLAS FANTASMA / PRUEBAS SIN LISTA
app.post('/api/admin/cleanup-ghosts', (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(401).json({ error: 'Acceso no autorizado' });
  }
  try {
    const payload = req.body || {};
    const mode = payload.mode === 'ALL_NO_PLAYLIST' ? 'ALL_NO_PLAYLIST' : 'GHOSTS_ONLY';
    const db = loadDb();
    const now = Date.now();
    const deletedIds = [];

    Object.values(db.devices).forEach((dev) => {
      if (!dev || !dev.deviceId) return;
      if (dev.playlist) return;
      if (dev.clientNote && String(dev.clientNote).trim()) return;
      if (computeAccess(dev, db.settings).status === 'LICENSED') return;

      const isGhost = dev.isLikelyBot === true || (
        (dev.visitsCount || 1) <= 1 &&
        ((dev.lastSeenAt || 0) - (dev.firstSeenAt || 0)) < 120000 &&
        (now - (dev.lastSeenAt || 0)) > 10 * 60 * 1000
      );

      if (mode === 'ALL_NO_PLAYLIST' || isGhost) {
        delete db.devices[dev.deviceId];
        deletedIds.push(dev.deviceId);
      }
    });

    if (deletedIds.length > 0) {
      saveDb(db);
    }
    return res.status(200).json({ ok: true, deletedCount: deletedIds.length, deletedIds });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 7. MERCADO PAGO: PREFERENCIA
app.post('/api/payment/create-preference', async (req, res) => {
  try {
    const payload = req.body || {};
    const deviceId = (payload.deviceId || '').toString().trim();
    const tier = payload.tier === 'EXTERNAL' ? 'EXTERNAL' : 'OFFICIAL';

    if (!deviceId) return res.status(400).json({ error: 'deviceId es requerido' });

    const db = loadDb();
    const unitPrice = tier === 'OFFICIAL' ? db.settings.priceOfficialCLP : db.settings.priceExternalCLP;
    const title = tier === 'OFFICIAL'
      ? 'Licencia Anual (365 Días) — Full Premium TvGo Oficial'
      : 'Licencia Anual (365 Días) — Full Premium TvGo (Lista Propia)';

    const host = req.headers.host || 'app.fullpremiumtvcl.com';
    const baseUrl = `https://${host}`;

    const preferenceData = {
      items: [{
        id: `LIC-365-${tier}`,
        title: `${title} [ID: ${deviceId}]`,
        description: `Activación anual para ${deviceId}`,
        quantity: 1,
        currency_id: 'CLP',
        unit_price: Number(unitPrice)
      }],
      payer: { email: payload.email || 'cliente@app.fullpremiumtvcl.com' },
      metadata: { device_id: deviceId, tier },
      back_urls: {
        success: `${baseUrl}/client.html?status=success&device=${encodeURIComponent(deviceId)}`,
        failure: `${baseUrl}/client.html?status=failure&device=${encodeURIComponent(deviceId)}`,
        pending: `${baseUrl}/client.html?status=pending&device=${encodeURIComponent(deviceId)}`
      },
      auto_return: 'approved',
      notification_url: `${baseUrl}/api/webhooks/mercadopago`
    };

    const mpResponse = await callMercadoPago('/checkout/preferences', 'POST', preferenceData);

    if (mpResponse.status >= 200 && mpResponse.status < 300) {
      return res.status(200).json({
        preferenceId: mpResponse.body.id,
        init_point: mpResponse.body.init_point,
        publicKey: MP_PUBLIC_KEY
      });
    }
    return res.status(500).json({ error: 'Error al comunicarse con Mercado Pago', details: mpResponse.body });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 8. WEBHOOK MERCADO PAGO (FIRMA + MONTO + IDEMPOTENCIA)
async function handleMercadoPagoWebhook(req, res) {
  try {
    const paymentId = (
      req.query['data.id'] ||
      req.query.id ||
      req.body?.data?.id ||
      req.body?.id ||
      ''
    ).toString().trim();

    if (!paymentId) {
      return res.status(200).send('OK');
    }

    if (!verifyMercadoPagoSignature(req, paymentId)) {
      console.warn(`[WEBHOOK MP] Firma x-signature inválida para pago ${paymentId}`);
      return res.status(401).send('INVALID_SIGNATURE');
    }

    const mpRes = await callMercadoPago(`/v1/payments/${encodeURIComponent(paymentId)}`);
    if (mpRes.status === 200 && mpRes.body && mpRes.body.status === 'approved') {
      const payment = mpRes.body;
      const targetDeviceId = payment.metadata?.device_id;
      const tier = payment.metadata?.tier === 'EXTERNAL' ? 'EXTERNAL' : 'OFFICIAL';
      const payerEmail = payment.payer?.email;

      const db = loadDb();

      // Idempotencia: evitar acreditar días duplicados ante reintentos
      if (db.licenses[paymentId]) {
        return res.status(200).send('ALREADY_PROCESSED');
      }

      const expectedAmount = Number(
        tier === 'EXTERNAL' ? db.settings.priceExternalCLP : db.settings.priceOfficialCLP
      );
      if (payment.currency_id !== 'CLP' || Number(payment.transaction_amount) < expectedAmount) {
        console.warn(`[WEBHOOK MP] Monto o moneda inválida para pago ${paymentId}: ${payment.transaction_amount} ${payment.currency_id}`);
        return res.status(200).send('AMOUNT_MISMATCH');
      }

      if (targetDeviceId) {
        let device = db.devices[targetDeviceId];
        const oneYearMs = 365 * 24 * 60 * 60 * 1000;
        const now = Date.now();

        if (!device) {
          device = {
            deviceId: targetDeviceId,
            devicePin: Math.floor(1000 + Math.random() * 9000).toString(),
            firstSeenAt: now,
            lastSeenAt: now,
            clientType: tier,
            licenseEndsAt: now + oneYearMs,
            blockedManually: false
          };
          db.devices[targetDeviceId] = device;
        } else {
          const currentEnd = (device.licenseEndsAt && device.licenseEndsAt > now) ? device.licenseEndsAt : now;
          device.licenseEndsAt = currentEnd + oneYearMs;
          device.blockedManually = false;
        }

        db.licenses[paymentId] = {
          paymentId,
          deviceId: targetDeviceId,
          tier,
          amount: Number(payment.transaction_amount),
          currency: payment.currency_id,
          processedAt: now
        };

        saveDb(db);
        sendActivationEmail(payerEmail, targetDeviceId, paymentId, tier);
      }
    }

    return res.status(200).send('OK');
  } catch (err) {
    console.error('[WEBHOOK MP ERROR]', err.message);
    return res.status(200).send('ERROR_HANDLED');
  }
}

app.all('/api/webhooks/mercadopago', handleMercadoPagoWebhook);
app.all('/api/webhook/mercadopago', handleMercadoPagoWebhook);

// 9. GESTOR DE PROCESOS, CACHÉ GZIP DE CATÁLOGO Y PROXY ULTRA RÁPIDO PARA STREAMING
const API_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas en RAM + precalentamiento automático
const apiResponseCache = new Map();
const apiInFlight = new Map();
const mediaTracksCache = new Map();
const deviceSessions = new Map(); // deviceId -> { playId, cleanups: Set<Function> }

function registerDeviceStream(deviceId, playId, cleanupFn) {
  if (!deviceId || typeof cleanupFn !== 'function') return () => {};
  const current = deviceSessions.get(deviceId);
  if (current) {
    if (!playId || current.playId !== playId) {
      for (const fn of current.cleanups) {
        try { fn(); } catch (_) {}
      }
      current.cleanups.clear();
      current.playId = playId || `${Date.now()}`;
    }
    current.cleanups.add(cleanupFn);
  } else {
    deviceSessions.set(deviceId, {
      playId: playId || `${Date.now()}`,
      cleanups: new Set([cleanupFn])
    });
  }
  return () => {
    const s = deviceSessions.get(deviceId);
    if (s) {
      s.cleanups.delete(cleanupFn);
    }
  };
}

function stopDeviceStreams(deviceId, onlyPlayId = '') {
  if (!deviceId) return;
  const current = deviceSessions.get(deviceId);
  if (!current) return;
  if (onlyPlayId && current.playId && current.playId !== onlyPlayId) return;
  for (const fn of current.cleanups) {
    try { fn(); } catch (_) {}
  }
  current.cleanups.clear();
}

app.get('/api/media/stop', (req, res) => {
  const deviceId = (req.query.deviceId || '').toString().trim();
  const playId = (req.query.playId || '').toString().trim();
  if (deviceId) {
    stopDeviceStreams(deviceId, playId);
  }
  return res.status(200).json({ ok: true });
});

function sendCachedApiResponse(req, res, entry) {
  const acceptEnc = (req.headers['accept-encoding'] || '').toString();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Content-Type', entry.contentType || 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (entry.gzipBuf && /\bgzip\b/i.test(acceptEnc)) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(entry.gzipBuf.length));
    return res.status(200).end(entry.gzipBuf);
  }
  res.setHeader('Content-Length', String(entry.rawBuf.length));
  return res.status(200).end(entry.rawBuf);
}

function fetchUpstreamBuffer(startUrl, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 6) return reject(new Error('Demasiadas redirecciones'));
    let parsedTarget;
    try {
      parsedTarget = new URL(startUrl);
    } catch (_) {
      return reject(new Error('URL inválida'));
    }
    if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
      return reject(new Error('Destino no permitido'));
    }

    const client = parsedTarget.protocol === 'https:' ? https : http;
    const uReq = client.get(startUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json, */*',
        'Connection': 'close'
      },
      timeout: 22000
    }, (uRes) => {
      if ([301, 302, 303, 307, 308].includes(uRes.statusCode) && uRes.headers.location) {
        uRes.resume();
        const nextUrl = new URL(uRes.headers.location, startUrl).toString();
        return fetchUpstreamBuffer(nextUrl, redirectCount + 1).then(resolve, reject);
      }
      if (uRes.statusCode !== 200) {
        uRes.resume();
        return reject(new Error(`HTTP ${uRes.statusCode}`));
      }
      const chunks = [];
      uRes.on('data', (c) => chunks.push(c));
      uRes.on('end', () => {
        let rawBuf = Buffer.concat(chunks);
        const contentType = uRes.headers['content-type'] || 'application/json; charset=utf-8';

        // Optimización de arquitectura: reducir peso de catálogos JSON en 75% eliminando campos pesados no usados (plot, cast, backdrop_path)
        try {
          if (startUrl.includes('action=get_series') && !startUrl.includes('get_series_categories') && !startUrl.includes('get_series_info')) {
            const arr = JSON.parse(rawBuf.toString('utf8'));
            if (Array.isArray(arr)) {
              rawBuf = Buffer.from(JSON.stringify(arr.map((it) => ({
                series_id: it.series_id,
                name: it.name,
                cover: it.cover,
                category_id: it.category_id
              }))), 'utf8');
            }
          } else if (startUrl.includes('action=get_vod_streams')) {
            const arr = JSON.parse(rawBuf.toString('utf8'));
            if (Array.isArray(arr)) {
              rawBuf = Buffer.from(JSON.stringify(arr.map((it) => ({
                stream_id: it.stream_id,
                name: it.name,
                stream_icon: it.stream_icon,
                category_id: it.category_id,
                container_extension: it.container_extension
              }))), 'utf8');
            }
          } else if (startUrl.includes('action=get_live_streams')) {
            const arr = JSON.parse(rawBuf.toString('utf8'));
            if (Array.isArray(arr)) {
              rawBuf = Buffer.from(JSON.stringify(arr.map((it) => ({
                stream_id: it.stream_id,
                name: it.name,
                stream_icon: it.stream_icon,
                category_id: it.category_id
              }))), 'utf8');
            }
          }
        } catch (_) {}

        zlib.gzip(rawBuf, (err, gzipBuf) => {
          resolve({
            rawBuf,
            gzipBuf: err ? null : gzipBuf,
            contentType,
            cachedAt: Date.now()
          });
        });
      });
      uRes.on('error', reject);
    });

    uReq.on('timeout', () => {
      try { uReq.destroy(new Error('Timeout upstream API')); } catch (_) {}
    });
    uReq.on('error', reject);
  });
}

function openUpstreamStream(rootUrl, customHeaders = {}, onReady, attempt = 0) {
  let currentReq = null;
  let currentRes = null;
  let aborted = false;

  const destroyAll = () => {
    aborted = true;
    if (currentRes) {
      try { currentRes.destroy(); } catch (_) {}
      currentRes = null;
    }
    if (currentReq) {
      try { currentReq.destroy(); } catch (_) {}
      currentReq = null;
    }
  };

  const follow = (targetUrl, redirectCount = 0) => {
    if (aborted) return;
    if (redirectCount > 6) {
      return onReady(new Error('Demasiadas redirecciones'));
    }
    let parsedTarget;
    try {
      parsedTarget = new URL(targetUrl);
    } catch (_) {
      return onReady(new Error('URL inválida'));
    }
    if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
      return onReady(new Error('Destino no permitido'));
    }

    const client = parsedTarget.protocol === 'https:' ? https : http;
    const reqObj = client.get(targetUrl, {
      headers: {
        'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20',
        'Accept': '*/*',
        'Connection': 'close',
        ...customHeaders
      }
    }, (resObj) => {
      clearTimeout(connectTimer);
      if (aborted) {
        try { resObj.destroy(); } catch (_) {}
        return;
      }
      if ([301, 302, 303, 307, 308].includes(resObj.statusCode) && resObj.headers.location) {
        resObj.resume();
        const nextUrl = new URL(resObj.headers.location, targetUrl).toString();
        return follow(nextUrl, redirectCount + 1);
      }
      if (resObj.statusCode >= 400 && attempt < 1) {
        attempt++;
        resObj.resume();
        return setTimeout(() => {
          if (!aborted) follow(rootUrl, 0);
        }, 200);
      }
      currentRes = resObj;
      onReady(null, reqObj, resObj, destroyAll);
    });

    currentReq = reqObj;

    const connectTimer = setTimeout(() => {
      if (aborted || currentRes) return;
      try { reqObj.destroy(new Error('Upstream connect timeout')); } catch (_) {}
    }, 5000);

    reqObj.on('error', (err) => {
      clearTimeout(connectTimer);
      if (aborted) return;
      if (attempt < 1) {
        attempt++;
        return setTimeout(() => {
          if (!aborted) follow(rootUrl, 0);
        }, 150);
      }
      onReady(err);
    });
  };

  follow(rootUrl, 0);
  return destroyAll;
}

function handleStreamProxy(req, res) {
  const targetUrl = (req.query.url || '').toString().trim();
  const deviceId = (req.query.deviceId || '').toString().trim();
  const playId = (req.query.playId || '').toString().trim();

  if (!targetUrl) {
    return res.status(400).type('text/plain').send('Falta parámetro url');
  }

  const isApiCall = targetUrl.includes('player_api.php') || targetUrl.includes('panel_api.php') || targetUrl.includes('xmltv.php');

  // CACHÉ EN RAM + COMPRESIÓN GZIP PARA CATÁLOGO XTREAM (15.6 MB -> 1.4 MB, <20ms)
  if (isApiCall && req.method === 'GET') {
    const cached = apiResponseCache.get(targetUrl);
    if (cached && (Date.now() - cached.cachedAt) < API_CACHE_TTL_MS) {
      return sendCachedApiResponse(req, res, cached);
    }

    let flight = apiInFlight.get(targetUrl);
    if (!flight) {
      flight = fetchUpstreamBuffer(targetUrl)
        .then((entry) => {
          if (entry.rawBuf && entry.rawBuf.length > 2) {
            // Limitar tamaño máximo del Map a 120 entradas
            if (apiResponseCache.size > 120) {
              const oldestKey = apiResponseCache.keys().next().value;
              if (oldestKey) apiResponseCache.delete(oldestKey);
            }
            apiResponseCache.set(targetUrl, entry);
          }
          return entry;
        })
        .finally(() => {
          apiInFlight.delete(targetUrl);
        });
      apiInFlight.set(targetUrl, flight);
    }

    return flight
      .then((entry) => sendCachedApiResponse(req, res, entry))
      .catch((err) => {
        if (!res.headersSent) {
          res.status(502).json({ error: 'Error al consultar catálogo upstream', details: err.message });
        }
      });
  }

  let activeProxyReq = null;
  let activeProxyRes = null;
  let clientClosed = false;

  const cleanupProxy = () => {
    clientClosed = true;
    if (activeProxyRes) {
      try { activeProxyRes.destroy(); } catch (_) {}
      activeProxyRes = null;
    }
    if (activeProxyReq) {
      try { activeProxyReq.destroy(); } catch (_) {}
      activeProxyReq = null;
    }
  };

  const unregisterSession = (!isApiCall && deviceId)
    ? registerDeviceStream(deviceId, playId, cleanupProxy)
    : () => {};

  res.on('close', () => {
    cleanupProxy();
    unregisterSession();
  });

  const proxyStream = (currentUrl, redirectCount = 0) => {
    if (clientClosed) return;
    if (redirectCount > 6) {
      if (!res.headersSent) res.status(502).type('text/plain').send('Demasiadas redirecciones');
      return;
    }

    let parsedTarget;
    try {
      parsedTarget = new URL(currentUrl);
    } catch (_) {
      if (!res.headersSent) res.status(400).type('text/plain').send('URL inválida');
      return;
    }

    if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
      if (!res.headersSent) res.status(403).type('text/plain').send('Destino no permitido');
      return;
    }

    const client = parsedTarget.protocol === 'https:' ? https : http;
    const proxyReq = client.request(currentUrl, {
      method: req.method,
      headers: {
        'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20',
        'Accept': '*/*',
        'Connection': 'close',
        ...(req.headers.range ? { 'Range': req.headers.range } : {})
      }
    }, (proxyRes) => {
      if (clientClosed) {
        try { proxyRes.destroy(); } catch (_) {}
        return;
      }

      if ([301, 302, 303, 307, 308].includes(proxyRes.statusCode) && proxyRes.headers.location) {
        proxyRes.resume();
        const nextUrl = new URL(proxyRes.headers.location, currentUrl).toString();
        return proxyStream(nextUrl, redirectCount + 1);
      }

      activeProxyRes = proxyRes;

      const isLiveStream = currentUrl.includes('/live/') || /\.ts(\?|$)/i.test(currentUrl);
      const isMkv = /\.mkv(\?|$)/i.test(currentUrl);
      const isHls = /\.m3u8(\?|$)/i.test(currentUrl);
      const fallbackMime = isApiCall
        ? 'application/json; charset=utf-8'
        : isHls
          ? 'application/vnd.apple.mpegurl'
          : isLiveStream
            ? 'video/mp2t'
            : isMkv
              ? 'video/x-matroska'
              : 'video/mp4';

      const upstreamType = proxyRes.headers['content-type'];
      const contentType = (upstreamType && upstreamType !== 'application/octet-stream') ? upstreamType : fallbackMime;

      const responseHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Content-Type': contentType,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'X-Accel-Buffering': 'no'
      };

      if (proxyRes.headers['content-length'] && !isLiveStream) {
        responseHeaders['Content-Length'] = proxyRes.headers['content-length'];
      }
      if (proxyRes.headers['content-range']) responseHeaders['Content-Range'] = proxyRes.headers['content-range'];
      if (proxyRes.headers['accept-ranges']) responseHeaders['Accept-Ranges'] = proxyRes.headers['accept-ranges'];

      if (res.socket) res.socket.setNoDelay(true);

      res.writeHead(proxyRes.statusCode || 200, responseHeaders);
      proxyRes.pipe(res);
    });

    activeProxyReq = proxyReq;

    proxyReq.on('error', (err) => {
      if (clientClosed) return;
      if (!res.headersSent) {
        res.status(502).type('text/plain').send('Error de conexión: ' + err.message);
      }
    });

    if (req.method === 'GET' || req.method === 'HEAD') {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
  };

  proxyStream(targetUrl);
}

app.get('/proxy', handleStreamProxy);
app.head('/proxy', handleStreamProxy);
app.get('/api/proxy', handleStreamProxy);
app.head('/api/proxy', handleStreamProxy);

// 9B. DETECTOR DE PISTAS DE AUDIO (DUAL AUDIO / MULTI-IDIOMA) CON CACHÉ COMPARTIDA DESDE EL STREAM
const LANG_LABELS = {
  spa: 'Español / Latino',
  es: 'Español / Latino',
  lat: 'Español Latino',
  cast: 'Castellano',
  eng: 'Inglés (Original)',
  en: 'Inglés (Original)',
  por: 'Portugués',
  pt: 'Portugués',
  fra: 'Francés',
  ita: 'Italiano',
  jpn: 'Japonés',
  kor: 'Coreano',
  und: 'Audio'
};

function parseFfmpegStderrTracks(stderrData) {
  const tracks = [];
  let videoCodec = '';
  let videoWidth = 0;
  let videoHeight = 0;
  let is10Bit = false;
  let hasIncompatibleSubs = false;
  let validAudioCount = 0;
  let durationSec = 0;

  const durM = stderrData.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/i);
  if (durM) {
    durationSec = (parseInt(durM[1], 10) * 3600) + (parseInt(durM[2], 10) * 60) + parseFloat(durM[3]);
  }

  if (/hdmv_pgs_subtitle|dvd_subtitle|Could not find codec parameters for stream/i.test(stderrData)) {
    hasIncompatibleSubs = true;
  }

  const lines = stderrData.split(/\r?\n/);
  let audioIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!videoCodec && /Stream #0:\d+.*:\s*Video:\s*([a-zA-Z0-9_]+)/i.test(line) && !/attached_pic|\bpng\b|\bmjpeg\b/i.test(line)) {
      const vm = line.match(/Video:\s*([a-zA-Z0-9_]+)/i);
      if (vm) videoCodec = vm[1].toLowerCase();
      const resM = line.match(/\b(\d{3,4})x(\d{3,4})\b/);
      if (resM) {
        videoWidth = parseInt(resM[1], 10) || 0;
        videoHeight = parseInt(resM[2], 10) || 0;
      }
      if (/yuv420p10|Main 10|bt2020/i.test(line)) {
        is10Bit = true;
      }
    }

    const m = line.match(/Stream #0:\d+(?:\(([a-zA-Z0-9_-]+)\))?[^:]*:\s*Audio:\s*([a-zA-Z0-9_]+)/i);
    if (m) {
      const langCode = (m[1] || 'und').toLowerCase();
      const codec = (m[2] || 'aac').toLowerCase();
      const isBrokenAudio = /\b0 channels\b|unspecified frame size/i.test(line);
      if (!isBrokenAudio) validAudioCount++;
      let titleMeta = '';
      for (let j = i + 1; j <= Math.min(i + 4, lines.length - 1); j++) {
        if (/Stream #\d+:\d+/.test(lines[j])) break;
        const tm = lines[j].match(/title\s*:\s*(.+)$/i);
        if (tm) {
          titleMeta = tm[1].trim();
          break;
        }
      }
      const baseLang = LANG_LABELS[langCode] || (langCode !== 'und' ? langCode.toUpperCase() : `Pista ${audioIdx + 1}`);
      const label = titleMeta ? `${baseLang} (${titleMeta})` : `${baseLang} — Pista ${audioIdx + 1}`;
      tracks.push({
        index: audioIdx,
        lang: langCode,
        codec,
        broken: isBrokenAudio,
        label
      });
      audioIdx++;
    }
  }

  if (/Could not find codec parameters for stream \d+ \(Audio:/i.test(stderrData) && validAudioCount <= 1) {
    validAudioCount = 0;
  }

  return {
    ok: Boolean(videoCodec || tracks.length > 0),
    videoCodec,
    videoWidth,
    videoHeight,
    is10Bit,
    hasIncompatibleSubs,
    hasValidAudio: validAudioCount > 0,
    durationSec,
    audioTracks: tracks
  };
}

function resolveValidAudioTrackIndex(tracks, requestedIdx = 0) {
  if (!Array.isArray(tracks) || tracks.length === 0) return Math.max(0, requestedIdx || 0);
  const req = Math.max(0, requestedIdx || 0);
  if (tracks[req] && !tracks[req].broken) return tracks[req].index;
  const firstValid = tracks.find((t) => !t.broken);
  return firstValid ? firstValid.index : 0;
}

app.get('/api/media/tracks', (req, res) => {
  const targetUrl = (req.query.url || '').toString().trim();
  if (!targetUrl || !ffmpegPath) {
    return res.status(200).json({ ok: false, audioTracks: [] });
  }

  // 1. Si /api/media/stream ya detectó las pistas al abrir el stream, devolverlas de inmediato sin abrir conexión extra
  const cached = mediaTracksCache.get(targetUrl);
  if (cached && cached.ok) {
    return res.status(200).json(cached);
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch (_) {
    return res.status(400).json({ ok: false, audioTracks: [] });
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
    return res.status(403).json({ ok: false, audioTracks: [] });
  }

  // Esperar 1100ms por si /api/media/stream acaba de iniciar y está poblando mediaTracksCache
  setTimeout(() => {
    const cachedAfterWait = mediaTracksCache.get(targetUrl);
    if (cachedAfterWait && cachedAfterWait.ok) {
      return res.status(200).json(cachedAfterWait);
    }

    let stderrData = '';
    let finished = false;
    let proc = null;

    const destroyUpstream = openUpstreamStream(targetUrl, {}, (err, _uReq, uRes, killUpstream) => {
      if (err || !uRes || uRes.statusCode !== 200) {
        if (!finished) {
          finished = true;
          return res.status(200).json({ ok: false, audioTracks: [] });
        }
        return;
      }

      proc = spawn(ffmpegPath, [
        '-hide_banner',
        '-probesize', '2000000',
        '-analyzeduration', '500000',
        '-i', 'pipe:0'
      ], { stdio: ['pipe', 'ignore', 'pipe'] });

      proc.stdin.on('error', () => {});
      uRes.pipe(proc.stdin);

      const finishProbe = () => {
        if (finished) return;
        finished = true;
        try { uRes.unpipe(proc.stdin); } catch (_) {}
        try { killUpstream(); } catch (_) {}
        try { proc.kill('SIGKILL'); } catch (_) {}

        const parsedInfo = parseFfmpegStderrTracks(stderrData);
        if (parsedInfo.ok) {
          mediaTracksCache.set(targetUrl, parsedInfo);
        }
        return res.status(200).json(parsedInfo);
      };

      const timer = setTimeout(finishProbe, 4500);

      proc.stderr.on('data', (chunk) => {
        stderrData += chunk.toString();
        if (stderrData.includes('At least one output file must be specified')) {
          clearTimeout(timer);
          finishProbe();
        }
      });

      proc.on('error', () => {
        clearTimeout(timer);
        finishProbe();
      });

      proc.on('close', () => {
        clearTimeout(timer);
        finishProbe();
      });
    });

    res.on('close', () => {
      if (!finished) {
        try { destroyUpstream(); } catch (_) {}
        if (proc) {
          try { proc.kill('SIGKILL'); } catch (_) {}
        }
      }
    });
  }, 1100);
});

// 9C. TRANSCODIFICADOR EN VIVO MPEG-TS (PIPE DIRECTO NODE -> FFMPEG STDIN -> H.264 + AAC ULTRA-BAJA LATENCIA)
app.get('/api/media/live-ts', (req, res) => {
  const targetUrl = (req.query.url || '').toString().trim();
  const deviceId = (req.query.deviceId || '').toString().trim();
  const playId = (req.query.playId || '').toString().trim();

  if (!targetUrl) {
    return res.status(400).type('text/plain').send('Falta parámetro url');
  }
  if (!ffmpegPath) {
    return handleStreamProxy(req, res);
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch (_) {
    return res.status(400).type('text/plain').send('URL inválida');
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
    return res.status(403).type('text/plain').send('Destino no permitido');
  }

  let proc = null;
  let closed = false;
  let destroyUpstream = () => {};

  const cleanupAll = () => {
    if (closed) return;
    closed = true;
    try { destroyUpstream(); } catch (_) {}
    if (proc) {
      try { proc.kill('SIGKILL'); } catch (_) {}
      proc = null;
    }
  };

  const unregisterSession = deviceId
    ? registerDeviceStream(deviceId, playId, cleanupAll)
    : () => {};

  res.on('close', () => {
    cleanupAll();
    unregisterSession();
  });

  destroyUpstream = openUpstreamStream(targetUrl, {}, (err, _uReq, uRes) => {
    if (closed) return;
    if (err || !uRes || uRes.statusCode >= 400) {
      cleanupAll();
      unregisterSession();
      if (!res.headersSent) {
        res.status(502).type('text/plain').send('Señal de origen no disponible');
      }
      return;
    }

    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-threads', '2',
      '-probesize', '500000',
      '-analyzeduration', '500000',
      '-i', 'pipe:0',
      '-map', '0:v:0?',
      '-map', '0:a:0?',
      '-sn',
      '-c:v', 'libx264',
      '-threads', '2',
      '-preset', 'ultrafast',
      '-tune', 'zerolatency',
      '-vf', 'scale=960:-2,format=yuv420p',
      '-g', '30',
      '-b:v', '1600k',
      '-maxrate', '1900k',
      '-bufsize', '3800k',
      '-c:a', 'aac',
      '-ac', '2',
      '-ar', '44100',
      '-b:a', '128k',
      '-muxdelay', '0',
      '-muxpreload', '0',
      '-flush_packets', '1',
      '-f', 'mpegts',
      'pipe:1'
    ];

    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Content-Type': 'video/mp2t',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Connection': 'close',
      'X-Accel-Buffering': 'no'
    });

    if (res.socket) res.socket.setNoDelay(true);

    proc = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    proc.stdin.on('error', () => {});
    uRes.pipe(proc.stdin);
    proc.stdout.pipe(res);

    proc.on('error', cleanupAll);
    proc.on('close', cleanupAll);
  });
});

// 9D. STREAMING UNIVERSAL AUTO-ADAPTATIVO (TV EN VIVO + CINE + SERIES EN MPEG-TS/MP4 CON DETECCIÓN DE CÓDEC EN VIVO)
app.get('/api/media/stream', (req, res) => {
  const targetUrl = (req.query.url || '').toString().trim();
  const deviceId = (req.query.deviceId || '').toString().trim();
  const playId = (req.query.playId || '').toString().trim();
  const audioTrack = Math.max(0, parseInt(req.query.audioTrack || '0', 10) || 0);
  const startSec = Math.max(0, parseFloat(req.query.start || '0') || 0);
  const requestedTranscode = req.query.transcodeVideo === '1';
  const format = (req.query.format || 'mpegts').toString().toLowerCase();

  if (!targetUrl) {
    return res.status(400).type('text/plain').send('Falta parámetro url');
  }
  if (!ffmpegPath) {
    return handleStreamProxy(req, res);
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch (_) {
    return res.status(400).type('text/plain').send('URL inválida');
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
    return res.status(403).type('text/plain').send('Destino no permitido');
  }

  let proc = null;
  let closed = false;
  let destroyUpstream = () => {};

  const cleanupAll = () => {
    if (closed) return;
    closed = true;
    try { destroyUpstream(); } catch (_) {}
    if (proc) {
      try { proc.kill('SIGKILL'); } catch (_) {}
      proc = null;
    }
  };

  const unregisterSession = deviceId
    ? registerDeviceStream(deviceId, playId, cleanupAll)
    : () => {};

  res.on('close', () => {
    cleanupAll();
    unregisterSession();
  });

  const isLiveTarget = targetUrl.includes('/live/') || /\.ts(\?|$)/i.test(targetUrl);
  const probeSize = isLiveTarget ? '1500000' : '2000000';
  const analyzeDur = isLiveTarget ? '1500000' : '1000000';

  const cachedMeta = mediaTracksCache.get(targetUrl);
  const cachedNeedsTranscode = Boolean(
    cachedMeta && cachedMeta.ok && (
      cachedMeta.forceTranscode ||
      (cachedMeta.videoCodec && cachedMeta.videoCodec !== 'h264') ||
      cachedMeta.is10Bit ||
      cachedMeta.videoWidth > 1920
    )
  );
  const cachedNeedsNoAudio = Boolean(!isLiveTarget && cachedMeta && cachedMeta.ok && cachedMeta.hasValidAudio === false);

  const initialTranscodeVideo = requestedTranscode || cachedNeedsTranscode;
  const initialDisableAudio = cachedNeedsNoAudio;
  let effectiveAudioTrack = resolveValidAudioTrackIndex(cachedMeta?.audioTracks, audioTrack);

  const buildOutputArgs = (transcodeVideo, disableAudio) => {
    const out = ['-map', '0:V:0?'];
    if (disableAudio) {
      out.push('-an');
    } else {
      out.push('-map', `0:a:${effectiveAudioTrack}?`);
    }
    out.push('-sn');

    if (transcodeVideo) {
      out.push(
        '-c:v', 'libx264',
        '-threads', '2',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-vf', isLiveTarget ? 'scale=960:-2,format=yuv420p' : 'scale=1280:-2,format=yuv420p',
        '-g', '30',
        '-b:v', isLiveTarget ? '1600k' : '2000k',
        '-maxrate', isLiveTarget ? '1900k' : '2300k',
        '-bufsize', isLiveTarget ? '3800k' : '4600k'
      );
    } else {
      out.push('-c:v', 'copy');
      if (format === 'mpegts') {
        out.push('-bsf:v', 'h264_mp4toannexb');
      }
    }

    if (!disableAudio) {
      out.push(
        '-c:a', 'aac',
        '-ac', '2',
        '-ar', '48000',
        '-b:a', isLiveTarget ? '128k' : '160k'
      );
    }

    if (format === 'mpegts') {
      out.push(
        '-muxdelay', '0',
        '-muxpreload', '0',
        '-flush_packets', '1',
        '-f', 'mpegts',
        'pipe:1'
      );
    } else {
      out.push(
        '-frag_duration', '500000',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        '-flush_packets', '1',
        '-f', 'mp4',
        'pipe:1'
      );
    }
    return out;
  };

  const contentType = format === 'mpegts' ? 'video/mp2t' : 'video/mp4';

  // Si startSec <= 0, conectamos con Node http.get -> pipe:0 para arranque instantáneo y handoff automático si el códec requiere libx264 o -an
  if (startSec <= 0) {
    destroyUpstream = openUpstreamStream(targetUrl, {}, (err, _uReq, uRes) => {
      if (closed) return;
      if (err || !uRes || uRes.statusCode >= 400) {
        cleanupAll();
        unregisterSession();
        if (!res.headersSent) {
          res.status(502).type('text/plain').send('Archivo o señal de origen no disponible');
        }
        return;
      }

      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Content-Type': contentType,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Connection': 'close',
        'X-Accel-Buffering': 'no'
      });
      if (res.socket) res.socket.setNoDelay(true);

      const initialChunks = [];
      let lockedIn = false;
      let switched = false;

      const lockStreamToProc = (targetProc) => {
        if (lockedIn || closed) return;
        lockedIn = true;
        uRes.removeListener('data', onInitialData);
        initialChunks.length = 0;
        uRes.pipe(targetProc.stdin);
      };

      const startFfmpegProc = (transcodeVideo, disableAudio, isFallback = false, useDeepProbe = false) => {
        if (closed) return null;
        const args = [
          '-hide_banner',
          '-threads', '2',
          '-probesize', useDeepProbe ? '3500000' : probeSize,
          '-analyzeduration', useDeepProbe ? '3500000' : analyzeDur,
          '-i', 'pipe:0',
          ...buildOutputArgs(transcodeVideo, disableAudio)
        ];

        const child = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
        child.stdin.on('error', () => {});
        proc = child;

        let stderrBuf = '';
        let checked = false;

        const evaluateHandoff = (fromClose = false) => {
          if (closed || isFallback || lockedIn || switched || checked) return;
          if (!fromClose && !(
            stderrBuf.includes('Stream mapping:') ||
            stderrBuf.includes('Output #0') ||
            stderrBuf.includes('not supported by the bitstream filter') ||
            stderrBuf.includes('Error initializing filters') ||
            stderrBuf.includes('Invalid data found')
          )) {
            return;
          }
          checked = true;

          const parsedInfo = parseFfmpegStderrTracks(stderrBuf);
          if (parsedInfo.ok && (!isLiveTarget || parsedInfo.hasValidAudio)) {
            mediaTracksCache.set(targetUrl, parsedInfo);
          }

          const bestAudioIdx = resolveValidAudioTrackIndex(parsedInfo.audioTracks, effectiveAudioTrack);
          const needAudioSwitch = parsedInfo.hasValidAudio && bestAudioIdx !== effectiveAudioTrack;
          if (needAudioSwitch) effectiveAudioTrack = bestAudioIdx;

          const needV = !parsedInfo.videoCodec ||
            parsedInfo.videoCodec !== 'h264' ||
            parsedInfo.is10Bit ||
            parsedInfo.videoWidth > 1920 ||
            stderrBuf.includes('not supported by the bitstream filter');
          const declaredAudioButUnprobed = !fromClose && parsedInfo.audioTracks.length > 0 && !parsedInfo.hasValidAudio;
          const needNoA = parsedInfo.audioTracks.length === 0 || (fromClose && !parsedInfo.hasValidAudio);

          if ((needV && !transcodeVideo) || declaredAudioButUnprobed || needAudioSwitch || (needNoA && !disableAudio) || fromClose) {
            switched = true;
            uRes.removeListener('data', onInitialData);
            try { child.kill('SIGKILL'); } catch (_) {}
            const p2 = startFfmpegProc(
              needV || fromClose || transcodeVideo,
              declaredAudioButUnprobed ? false : (needNoA || disableAudio),
              true,
              declaredAudioButUnprobed
            );
            if (p2) {
              for (const c of initialChunks) {
                if (p2.stdin.writable) p2.stdin.write(c);
              }
              lockStreamToProc(p2);
            }
          } else {
            lockStreamToProc(child);
          }
        };

        child.stdout.once('data', (firstChunk) => {
          if (closed) return;
          if (!lockedIn) lockStreamToProc(child);
          res.write(firstChunk);
          child.stdout.pipe(res, { end: false });
        });

        child.stderr.on('data', (chunk) => {
          if (closed || isFallback || lockedIn || switched) return;
          if (stderrBuf.length < 24576) {
            stderrBuf += chunk.toString();
          }
          evaluateHandoff(false);
        });

        child.on('error', () => {
          if (!isFallback && !lockedIn && !switched && !closed) {
            evaluateHandoff(true);
            return;
          }
          if (proc === child) cleanupAll();
        });

        child.on('close', () => {
          if (!isFallback && !lockedIn && !switched && !closed) {
            evaluateHandoff(true);
            return;
          }
          if (proc === child) {
            cleanupAll();
            try { res.end(); } catch (_) {}
          }
        });

        return child;
      };

      const onInitialData = (chunk) => {
        if (closed || lockedIn || switched) return;
        initialChunks.push(chunk);
        if (proc && proc.stdin.writable) {
          proc.stdin.write(chunk);
        }
      };

      const p1 = startFfmpegProc(initialTranscodeVideo, initialDisableAudio, initialTranscodeVideo && initialDisableAudio);
      if (initialTranscodeVideo && initialDisableAudio && p1) {
        lockedIn = true;
        uRes.pipe(p1.stdin);
      } else {
        uRes.on('data', onInitialData);
      }

      uRes.on('end', () => {
        if (proc && proc.stdin.writable) {
          try { proc.stdin.end(); } catch (_) {}
        }
      });
    });
    return;
  }

  // Si startSec > 0 (adelantar/retroceder o cambiar audio a mitad de película), usar -ss con HTTP Range
  const seekArgs = [
    '-hide_banner',
    '-threads', '2',
    '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20',
    '-probesize', '250000',
    '-analyzeduration', '200000',
    '-ss', String(startSec),
    '-i', targetUrl,
    ...buildOutputArgs(initialTranscodeVideo, initialDisableAudio)
  ];

  res.writeHead(200, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Content-Type': contentType,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Connection': 'close',
    'X-Accel-Buffering': 'no'
  });

  if (res.socket) res.socket.setNoDelay(true);

  proc = spawn(ffmpegPath, seekArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.pipe(res);

  let seekStderr = '';
  let seekParsed = false;
  proc.stderr.on('data', (chunk) => {
    if (seekParsed) return;
    seekStderr += chunk.toString();
    if (seekStderr.includes('Output #0') || seekStderr.includes('Stream mapping:') || seekStderr.length > 16384) {
      seekParsed = true;
      const parsedInfo = parseFfmpegStderrTracks(seekStderr);
      if (parsedInfo.ok) mediaTracksCache.set(targetUrl, parsedInfo);
    }
  });

  proc.on('error', cleanupAll);
  proc.on('close', () => {
    cleanupAll();
    try { res.end(); } catch (_) {}
  });
});

// 9E. MOTOR HLS UNIVERSAL ON-DEMAND (SEGMENTOS DE 2s PARA GOOGLE TV, SAMSUNG TIZEN, LG WEBOS Y DESKTOP)
function initHlsRootDir() {
  const candidates = [
    path.join(os.tmpdir(), 'tvgo-hls'),
    path.join(DATA_DIR, 'hls-tmp')
  ];
  for (const dir of candidates) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch (_) {}
  }
  return path.join(DATA_DIR, 'hls-tmp');
}

const HLS_ROOT_DIR = initHlsRootDir();
const hlsSessions = new Map();

function destroyHlsSession(sessionId) {
  const sess = hlsSessions.get(sessionId);
  if (!sess) return;
  sess.cleaned = true;
  hlsSessions.delete(sessionId);
  if (sess.pacingTimer) {
    clearInterval(sess.pacingTimer);
    sess.pacingTimer = null;
  }
  if (sess.gopTimer) {
    clearTimeout(sess.gopTimer);
    sess.gopTimer = null;
  }
  try {
    if (sess.unregisterSession) sess.unregisterSession();
  } catch (_) {}
  try {
    if (sess.destroyUpstream) sess.destroyUpstream();
  } catch (_) {}
  if (sess.proc) {
    try { sess.proc.kill('SIGKILL'); } catch (_) {}
    sess.proc = null;
  }
  try {
    fs.rmSync(sess.dir, { recursive: true, force: true });
  } catch (_) {}
}

setInterval(() => {
  const now = Date.now();
  for (const [sid, sess] of hlsSessions.entries()) {
    if ((now - sess.lastAccessAt) > 60000) {
      destroyHlsSession(sid);
    }
  }
}, 15000);

function getMaxSegmentIndexInDir(dir) {
  let maxIdx = -1;
  try {
    const files = fs.readdirSync(dir);
    for (const f of files) {
      const m = f.match(/^seg_(\d+)\.ts$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!Number.isNaN(n) && n > maxIdx) maxIdx = n;
      }
    }
  } catch (_) {}
  return maxIdx;
}

function listReadyHlsSegments(dir, m3u8Path) {
  if (!fs.existsSync(m3u8Path)) return null;
  try {
    const txt = fs.readFileSync(m3u8Path, 'utf8');
    const segMatch = txt.match(/seg_\d+\.ts/);
    if (!segMatch) return null;
    const segPath = path.join(dir, segMatch[0]);
    if (!fs.existsSync(segPath)) return null;
    const stat = fs.statSync(segPath);
    if (stat.size <= 0) return null;
    return txt;
  } catch (_) {
    return null;
  }
}

app.get('/api/hls/start', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');

  const targetUrl = (req.query.url || '').toString().trim();
  const deviceId = (req.query.deviceId || '').toString().trim();
  const playId = (req.query.playId || '').toString().trim();
  const audioTrack = Math.max(0, parseInt(req.query.audioTrack || '0', 10) || 0);
  const startSec = Math.max(0, parseFloat(req.query.start || '0') || 0);
  const requestedTranscode = req.query.transcodeVideo === '1';

  if (!targetUrl || !ffmpegPath) {
    return res.status(400).json({ ok: false, error: 'Falta parámetro url o FFmpeg no disponible' });
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch (_) {
    return res.status(400).json({ ok: false, error: 'URL inválida' });
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol) || isPrivateOrBlockedHost(parsedTarget.hostname)) {
    return res.status(403).json({ ok: false, error: 'Destino no permitido' });
  }

  const sessionId = `hls_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const dir = path.join(HLS_ROOT_DIR, sessionId);
  const m3u8Path = path.join(dir, 'index.m3u8');
  const segPattern = path.join(dir, 'seg_%05d.ts');

  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Error creando directorio temporal HLS: ' + e.message });
  }

  const isLiveTarget = targetUrl.includes('/live/') || /\.ts(\?|$)/i.test(targetUrl);
  const probeSize = isLiveTarget ? '1500000' : '2000000';
  const analyzeDur = isLiveTarget ? '1500000' : '1000000';

  const cachedMeta = mediaTracksCache.get(targetUrl);
  const cachedNeedsTranscode = Boolean(
    cachedMeta && cachedMeta.ok && (
      cachedMeta.forceTranscode ||
      (cachedMeta.videoCodec && cachedMeta.videoCodec !== 'h264') ||
      cachedMeta.is10Bit ||
      cachedMeta.videoWidth > 1920
    )
  );
  const cachedNeedsNoAudio = Boolean(!isLiveTarget && cachedMeta && cachedMeta.ok && cachedMeta.hasValidAudio === false);

  const initialTranscodeVideo = requestedTranscode || cachedNeedsTranscode;
  const initialDisableAudio = cachedNeedsNoAudio;
  let effectiveAudioTrack = resolveValidAudioTrackIndex(cachedMeta?.audioTracks, audioTrack);

  const sess = {
    sessionId,
    deviceId,
    playId,
    dir,
    m3u8Path,
    targetUrl,
    isLive: isLiveTarget,
    proc: null,
    destroyUpstream: () => {},
    uRes: null,
    pausedByPacing: false,
    stdinBackpressure: false,
    bytesInWindow: 0,
    lastAccessAt: Date.now(),
    lastRequestedSeg: 0,
    latestWrittenSeg: -1,
    pacingTimer: null,
    gopTimer: null,
    unregisterSession: () => {},
    cleaned: false,
    finalTranscode: initialTranscodeVideo
  };

  hlsSessions.set(sessionId, sess);
  if (deviceId) {
    sess.unregisterSession = registerDeviceStream(deviceId, playId, () => destroyHlsSession(sessionId));
  }

  const buildHlsArgs = (transcodeVideo, disableAudio, useSeekUrl = false, deepProbe = false) => {
    const args = ['-hide_banner', '-threads', '2', '-fflags', useSeekUrl ? '+genpts+discardcorrupt+fastseek' : '+genpts+discardcorrupt'];
    if (useSeekUrl) {
      args.push(
        '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20',
        '-reconnect', '1',
        '-reconnect_streamed', '1',
        '-reconnect_delay_max', '2',
        '-seekable', '1',
        '-probesize', '200000',
        '-analyzeduration', '180000'
      );
      if (!transcodeVideo) {
        args.push('-noaccurate_seek');
      }
      args.push('-ss', String(startSec), '-i', targetUrl);
    } else {
      args.push(
        '-probesize', deepProbe ? '3500000' : probeSize,
        '-analyzeduration', deepProbe ? '3500000' : analyzeDur,
        '-i', 'pipe:0'
      );
    }

    args.push('-map', '0:V:0?');
    if (disableAudio) {
      args.push('-an');
    } else {
      args.push('-map', `0:a:${effectiveAudioTrack}?`);
    }
    args.push('-sn');

    if (transcodeVideo) {
      args.push(
        '-c:v', 'libx264',
        '-threads', '2',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-vf', isLiveTarget ? 'scale=960:-2,format=yuv420p' : 'scale=1280:-2,format=yuv420p',
        '-g', '48',
        '-keyint_min', '48',
        '-sc_threshold', '0',
        '-b:v', isLiveTarget ? '1600k' : '2000k',
        '-maxrate', isLiveTarget ? '1900k' : '2300k',
        '-bufsize', isLiveTarget ? '3800k' : '4600k'
      );
    } else {
      args.push('-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb');
    }

    if (!disableAudio) {
      args.push('-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', isLiveTarget ? '128k' : '160k');
    }

    args.push(
      '-avoid_negative_ts', 'make_zero',
      '-max_muxing_queue_size', '1024',
      '-muxdelay', '0',
      '-muxpreload', '0',
      '-f', 'hls',
      '-hls_time', '2',
      '-hls_list_size', isLiveTarget ? '12' : '45',
      '-hls_delete_threshold', isLiveTarget ? '12' : '25',
      '-hls_flags', 'delete_segments+omit_endlist+temp_file',
      '-hls_segment_filename', segPattern,
      m3u8Path
    );
    return args;
  };

  let responded = false;
  let lockedIn = false;
  let switched = false;
  let pollTimer = null;
  let timeoutTimer = null;

  const finishError = (statusCode, msg) => {
    if (responded) return;
    responded = true;
    if (pollTimer) clearInterval(pollTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    destroyHlsSession(sessionId);
    if (!res.headersSent) {
      res.status(statusCode).json({ ok: false, error: msg });
    }
  };

  const finishSuccess = () => {
    if (responded || sess.cleaned) return;
    responded = true;
    if (pollTimer) clearInterval(pollTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (sess.gopTimer) {
      clearTimeout(sess.gopTimer);
      sess.gopTimer = null;
    }
    sess.lastAccessAt = Date.now();
    const meta = mediaTracksCache.get(targetUrl);
    if (!res.headersSent) {
      res.status(200).json({
        ok: true,
        sessionId,
        playlistUrl: `/api/hls/${sessionId}/index.m3u8`,
        isLive: isLiveTarget,
        audioTracks: meta?.audioTracks || [],
        videoCodec: meta?.videoCodec || '',
        durationSec: meta?.durationSec || 0,
        startSec,
        mode: sess.finalTranscode ? 'TRANSCODE' : 'REMUX'
      });
    }
  };

  const evaluateVodPacing = () => {
    if (isLiveTarget || sess.cleaned) return;
    const maxIdx = getMaxSegmentIndexInDir(dir);
    if (maxIdx >= 0) sess.latestWrittenSeg = maxIdx;
    const ahead = sess.latestWrittenSeg - sess.lastRequestedSeg;
    if (sess.isSeekMode) {
      if (process.platform !== 'win32' && sess.proc && !sess.proc.killed) {
        if (ahead >= 22 && !sess.pausedByPacing) {
          sess.pausedByPacing = true;
          try { sess.proc.kill('SIGSTOP'); } catch (_) {}
        } else if (ahead < 14 && sess.pausedByPacing) {
          sess.pausedByPacing = false;
          try { sess.proc.kill('SIGCONT'); } catch (_) {}
        }
      }
      return;
    }
    if (ahead >= 18) {
      sess.pausedByPacing = true;
      if (sess.uRes) sess.uRes.pause();
    } else if (ahead < 12) {
      sess.bytesInWindow = 0;
      sess.pausedByPacing = false;
      if (sess.uRes && !sess.stdinBackpressure) {
        sess.uRes.resume();
      }
    }
  };

  const startVodPacing = () => {
    if (isLiveTarget || sess.pacingTimer) return;
    sess.pacingTimer = setInterval(evaluateVodPacing, 120);
  };

  req.on('close', () => {
    if (!responded) {
      finishError(499, 'Cliente desconectado antes de iniciar HLS');
    }
  });

  if (startSec <= 0) {
    sess.destroyUpstream = openUpstreamStream(targetUrl, {}, (err, _uReq, uRes) => {
      if (sess.cleaned) return;
      if (err || !uRes || uRes.statusCode >= 400) {
        return finishError(502, 'Archivo o señal de origen no disponible');
      }

      sess.uRes = uRes;
      const initialChunks = [];
      let initialBytes = 0;
      const MAX_INITIAL_BYTES = 6 * 1024 * 1024;
      const VOD_BURST_BYTES = 4 * 1024 * 1024;
      let currentTranscode = initialTranscodeVideo;
      let currentNoAudio = initialDisableAudio;

      const clearDirFiles = () => {
        try {
          for (const f of fs.readdirSync(dir)) {
            fs.rmSync(path.join(dir, f), { force: true });
          }
        } catch (_) {}
      };

      const attachControlledFeeder = (upstreamRes, targetProc) => {
        if (sess.cleaned || !targetProc) return;
        if (isLiveTarget) {
          upstreamRes.pipe(targetProc.stdin);
          upstreamRes.resume();
          return;
        }

        sess.pausedByPacing = false;
        sess.stdinBackpressure = false;
        sess.bytesInWindow = 0;

        upstreamRes.on('data', (chunk) => {
          if (sess.cleaned || sess.proc !== targetProc || !targetProc.stdin.writable) return;
          const ok = targetProc.stdin.write(chunk);
          sess.bytesInWindow += chunk.length;
          if (!ok) {
            sess.stdinBackpressure = true;
            upstreamRes.pause();
          }
          if (sess.bytesInWindow >= VOD_BURST_BYTES) {
            sess.pausedByPacing = true;
            upstreamRes.pause();
          }
        });

        targetProc.stdin.on('drain', () => {
          sess.stdinBackpressure = false;
          if (!sess.cleaned && !sess.pausedByPacing && sess.uRes === upstreamRes) {
            upstreamRes.resume();
          }
        });

        upstreamRes.on('end', () => {
          if (sess.proc === targetProc && targetProc.stdin.writable) {
            try { targetProc.stdin.end(); } catch (_) {}
          }
        });

        const maxIdx = getMaxSegmentIndexInDir(dir);
        if (maxIdx >= 0) sess.latestWrittenSeg = maxIdx;
        if ((sess.latestWrittenSeg - sess.lastRequestedSeg) >= 18) {
          sess.pausedByPacing = true;
          upstreamRes.pause();
        } else {
          upstreamRes.resume();
        }
      };

      const lockStreamToProc = (targetProc) => {
        if (lockedIn || sess.cleaned) return;
        lockedIn = true;
        uRes.removeListener('data', onInitialData);
        attachControlledFeeder(uRes, targetProc);
        startVodPacing();
      };

      const triggerFallbackProc = (nextTranscode, nextNoAudio, useDeepProbe = false) => {
        if (sess.cleaned || switched) return;
        switched = true;
        currentTranscode = nextTranscode;
        currentNoAudio = nextNoAudio;
        sess.finalTranscode = nextTranscode;
        uRes.removeListener('data', onInitialData);
        try { uRes.unpipe(); } catch (_) {}
        uRes.pause();
        if (sess.proc) {
          try { sess.proc.kill('SIGKILL'); } catch (_) {}
          sess.proc = null;
        }
        clearDirFiles();

        if (initialChunks.length > 0 && initialBytes < MAX_INITIAL_BYTES) {
          const p2 = startProc(nextTranscode, nextNoAudio, true, useDeepProbe);
          if (p2) {
            for (const c of initialChunks) {
              if (p2.stdin.writable) p2.stdin.write(c);
            }
            initialChunks.length = 0;
            attachControlledFeeder(uRes, p2);
            lockedIn = true;
            startVodPacing();
          }
        } else {
          initialChunks.length = 0;
          try { sess.destroyUpstream(); } catch (_) {}
          sess.destroyUpstream = openUpstreamStream(targetUrl, {}, (err2, _uReq2, uRes2) => {
            if (sess.cleaned || err2 || !uRes2 || uRes2.statusCode >= 400) {
              return finishError(502, 'Error al reabrir stream en modo compatible');
            }
            sess.uRes = uRes2;
            const p2 = startProc(nextTranscode, nextNoAudio, true, useDeepProbe);
            if (p2) {
              attachControlledFeeder(uRes2, p2);
              lockedIn = true;
              startVodPacing();
            }
          });
        }
      };

      const startProc = (transcodeVideo, disableAudio, isFallback = false, useDeepProbe = false) => {
        if (sess.cleaned) return null;
        const args = buildHlsArgs(transcodeVideo, disableAudio, false, useDeepProbe);
        const child = spawn(ffmpegPath, args, { stdio: ['pipe', 'ignore', 'pipe'] });
        child.stdin.on('error', () => {});
        sess.proc = child;
        sess.finalTranscode = transcodeVideo;

        let stderrBuf = '';
        let checked = false;

        const evaluateHandoff = (fromClose = false) => {
          if (sess.cleaned || isFallback || switched || checked) return;
          if (!fromClose && !(
            stderrBuf.includes('Stream mapping:') ||
            stderrBuf.includes('Output #0') ||
            stderrBuf.includes('not supported by the bitstream filter') ||
            stderrBuf.includes('Error initializing filters') ||
            stderrBuf.includes('Invalid data found')
          )) {
            return;
          }
          checked = true;

          const parsedInfo = parseFfmpegStderrTracks(stderrBuf);
          if (parsedInfo.ok && (!isLiveTarget || parsedInfo.hasValidAudio)) {
            mediaTracksCache.set(targetUrl, parsedInfo);
          }

          const bestAudioIdx = resolveValidAudioTrackIndex(parsedInfo.audioTracks, effectiveAudioTrack);
          const needAudioSwitch = parsedInfo.hasValidAudio && bestAudioIdx !== effectiveAudioTrack;
          if (needAudioSwitch) {
            effectiveAudioTrack = bestAudioIdx;
          }

          const needV = !parsedInfo.videoCodec ||
            parsedInfo.videoCodec !== 'h264' ||
            parsedInfo.is10Bit ||
            parsedInfo.videoWidth > 1920 ||
            stderrBuf.includes('not supported by the bitstream filter');
          const declaredAudioButUnprobed = !fromClose && parsedInfo.audioTracks.length > 0 && !parsedInfo.hasValidAudio;
          const needNoA = parsedInfo.audioTracks.length === 0 || (fromClose && !parsedInfo.hasValidAudio);
          const forceLiveIdrTranscode = isLiveTarget && (declaredAudioButUnprobed || needNoA);

          if ((needV && !transcodeVideo) || declaredAudioButUnprobed || needAudioSwitch || (needNoA && !disableAudio) || (forceLiveIdrTranscode && !transcodeVideo) || fromClose) {
            triggerFallbackProc(
              Boolean(needV || forceLiveIdrTranscode || fromClose || transcodeVideo),
              declaredAudioButUnprobed ? false : Boolean(needNoA || disableAudio),
              declaredAudioButUnprobed
            );
          } else {
            lockStreamToProc(child);
          }
        };

        child.stderr.on('data', (chunk) => {
          if (sess.cleaned || isFallback || switched) return;
          if (stderrBuf.length < 24576) {
            stderrBuf += chunk.toString();
          }
          evaluateHandoff(false);
        });

        child.on('error', () => {
          if (!isFallback && !switched && !sess.cleaned) {
            return evaluateHandoff(true);
          }
        });

        child.on('close', () => {
          if (!isFallback && !switched && !sess.cleaned) {
            return evaluateHandoff(true);
          }
        });

        return child;
      };

      const onInitialData = (chunk) => {
        if (sess.cleaned || lockedIn || switched) return;
        if (initialBytes < MAX_INITIAL_BYTES) {
          initialChunks.push(chunk);
          initialBytes += chunk.length;
        }
        if (sess.proc && sess.proc.stdin.writable) {
          sess.proc.stdin.write(chunk);
        }
      };

      const p1 = startProc(currentTranscode, currentNoAudio, currentTranscode && currentNoAudio);
      if (currentTranscode && currentNoAudio && p1) {
        lockedIn = true;
        attachControlledFeeder(uRes, p1);
        startVodPacing();
      } else {
        uRes.on('data', onInitialData);
      }

      if (!currentTranscode) {
        sess.gopTimer = setTimeout(() => {
          if (sess.cleaned || responded || switched || currentTranscode) return;
          if (!listReadyHlsSegments(dir, m3u8Path)) {
            const existingMeta = mediaTracksCache.get(targetUrl);
            if (existingMeta && existingMeta.ok) {
              existingMeta.forceTranscode = true;
            }
            triggerFallbackProc(true, currentNoAudio);
          }
        }, 4000);
      }

      uRes.on('end', () => {
        if (!lockedIn && sess.proc && sess.proc.stdin.writable) {
          try { sess.proc.stdin.end(); } catch (_) {}
        }
      });

      pollTimer = setInterval(() => {
        if (sess.cleaned || responded) return;
        if (lockedIn && listReadyHlsSegments(dir, m3u8Path)) {
          initialChunks.length = 0;
          finishSuccess();
        }
      }, 60);

      timeoutTimer = setTimeout(() => {
        if (!responded) {
          finishError(502, 'Tiempo de espera agotado al preparar segmentos HLS');
        }
      }, 16000);
    });
    return;
  }

  // Modo seek (startSec > 0)
  sess.isSeekMode = true;
  let seekRetried = false;

  const launchSeekProc = (useTranscode) => {
    if (sess.cleaned) return;
    sess.finalTranscode = useTranscode;
    const seekProc = spawn(ffmpegPath, buildHlsArgs(useTranscode, initialDisableAudio, true), {
      stdio: ['ignore', 'ignore', 'pipe']
    });
    sess.proc = seekProc;
    lockedIn = true;

    let seekStderr = '';
    let seekParsed = false;
    seekProc.stderr.on('data', (chunk) => {
      if (seekParsed) return;
      seekStderr += chunk.toString();
      if (seekStderr.includes('Output #0') || seekStderr.includes('Stream mapping:') || seekStderr.length > 16384) {
        seekParsed = true;
        const parsedInfo = parseFfmpegStderrTracks(seekStderr);
        if (parsedInfo.ok) {
          const prevMeta = mediaTracksCache.get(targetUrl);
          if (prevMeta && prevMeta.forceTranscode) parsedInfo.forceTranscode = true;
          mediaTracksCache.set(targetUrl, parsedInfo);
        }
      }
    });

    seekProc.on('close', () => {
      if (sess.cleaned || responded || sess.proc !== seekProc) return;
      if (!listReadyHlsSegments(dir, m3u8Path)) {
        if (!useTranscode && !seekRetried) {
          seekRetried = true;
          try {
            for (const f of fs.readdirSync(dir)) {
              fs.rmSync(path.join(dir, f), { force: true });
            }
          } catch (_) {}
          launchSeekProc(true);
        } else {
          finishError(502, 'No se pudo adelantar el flujo HLS');
        }
      }
    });
  };

  launchSeekProc(initialTranscodeVideo);
  startVodPacing();

  if (!initialTranscodeVideo) {
    sess.gopTimer = setTimeout(() => {
      if (sess.cleaned || responded || seekRetried) return;
      if (!listReadyHlsSegments(dir, m3u8Path)) {
        seekRetried = true;
        if (sess.proc && !sess.proc.killed) {
          try { sess.proc.kill('SIGKILL'); } catch (_) {}
        }
        try {
          for (const f of fs.readdirSync(dir)) {
            fs.rmSync(path.join(dir, f), { force: true });
          }
        } catch (_) {}
        launchSeekProc(true);
      }
    }, 3200);
  }

  pollTimer = setInterval(() => {
    if (sess.cleaned || responded) return;
    if (listReadyHlsSegments(dir, m3u8Path)) {
      finishSuccess();
    }
  }, 60);

  timeoutTimer = setTimeout(() => {
    if (!responded) {
      finishError(502, 'Tiempo de espera agotado al adelantar flujo HLS');
    }
  }, 14000);
});

app.get('/api/hls/stop', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const sessionId = (req.query.sessionId || '').toString().trim();
  const deviceId = (req.query.deviceId || '').toString().trim();
  const playId = (req.query.playId || '').toString().trim();
  if (sessionId && /^[a-zA-Z0-9_-]+$/.test(sessionId)) {
    destroyHlsSession(sessionId);
  } else if (deviceId) {
    stopDeviceStreams(deviceId, playId);
  }
  return res.status(200).json({ ok: true });
});

app.get('/api/hls/:sessionId/:file', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');

  const sessionId = (req.params.sessionId || '').toString().trim();
  const file = path.basename((req.params.file || '').toString().trim());
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionId)) {
    return res.status(400).type('text/plain').send('Sesión inválida');
  }
  if (file !== 'index.m3u8' && !/^seg_\d+\.ts$/.test(file)) {
    return res.status(400).type('text/plain').send('Archivo HLS inválido');
  }

  const sess = hlsSessions.get(sessionId);
  if (!sess || sess.cleaned) {
    return res.status(404).type('text/plain').send('Sesión expirada');
  }

  sess.lastAccessAt = Date.now();
  if (file.startsWith('seg_')) {
    const segNum = parseInt(file.replace(/\D+/g, ''), 10);
    if (!Number.isNaN(segNum) && segNum > sess.lastRequestedSeg) {
      sess.lastRequestedSeg = segNum;
      if (!sess.isLive && (sess.latestWrittenSeg - sess.lastRequestedSeg < 14)) {
        sess.bytesInWindow = 0;
        if (sess.isSeekMode && sess.pausedByPacing) {
          sess.pausedByPacing = false;
          if (process.platform !== 'win32' && sess.proc && !sess.proc.killed) {
            try { sess.proc.kill('SIGCONT'); } catch (_) {}
          }
        } else {
          sess.pausedByPacing = false;
          if (sess.uRes && !sess.stdinBackpressure) {
            sess.uRes.resume();
          }
        }
      }
    }
  }

  const fp = path.join(sess.dir, file);
  if (!fs.existsSync(fp)) {
    return res.status(404).type('text/plain').send('Segmento no encontrado');
  }

  let stat;
  try {
    stat = fs.statSync(fp);
  } catch (_) {
    return res.status(404).type('text/plain').send('Segmento no disponible');
  }

  const contentType = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
  res.writeHead(200, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0'
  });

  const rs = fs.createReadStream(fp);
  rs.on('error', () => {
    try { res.end(); } catch (_) {}
  });
  rs.pipe(res);
});

// Bloquear panel legado inseguro en public/
app.get('/panel-control-privado-xyz.html', (_req, res) => {
  res.status(404).type('text/plain').send('Not Found');
});

app.get('/sitemap.xml', (_req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(PUBLIC_DIR, 'sitemap.xml'));
});

app.get('/robots.txt', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(PUBLIC_DIR, 'robots.txt'));
});

app.get('/llms.txt', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(PUBLIC_DIR, 'llms.txt'));
});

app.get('/.well-known/mcp/server-card.json', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(PUBLIC_DIR, '.well-known', 'mcp', 'server-card.json'));
});

const MCP_SERVER_INFO = {
  name: 'full-premium-tvgo',
  title: 'Full Premium TvGo',
  version: `${SERVER_APP_VERSION}.0`
};

const MCP_TOOLS = [
  {
    name: 'get_platform_info',
    description: 'Devuelve información oficial sobre Full Premium TvGo, plataformas compatibles, canales de soporte y enlaces institucionales.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'check_device_status',
    description: 'Consulta el estado público de activación y configuración de una pantalla Full Premium TvGo mediante su deviceId (por ejemplo TVGO-XXXX-XXXX).',
    inputSchema: {
      type: 'object',
      properties: {
        deviceId: { type: 'string', description: 'Identificador único de la pantalla, por ejemplo TVGO-X803-UNGO.' }
      },
      required: ['deviceId'],
      additionalProperties: false
    }
  },
  {
    name: 'get_support_contact',
    description: 'Obtiene los canales oficiales de soporte técnico, activación de licencias y Portal de Gestión de Full Premium TvGo.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

function executeMcpTool(name, args) {
  if (name === 'get_platform_info') {
    return {
      name: 'Full Premium TvGo',
      alternateName: 'TVGOPLAY',
      description: 'Plataforma reproductora OTT para Smart TV, móvil y web con canales en vivo, películas y series bajo demanda.',
      supportedPlatforms: ['Samsung Tizen Smart TV', 'Web', 'Android', 'iOS'],
      urls: {
        home: 'https://app.fullpremiumtvcl.com/',
        portal: 'https://app.fullpremiumtvcl.com/client.html',
        about: 'https://app.fullpremiumtvcl.com/about',
        contact: 'https://app.fullpremiumtvcl.com/contact',
        terms: 'https://app.fullpremiumtvcl.com/terms',
        privacy: 'https://app.fullpremiumtvcl.com/privacy',
        llms: 'https://app.fullpremiumtvcl.com/llms.txt'
      },
      support: { whatsapp: '+56979429123', email: 'activaciones@app.fullpremiumtvcl.com' }
    };
  }
  if (name === 'get_support_contact') {
    return {
      whatsapp: '+56 9 7942 9123',
      whatsappUrl: 'https://wa.me/56979429123',
      email: 'activaciones@app.fullpremiumtvcl.com',
      portalUrl: 'https://app.fullpremiumtvcl.com/client.html',
      contactPageUrl: 'https://app.fullpremiumtvcl.com/contact',
      language: 'es'
    };
  }
  if (name === 'check_device_status') {
    const id = args && args.deviceId ? String(args.deviceId).trim().toUpperCase() : '';
    if (!id || id.length < 4 || id.length > 64) {
      return { ok: false, error: 'deviceId inválido' };
    }
    const db = loadDb();
    const device = db.devices && db.devices[id];
    if (!device) {
      return { ok: false, deviceId: id, error: 'Dispositivo no encontrado' };
    }
    const acc = computeAccess(device, db.settings) || {};
    return {
      ok: true,
      deviceId: device.deviceId,
      serverVersion: SERVER_APP_VERSION,
      hasPlaylist: Boolean(device.playlist),
      accessStatus: acc.status || null,
      daysLeft: typeof acc.daysLeft === 'number' ? acc.daysLeft : null
    };
  }
  return null;
}

app.options('/mcp', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');
  return res.status(204).end();
});

app.get('/mcp', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  return res.status(200).json({
    serverInfo: MCP_SERVER_INFO,
    protocolVersion: '2025-06-18',
    transport: 'streamable-http',
    serverCard: 'https://app.fullpremiumtvcl.com/.well-known/mcp/server-card.json',
    instructions: 'Envía solicitudes JSON-RPC 2.0 mediante POST /mcp.'
  });
});

app.post('/mcp', deviceSyncLimiter, (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = Object.prototype.hasOwnProperty.call(body, 'id') ? body.id : null;
  const method = typeof body.method === 'string' ? body.method : '';
  const params = body.params && typeof body.params === 'object' ? body.params : {};

  if (method === 'initialize') {
    return res.status(200).json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO
      }
    });
  }
  if (method === 'notifications/initialized') {
    return res.status(202).end();
  }
  if (method === 'ping') {
    return res.status(200).json({ jsonrpc: '2.0', id, result: {} });
  }
  if (method === 'tools/list') {
    return res.status(200).json({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
  }
  if (method === 'tools/call') {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    const output = executeMcpTool(toolName, args);
    if (!output) {
      return res.status(200).json({
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` }
      });
    }
    return res.status(200).json({
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: JSON.stringify(output) }] }
    });
  }
  return res.status(200).json({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  });
});

// 10. ARCHIVOS ESTÁTICOS (SIN CACHÉ EN HTML/SW PARA ACTUALIZACIÓN INMEDIATA EN SMART TV)
app.use((req, res, next) => {
  if (req.path === '/' || req.path.endsWith('.html') || req.path === '/sw.js' || req.path === '/app.bundle.js' || req.path === '/app.css') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

const HOME_MARKDOWN = [
  '# Full Premium TvGo — Plataforma OTT',
  '',
  'Full Premium TvGo es la plataforma OTT oficial para Smart TV, móvil y web con canales de TV en vivo, películas y series bajo demanda.',
  '',
  '- Sitio web: https://app.fullpremiumtvcl.com/',
  '- Portal de gestión: https://app.fullpremiumtvcl.com/client.html',
  '- Soporte: +56 9 7942 9123 | activaciones@app.fullpremiumtvcl.com',
  '',
  '## Contenido disponible',
  '',
  '- TV en vivo con guía de programación (EPG) y control parental.',
  '- Catálogo de películas y series bajo demanda con reanudación de reproducción y selección de audio.',
  '- Favoritos e historial sincronizados por dispositivo.',
  '',
  '## Plataformas compatibles',
  '',
  'Samsung Tizen Smart TV, navegadores web modernos, Android e iOS.',
  '',
  '## Gestión de dispositivos',
  '',
  'Para activar pantallas, gestionar licencias anuales o asignar listas de reproducción, ingresa al [Portal de Gestión](https://app.fullpremiumtvcl.com/client.html) con el ID y PIN de tu dispositivo.',
  '',
  '## Información y enlaces legales',
  '',
  '- [Acerca de](https://app.fullpremiumtvcl.com/about)',
  '- [Contacto](https://app.fullpremiumtvcl.com/contact)',
  '- [Términos y Condiciones](https://app.fullpremiumtvcl.com/terms)',
  '- [Política de Privacidad](https://app.fullpremiumtvcl.com/privacy)',
  ''
].join('\n');

const CLIENT_MARKDOWN = [
  '# Portal de Gestión — Full Premium TvGo',
  '',
  'Portal oficial para activar dispositivos, consultar licencias y administrar listas de reproducción en Full Premium TvGo.',
  '',
  '- URL: https://app.fullpremiumtvcl.com/client.html',
  '- Aplicación principal: https://app.fullpremiumtvcl.com/',
  '- Soporte: +56 9 7942 9123 | activaciones@app.fullpremiumtvcl.com',
  '',
  '## Acceso de clientes y administradores',
  '',
  '- Clientes: ingresa con el ID de pantalla y el PIN fijo mostrados en tu TV para asignar listas o activar tu licencia.',
  '- Administradores: gestiona dispositivos, vigencias, listas y mensajes internos.',
  '',
  '> Atención: Full Premium TvGo es un reproductor de vídeo y no ofrece canales ni contenido protegido; cada usuario ingresa sus propias listas o credenciales autorizadas.',
  ''
].join('\n');

function wantsMarkdown(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const accept = String(req.headers.accept || '').toLowerCase();
  if (!accept.includes('text/markdown')) return false;
  const getQ = (mime) => {
    const m = accept.match(new RegExp(mime.replace('/', '\\/') + '(?:\\s*;[^,]*)?'));
    if (!m) return -1;
    const qm = m[0].match(/;\s*q\s*=\s*([0-9.]+)/);
    return qm ? parseFloat(qm[1]) : 1;
  };
  const mdQ = getQ('text/markdown');
  const htmlQ = getQ('text/html');
  return mdQ > 0 && mdQ >= htmlQ;
}

app.use((req, res, next) => {
  if (req.path === '/' || req.path === '/index.html' || req.path === '/client.html') {
    res.vary('Accept');
    res.setHeader('Origin-Agent-Cluster', '?1');
    if (req.path === '/' || req.path === '/index.html') {
      res.setHeader(
        'Link',
        '<https://app.fullpremiumtvcl.com/llms.txt>; rel="describedby"; type="text/plain", ' +
        '<https://app.fullpremiumtvcl.com/>; rel="alternate"; type="text/markdown", ' +
        '<https://app.fullpremiumtvcl.com/sitemap.xml>; rel="sitemap"; type="application/xml"'
      );
    } else {
      res.setHeader(
        'Link',
        '<https://app.fullpremiumtvcl.com/llms.txt>; rel="describedby"; type="text/plain", ' +
        '<https://app.fullpremiumtvcl.com/client.html>; rel="alternate"; type="text/markdown"'
      );
    }
    if (wantsMarkdown(req)) {
      const body = req.path === '/client.html' ? CLIENT_MARKDOWN : HOME_MARKDOWN;
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      return res.status(200).send(body);
    }
  }
  next();
});

const PAGES_DIR = path.join(__dirname, 'pages');

const STATIC_PAGE_MARKDOWN = {
  about: [
    '# Acerca de Full Premium TvGo',
    '',
    'Full Premium TvGo (TVGOPLAY) es una aplicación reproductora OTT para televisores Smart TV Samsung Tizen, navegadores web modernos, Android e iOS.',
    '',
    '- Sitio web: https://app.fullpremiumtvcl.com/',
    '- Portal de gestión: https://app.fullpremiumtvcl.com/client.html',
    '- Contacto: https://app.fullpremiumtvcl.com/contact',
    '',
    '## Capacidades de la plataforma',
    '',
    '- TV en vivo con guía EPG, categorías y búsqueda instantánea.',
    '- Cine y series bajo demanda con avance rápido, reproducción continua y reanudación desde el último minuto visto.',
    '- Favoritos sincronizados, control parental por PIN y selección de audio preferido.',
    '- Activación y administración remota por ID de pantalla y PIN fijo.',
    '',
    '> Naturaleza del servicio: Full Premium TvGo es exclusivamente un reproductor de vídeo y no aloja ni vende canales, películas ni suscripciones de terceros.',
    ''
  ].join('\n'),
  contact: [
    '# Contacto y Soporte Técnico — Full Premium TvGo',
    '',
    'Canales oficiales de atención en español para activaciones, soporte técnico y consultas sobre dispositivos.',
    '',
    '- WhatsApp: +56 9 7942 9123 (https://wa.me/56979429123)',
    '- Correo electrónico: activaciones@app.fullpremiumtvcl.com',
    '- Portal de Gestión: https://app.fullpremiumtvcl.com/client.html',
    '- Cobertura: Chile y Latinoamérica',
    ''
  ].join('\n'),
  terms: [
    '# Términos y Condiciones — Full Premium TvGo',
    '',
    'Última actualización: 14 de diciembre de 2026.',
    '',
    '1. Full Premium TvGo es un software reproductor de medios y no suministra ni aloja señales de TV o contenido protegido.',
    '2. Cada usuario es responsable de las listas M3U, credenciales Xtream o enlaces autorizados que cargue desde el Portal de Gestión.',
    '3. La aplicación incluye prueba técnica inicial y licencia anual vinculada al ID de pantalla.',
    '4. Consultas legales o de uso: activaciones@app.fullpremiumtvcl.com (https://app.fullpremiumtvcl.com/contact).',
    ''
  ].join('\n'),
  privacy: [
    '# Política de Privacidad — Full Premium TvGo',
    '',
    'Última actualización: 14 de diciembre de 2026.',
    '',
    '- Datos operativos almacenados: ID de pantalla, PIN fijo, preferencias de usuario (favoritos, progreso de reproducción, audio preferido, control parental) y metadatos técnicos de conexión para soporte y seguridad.',
    '- Finalidad: habilitar la sincronización de preferencias, carga remota de listas y verificación de licencia. No vendemos ni cedemos datos a terceros.',
    '- Solicitudes de acceso o eliminación: activaciones@app.fullpremiumtvcl.com.',
    ''
  ].join('\n')
};

for (const slug of ['about', 'contact', 'terms', 'privacy']) {
  app.get('/' + slug, (req, res) => {
    res.vary('Accept');
    res.setHeader('Origin-Agent-Cluster', '?1');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader(
      'Link',
      '<https://app.fullpremiumtvcl.com/llms.txt>; rel="describedby"; type="text/plain", ' +
      `<https://app.fullpremiumtvcl.com/${slug}>; rel="alternate"; type="text/markdown"`
    );
    if (wantsMarkdown(req)) {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      return res.status(200).send(STATIC_PAGE_MARKDOWN[slug]);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.sendFile(path.join(PAGES_DIR, slug + '.html'));
  });
}

app.use(express.static(PUBLIC_DIR, { index: 'index.html', etag: false, lastModified: false }));

app.use((req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not Found' });
  }
  res.status(404).type('text/html; charset=utf-8').send(
    '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />' +
    '<meta name="robots" content="noindex" />' +
    '<title>404 — Página no encontrada | Full Premium TvGo</title>' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#060811;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}main{max-width:460px}h1{font-size:3rem;margin:0 0 8px;color:#38bdf8}p{color:#94a3b8;line-height:1.5;margin:0 0 20px}a{display:inline-block;padding:10px 20px;border-radius:8px;background:#0284c7;color:#fff;text-decoration:none;font-weight:600}</style>' +
    '</head><body><main><h1>404</h1><p>La página solicitada no existe en Full Premium TvGo.</p><a href="/">Volver al inicio</a></main></body></html>'
  );
});

async function prewarmActiveDeviceCatalogs() {
  try {
    const db = loadDb();
    const devices = Object.values(db.devices || {});
    const seenBases = new Set();
    for (const dev of devices) {
      const pl = dev && dev.playlist;
      if (!pl) continue;
      let host = pl.host || '';
      let user = pl.username || '';
      let pass = pl.password || '';
      if (pl.m3uUrl) {
        try {
          const u = new URL(pl.m3uUrl);
          host = u.origin;
          user = u.searchParams.get('username') || user;
          pass = u.searchParams.get('password') || pass;
        } catch (_) {}
      }
      if (!host || !user || !pass) continue;
      const baseApi = `${host.replace(/\/+$/, '')}/player_api.php?username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}`;
      if (seenBases.has(baseApi)) continue;
      seenBases.add(baseApi);

      const actions = ['get_live_categories', 'get_vod_categories', 'get_series_categories', 'get_live_streams', 'get_series', 'get_vod_streams'];
      for (const act of actions) {
        const targetUrl = `${baseApi}&action=${act}`;
        const cached = apiResponseCache.get(targetUrl);
        if (cached && (Date.now() - cached.cachedAt) < (API_CACHE_TTL_MS - 15 * 60 * 1000)) continue;
        try {
          const entry = await fetchUpstreamBuffer(targetUrl);
          if (entry && entry.rawBuf && entry.rawBuf.length > 2) {
            apiResponseCache.set(targetUrl, entry);
          }
        } catch (_) {}
      }
    }
  } catch (_) {}
}

app.listen(PORT, () => {
  console.log(`[FULL PREMIUM TVGO] Servidor v${SERVER_APP_VERSION} activo en puerto ${PORT}`);
  setTimeout(prewarmActiveDeviceCatalogs, 1500);
  setInterval(prewarmActiveDeviceCatalogs, 25 * 60 * 1000);
});
