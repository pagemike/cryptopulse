/* OPTIONAL – nur nötig, falls der Browser direkte Aufrufe an die Bitpanda-API per CORS blockiert.
   Cloudflare Worker: leitet ausschließlich GET-Anfragen an api.public.bitpanda.com weiter.
   - Der API-Schlüssel wird NICHT gespeichert, sondern nur aus dem Header x-api-key durchgereicht.
   - ALLOWED_ORIGIN auf die eigene App-Adresse setzen (z. B. https://<name>.github.io).
   Hinweis: Der Schlüssel läuft dabei technisch über Cloudflare – nur mit Lese-Scope ("balance") verwenden. */
const UPSTREAM = 'https://api.public.bitpanda.com';
const ALLOWED_ORIGIN = 'https://DEIN-NAME.github.io';
const ALLOWED_PATHS = [/^\/portfolio\//, /^\/assets/, /^\/currencies/];

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'x-api-key, accept',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin'
  };
}

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (origin !== ALLOWED_ORIGIN) return new Response('Forbidden origin', { status: 403 });
    if (req.method !== 'GET') return new Response('Only GET', { status: 405, headers: cors(origin) });
    const url = new URL(req.url);
    if (!ALLOWED_PATHS.some(rx => rx.test(url.pathname))) return new Response('Path not allowed', { status: 403, headers: cors(origin) });
    const key = req.headers.get('x-api-key');
    if (!key) return new Response('Missing x-api-key', { status: 400, headers: cors(origin) });
    const up = await fetch(UPSTREAM + url.pathname + url.search, { headers: { 'x-api-key': key, 'Accept': 'application/json' } });
    const h = new Headers(cors(origin)); h.set('Content-Type', up.headers.get('Content-Type') || 'application/json');
    return new Response(up.body, { status: up.status, headers: h });
  }
};
