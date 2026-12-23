// Cloudflare Pages advanced mode (zip direct-upload does NOT compile
// functions/, so proxies ship as _worker.js at the root).
// _routes.json limits this worker to /relay-api/* and /crosschain/*;
// everything else is served as static assets without invoking it.
//
// /relay-api/* -> https://relay.unnamed.meme/* legacy same-origin proxy
// (kept for old cached clients; new frontend calls the relay subdomain
// directly). Bare-IP upstream returned Cloudflare 403/1003 — never use it.
// /crosschain/quote|status -> Relay API. Forces the UNNAMED 1% app fee
// to the deploy wallet and only allows native coins between BSC and
// Ethereum / Robinhood Chain / Base / X Layer / Solana.
// If the RELAY_API_KEY secret is set in Cloudflare Pages settings it is
// attached server-side here and never reaches the browser.
const ORIGIN = 'https://relay.unnamed.meme';
const ALLOWED = new Set(['health', 'relay/trade', 'relay/withdraw']);
const FEE_RECIPIENT = '0x55340a4187456BAE03Eb1BF5e851845e04BBFDa6';
const NATIVE = '0x0000000000000000000000000000000000000000';
const SOL_NATIVE = '11111111111111111111111111111111';
const BSC = 56;
// chainId -> native decimals (Solana uses Relay's chain id)
const CROSS_CHAINS = new Map([[1, 18], [4663, 18], [8453, 18], [196, 18], [792703809, 9]]);

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

async function crosschain(request, env, url) {
  if (url.pathname === '/crosschain/quote') {
    if (request.method !== 'POST') return json({ message: 'method not allowed' }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ message: 'bad json' }, 400); }
    const inbound = CROSS_CHAINS.has(body.originChainId) && body.destinationChainId === BSC;
    const outbound = body.originChainId === BSC && CROSS_CHAINS.has(body.destinationChainId);
    if (!inbound && !outbound)
      return json({ message: 'Only Ethereum/Robinhood/Base/X Layer/Solana <-> BSC is supported.' }, 400);
    const evmAddr = /^0x[0-9a-fA-F]{40}$/;
    const solAddr = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
    const addrOk = (chainId, a) =>
      chainId === 792703809 ? solAddr.test(a || '') : evmAddr.test(a || '');
    if (!addrOk(body.originChainId, body.user) || !addrOk(body.destinationChainId, body.recipient))
      return json({ message: 'Invalid address.' }, 400);
    let amount;
    try { amount = BigInt(body.amount || '0'); } catch { return json({ message: 'Invalid amount.' }, 400); }
    const originDecimals = inbound ? CROSS_CHAINS.get(body.originChainId) : 18;
    if (amount <= 0n || amount > 10n * 10n ** BigInt(originDecimals))
      return json({ message: 'Amount out of range.' }, 400);
    const upstream = {
      user: body.user,
      recipient: body.recipient,
      originChainId: body.originChainId,
      destinationChainId: body.destinationChainId,
      originCurrency: body.originChainId === 792703809 ? SOL_NATIVE : NATIVE,
      destinationCurrency: body.destinationChainId === 792703809 ? SOL_NATIVE : NATIVE,
      amount: amount.toString(),
      tradeType: 'EXACT_INPUT',
      appFees: [{ recipient: FEE_RECIPIENT, fee: '100' }],
    };
    const headers = { 'content-type': 'application/json' };
    if (env.RELAY_API_KEY) headers['x-api-key'] = env.RELAY_API_KEY;
    try {
      const r = await fetch('https://api.relay.link/quote/v2', {
        method: 'POST', headers, body: JSON.stringify(upstream),
      });
      return new Response(await r.text(), {
        status: r.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    } catch {
      return json({ message: 'Relay unreachable' }, 502);
    }
  }
  if (url.pathname === '/crosschain/status') {
    if (request.method !== 'GET') return json({ message: 'method not allowed' }, 405);
    const requestId = url.searchParams.get('requestId') || '';
    if (!/^0x[0-9a-fA-F]{64}$/.test(requestId)) return json({ message: 'Invalid requestId.' }, 400);
    try {
      const r = await fetch(`https://api.relay.link/intents/status/v3?requestId=${requestId}`);
      return new Response(await r.text(), {
        status: r.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    } catch {
      return json({ status: 'unknown' }, 502);
    }
  }
  return json({ message: 'not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/crosschain/')) return crosschain(request, env, url);
    if (!url.pathname.startsWith('/relay-api/')) {
      return env.ASSETS.fetch(request);
    }
    const path = url.pathname.slice('/relay-api/'.length).replace(/\/+$/, '');
    if (!ALLOWED.has(path)) return json({ ok: false, error: 'not found' }, 404);
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json({ ok: false, error: 'method not allowed' }, 405);
    }
    const init = { method: request.method, headers: { 'content-type': 'application/json' } };
    if (request.method === 'POST') init.body = await request.text();
    try {
      const r = await fetch(`${ORIGIN}/${path}`, init);
      return new Response(await r.text(), {
        status: r.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    } catch (e) {
      return json({ ok: false, error: 'relayer unreachable' }, 502);
    }
  },
};
