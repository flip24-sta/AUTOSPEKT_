const site = () => process.env.URL || process.env.DEPLOY_PRIME_URL || 'http://localhost:8888';
// Public (browser) Supabase settings: the same values the site ships in public-config.js, so login checks work even before they are set in Netlify.
const PUBLIC_SUPABASE_URL = 'https://zeacldcjtgqrklyzyryk.supabase.co';
const PUBLIC_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InplYWNsZGNqdGdxcmtseXp5cnlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyMTIwNTMsImV4cCI6MjExMDc4ODA1M30.RUOUAGJFiXbUbXJdrok2moPdxzPCzJ3__F2ZPri4R7s';
export const supabaseUrl = () => process.env.SUPABASE_URL || PUBLIC_SUPABASE_URL;

export function json(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, body: JSON.stringify(body) };
}

export function methodNotAllowed(allowed) {
  return { statusCode: 405, headers: { Allow: allowed.join(', '), 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Method not allowed' }) };
}

export function readBody(event) {
  try { return JSON.parse(event.body || '{}'); }
  catch { throw Object.assign(new Error('Neplatné JSON telo požiadavky.'), { statusCode: 400 }); }
}

export async function getUser(event) {
  const token = event.headers?.authorization?.replace(/^Bearer\s+/i, '');
  const url = supabaseUrl();
  const key = process.env.SUPABASE_ANON_KEY || PUBLIC_SUPABASE_ANON_KEY;
  if (!token) throw Object.assign(new Error('Na pokračovanie sa prihlás.'), { statusCode: 401 });
  const response = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, authorization: `Bearer ${token}` } });
  if (!response.ok) throw Object.assign(new Error('Prihlásenie vypršalo. Prihlás sa znova.'), { statusCode: 401 });
  return response.json();
}

export async function db(path, { method = 'GET', body, prefer } = {}) {
  const url = supabaseUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) { console.error('SUPABASE_SERVICE_ROLE_KEY is not set'); throw Object.assign(new Error('Služba je dočasne nedostupná.'), { statusCode: 503 }); }
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) { console.error('Supabase', response.status, text.slice(0, 500)); throw Object.assign(new Error('Služba je dočasne nedostupná.'), { statusCode: 502 }); }
  return text ? JSON.parse(text) : null;
}

export function userError(error) {
  console.error(error);
  return json(error.statusCode || 500, { error: error.statusCode ? error.message : 'Požiadavku sa nepodarilo spracovať.' });
}

export const siteUrl = site;
