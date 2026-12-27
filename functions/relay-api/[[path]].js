// Same-origin HTTPS proxy to the relayer (origin is HTTP-only for now).
// Browser -> https://unnamed.meme/relay-api/* -> http://45.77.170.100/*
// Removes mixed-content blocking without exposing user secrets: payloads
// are ZK proofs + public signals only; note secrets never leave device.
const ORIGIN = 'http://45.77.170.100';
const ALLOWED = new Set(['health', 'relay/trade', 'relay/withdraw']);
export async function onRequest(context) {
  const { request, params } = context;
  const path = (params.path || []).join('/');
  if (!ALLOWED.has(path)) return new Response(JSON.stringify({ ok: false, error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  const init = { method: request.method, headers: { 'content-type': 'application/json' } };
  if (request.method === 'POST') init.body = await request.text();
  try {
    const r = await fetch(`${ORIGIN}/${path}`, init);
    return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: 'relayer unreachable' }), { status: 502, headers: { 'content-type': 'application/json' } });
  }
}
