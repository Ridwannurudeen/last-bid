import assert from 'node:assert/strict';

const origin = new URL(process.argv[2] ?? 'http://localhost:3000');
if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) {
  throw new Error('Run this against a local, unconfigured Last Bid server.');
}
const opts = {
  Origin: 'https://example.org',
  'Access-Control-Request-Headers': 'content-type,x-accept-action-version,x-accept-blockchain-ids'
};
const cors = r => assert.equal(r.headers.get('access-control-allow-origin'), '*', r.url);
const get = await fetch(new URL('/actions.json', origin), {headers: opts});
assert.equal(get.status, 200);
cors(get);
assert.deepEqual(await get.json(), {rules:[{pathPattern:'/api/actions/sell',apiPath:'/api/actions/sell'}]});
const preflight = await fetch(new URL('/actions.json', origin), {
  method: 'OPTIONS',headers: {...opts, 'Access-Control-Request-Method': 'GET'}
});
assert.equal(preflight.status, 204);
cors(preflight);

for (const [query, chain] of [
  ['?cluster=devnet', 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'],
  ['', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp']
]) {
  const url = new URL('/api/actions/sell' + query, origin);
  for (const [method, status] of [['OPTIONS', 204], ['GET', 200], ['POST', 400]]) {
    const headers = {...opts};
    if (method === 'OPTIONS') headers['Access-Control-Request-Method'] = 'POST';
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const r = await fetch(url, {method, headers, ...(method === 'POST' ? {body:'{}'} : {})});
    assert.equal(r.status, status, method + ' ' + url);
    cors(r);
    assert.equal(r.headers.get('x-action-version'), '2.4');
    assert.equal(r.headers.get('x-blockchain-ids'), chain);
    assert.match(r.headers.get('access-control-expose-headers'), /X-Blockchain-Ids/i);
    if (method === 'OPTIONS') {
      assert.match(r.headers.get('access-control-allow-methods'), /POST/i);
      assert.match(r.headers.get('access-control-allow-headers'), /X-Accept-Blockchain-Ids/i);
    }
    if (method === 'GET') assert.equal((await r.json()).disabled, true);
    if (method === 'POST') assert.equal((await r.json()).message, 'Enter a valid wallet and mint.');
  }
}
console.log('PASS: 8 local HTTP responses; mapping, CORS, chain IDs, disabled GET and invalid POST. No transaction signed or sent.');
