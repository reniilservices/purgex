/* PurgeX engine: reads PulseChain, prices tokens, tests whether they can be sold.
   No dependencies. Never signs or sends anything. */
(function (root) {
'use strict';
const RPCS = ['https://rpc.pulsechain.com', 'https://pulsechain-rpc.publicnode.com'];
const EXPLORER_API = 'https://api.scan.pulsechain.com/api';
const A = {
  PRGX: '0x352b08bd0d62d49911f1efb9cde9184e332a07d0',
  STAKING: '0x7fab14198ae87e6ad95c785e61f14b68d175317b',
  TREASURY: '0xa3c05e032dc179c7bc801c65f35563c8382cf01a',
  POOL: '0xc76f9b605a929a35f1a6d8b200630e84e27caaeb',
  WPLS: '0xa1077a294dde1b09bb078844df40758a5d0f9a27',
  MULTI: '0xca11bde05977b3631167028862be2a173976ca11',
  DEAD: '0x000000000000000000000000000000000000dead',
  PCOCK: '0xc10a4ed9b4042222d69ff0b374eddd47ed90fc1f', // PulseChain Peacock
  PDAI: '0x6b175474e89094c44da98b954eedeac495271d0f', // Ethereum's DAI contract as copied onto PulseChain
};
const ROUTERS = [
  { id: 'PulseX V1', router: '0x98bf93ebf5c380c0e6ae8e192a7e2ae08edacc02', factory: '0x1715a3e4a142d8b698131108995174f37aeba10d' },
  { id: 'PulseX V2', router: '0x165c3410fc91ef562c50559f7d2289febed552d9', factory: '0x29ea7545def87022badc76323f373ea1e707c523' },
  { id: '9mm V2', router: '0xcc73b59f8d7b7c532703bdfea2808a28a488cf47', factory: '0x3a0fa7884dd93f3cd234bbe2a0958ef04b05e13b', direct: true },
  { id: '9inch V2', router: '0xeb45a3c4aedd0f47f345fb4c8a1802bb5740d725', factory: '0x5b9f077a77db37f3be0a5b5d31baeff4bc5c0bd7', direct: true },
];
// Real, bridged or native assets people usually want to keep.
const CORE = {
  '0xefd766ccb38eaf1dfd701853bfce31359239f305': 'DAI',
  '0x15d38573d2feeb82e7ad5187ab8c1d52810b1f07': 'USDC',
  '0x0cb6f5a34ad42ec934882a05265a7d5f59b51a2f': 'USDT',
  '0x02dcdd04e3f455d838cd1249292c58f3b79e3c3c': 'WETH',
  '0xb17d901469b9208b17d916112988a3fed19b5ca1': 'WBTC',
  '0x2b591e99afe9f32eaa6214f7b7629768c40eeb39': 'HEX',
  '0x95b303987a60c71504d99aa1b13b4da07b0790ab': 'PLSX',
  '0x2fa878ab3f87cc1c9737fc071108f904c0b0c95d': 'INC',
  [A.WPLS]: 'WPLS',
  [A.PDAI]: 'pDAI',
  [A.PCOCK]: 'PCOCK',
  '0xf6f8db0aba00007681f8faf16a0fda1c9b030b11': 'PRVX',
};
// Forked over from Ethereum at launch. Same ticker, not the bridged coin.
const COPIES = {
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC',
  '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT',
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 'WETH',
  '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': 'WBTC',
};
const addrOf = s => Object.keys(CORE).find(k => CORE[k] === s);
const HOPS = ['DAI', 'USDC', 'USDT', 'PLSX', 'HEX', 'INC', 'pDAI'].map(addrOf);

/* ---------- keccak + ABI ---------- */
const M = (1n << 64n) - 1n, RC = [], ROT = [];
(() => {
  let r = 1;
  for (let i = 0; i < 24; i++) { let c = 0n; for (let j = 0; j < 7; j++) { if (r & 1) c |= 1n << BigInt((1 << j) - 1); r = (r << 1) ^ ((r >> 7) * 0x171); } RC.push(c); }
  let x = 1, y = 0; ROT[0] = 0;
  for (let t = 0; t < 24; t++) { ROT[x + 5 * y] = ((t + 1) * (t + 2) / 2) % 64; [x, y] = [y, (2 * x + 3 * y) % 5]; }
})();
const rol = (v, n) => n ? ((v << BigInt(n)) | (v >> BigInt(64 - n))) & M : v;
function keccak(bytes) {
  const s = Array(25).fill(0n), rate = 136, len = Math.floor(bytes.length / rate) * rate + rate;
  const p = new Uint8Array(len); p.set(bytes); p[bytes.length] ^= 1; p[len - 1] ^= 0x80;
  for (let o = 0; o < len; o += rate) {
    for (let i = 0; i < 17; i++) { let w = 0n; for (let b = 7; b >= 0; b--) w = (w << 8n) | BigInt(p[o + i * 8 + b]); s[i] ^= w; }
    for (let n = 0; n < 24; n++) {
      const c = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
      for (let x = 0; x < 5; x++) { const d = c[(x + 4) % 5] ^ rol(c[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= d; }
      const b = [];
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rol(s[x + 5 * y], ROT[x + 5 * y]);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 25; y += 5) s[x + y] = b[x + y] ^ (~b[(x + 1) % 5 + y] & M & b[(x + 2) % 5 + y]);
      s[0] ^= RC[n];
    }
  }
  let h = '';
  for (let i = 0; i < 4; i++) for (let b = 0n; b < 8n; b++) h += ((s[i] >> (8n * b)) & 255n).toString(16).padStart(2, '0');
  return h;
}
const utf = s => new TextEncoder().encode(s);
const unhex = h => Uint8Array.from((h.replace(/^0x/, '').match(/../g) || []).map(x => parseInt(x, 16)));
const w = v => BigInt(v).toString(16).padStart(64, '0');
const topic = s => '0x' + keccak(utf(s));
const selCache = {};
const sel = s => selCache[s] || (selCache[s] = '0x' + keccak(utf(s)).slice(0, 8));
// Handles static words and address[]/uint256[] arguments.
function call(sig, ...args) {
  let head = '', tail = '';
  for (const a of args) {
    if (Array.isArray(a)) { head += w(args.length * 32 + tail.length / 2); tail += w(a.length) + a.map(w).join(''); }
    else head += w(a === true ? 1 : a === false ? 0 : a);
  }
  return sel(sig) + head + tail;
}
const words = h => (h || '').slice(2).match(/.{64}/g) || [];
const num = h => { const x = words(h)[0]; return x ? BigInt('0x' + x) : null; };
const asAddr = h => { const x = words(h)[0]; return x && /^0{24}/.test(x) ? '0x' + x.slice(24) : null; };
function asText(h) {
  try {
    const ws = words(h); if (!ws.length) return '';
    const raw = ws.length === 1 ? ws[0] : h.slice(2 + 128, 2 + 128 + Math.min(Number(BigInt('0x' + ws[1])), 64) * 2);
    return new TextDecoder().decode(unhex(raw)).replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, '').trim();
  } catch { return ''; }
}

/* ---------- network ---------- */
class Reverted extends Error {}
class Offline extends Error {}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function post(body) {
  let last;
  for (let n = 0; n < 5; n++) {
    try {
      const r = await fetch(RPCS[n % 3 === 2 ? 1 : 0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.json();
      last = 'HTTP ' + r.status;
    } catch (e) { last = e.message; }
    await sleep(300 * (n + 1));
  }
  throw new Offline('PulseChain is not answering (' + last + ')');
}
const isRevert = e => e && (e.code === 3 || /revert|out of gas|invalid opcode|gas required|stack|jump|insufficient (funds|balance)/i.test(e.message || ''));
let rid = 1;
async function rpc(method, params = []) {
  const j = await post({ jsonrpc: '2.0', id: rid++, method, params });
  if (j.error) throw isRevert(j.error) ? new Reverted(j.error.message) : new Offline(j.error.message);
  return j.result;
}
// Each result is {ok:true,data} | {ok:false} for a revert | {ok:null} when the network failed.
async function rpcBatch(list, size = 12) {
  const out = Array(list.length), jobs = [];
  for (let i = 0; i < list.length; i += size) jobs.push(i);
  const run = async () => {
    for (let i; (i = jobs.shift()) !== undefined;) {
      const part = list.slice(i, i + size);
      try {
        const res = await post(part.map((p, k) => ({ jsonrpc: '2.0', id: k, method: p[0], params: p[1] })));
        part.forEach((_, k) => { const r = Array.isArray(res) && res.find(x => x.id === k); out[i + k] = !r ? { ok: null } : r.error ? { ok: isRevert(r.error) ? false : null, err: r.error.message } : { ok: true, data: r.result }; });
      } catch { part.forEach((_, k) => out[i + k] = { ok: null }); }
    }
  };
  await Promise.all([run(), run(), run()]);
  return out;
}
const view = (to, data, from) => rpc('eth_call', [from ? { from, to, data } : { to, data }, 'latest']);

function packMulti(calls) {
  let off = calls.length * 32, heads = '', body = '';
  for (const c of calls) {
    const d = c[1].slice(2), pad = d.padEnd(Math.ceil(d.length / 64) * 64, '0');
    heads += w(off);
    const t = w(c[0]) + w(1) + w(96) + w(d.length / 2) + pad;
    body += t; off += t.length / 2;
  }
  return sel('aggregate3((address,bool,bytes)[])') + w(32) + w(calls.length) + heads + body;
}
function unpackMulti(hex) {
  const h = hex.slice(2), at = p => Number(BigInt('0x' + h.substr(p * 2, 64)));
  const base = at(0) + 32, n = at(base - 32), out = [];
  for (let i = 0; i < n; i++) {
    const t = base + at(base + i * 32), d = t + at(t + 32), len = at(d);
    out.push({ ok: at(t) === 1, data: '0x' + h.substr((d + 32) * 2, len * 2) });
  }
  return out;
}
// A hostile token can eat a whole batch's gas, so a failing batch is split until the culprit is alone.
async function multi(calls, size = 90) {
  const go = async part => {
    try { return unpackMulti(await view(A.MULTI, packMulti(part))); }
    catch (e) {
      if (!(e instanceof Reverted)) return part.map(() => ({ ok: null }));
      if (part.length === 1) return [{ ok: false }];
      const m = part.length >> 1;
      return [...await go(part.slice(0, m)), ...await go(part.slice(m))];
    }
  };
  const parts = []; for (let i = 0; i < calls.length; i += size) parts.push(calls.slice(i, i + size));
  const res = Array(parts.length); let k = 0;
  const run = async () => { while (k < parts.length) { const i = k++; res[i] = await go(parts[i]); } };
  await Promise.all([run(), run(), run(), run()]);
  return res.flat();
}

/* ---------- prices ---------- */
const amountsOut = (amt, path) => call('getAmountsOut(uint256,address[])', amt, path);
const lastWord = r => { const x = r.ok && words(r.data); return x && x.length > 2 ? BigInt('0x' + x[x.length - 1]) : 0n; };
async function plsUsd() {
  const amt = 100000n * 10n ** 18n, list = [];
  for (const r of ROUTERS.slice(0, 2)) for (const [s, d] of [['DAI', 18], ['USDC', 6], ['USDT', 6]]) list.push([r.router, amountsOut(amt, [A.WPLS, addrOf(s)]), d]);
  const got = (await multi(list)).map((r, i) => Number(lastWord(r)) / 10 ** list[i][2] / 1e5).filter(x => x > 0).sort((a, b) => a - b);
  return got.length ? got[got.length >> 1] : null;
}
// Best way to turn `amt` of `from` into `to`. unknown=true means we could not ask, which is not "no market".
async function bestRoutes(items) {
  const list = [];
  items.forEach((it, i) => {
    const paths = it.paths || [[it.from, it.to], ...(it.hops || HOPS).filter(h => h !== it.from && h !== it.to).map(h => [it.from, h, it.to])];
    for (const r of ROUTERS) for (const path of r.direct ? paths.slice(0, 1) : paths) list.push({ i, r, path, amt: it.amt });
  });
  const res = await multi(list.map(q => [q.r.router, amountsOut(q.amt, q.path)]));
  const best = items.map(() => ({ out: 0n, unknown: false }));
  res.forEach((r, k) => {
    const q = list[k], b = best[q.i], out = lastWord(r);
    if (r.ok === null) b.unknown = true;
    if (out > b.out) Object.assign(b, { out, router: q.r.router, venue: q.r.id, path: q.path });
  });
  // Price impact: compare with what a sliver of the amount would fetch on the same route.
  const probe = best.map((b, i) => ({ b, small: items[i].amt / 1000n })).filter(p => p.b.router && p.small > 100n);
  const sm = await multi(probe.map(p => [p.b.router, amountsOut(p.small, p.b.path)]));
  probe.forEach((p, k) => { const s = Number(lastWord(sm[k])); if (s > 1000) p.b.impact = Math.max(0, 1 - Number(p.b.out) / (s * 1000)); });
  return best;
}
// Coins on the Swap page. PLS stands for the native coin; routes use WPLS for it.
const SWAP = [['PLS', 18, A.WPLS], ['PRGX', 18, A.PRGX], ['pDAI', 18], ['PCOCK', 18], ['PRVX', 18], ['PLSX', 18], ['HEX', 8], ['INC', 18], ['DAI', 18], ['USDC', 6], ['USDT', 6], ['WETH', 18], ['WBTC', 8]]
  .map(([sym, dec, addr]) => ({ sym, dec, addr: addr || addrOf(sym), native: sym === 'PLS' }));
async function swapRoute(from, to, amt) {
  const mids = [A.WPLS, ...HOPS, ...['PRVX', 'PCOCK', 'WETH', 'WBTC'].map(addrOf)].filter(m => m !== from && m !== to);
  const paths = [[from, to], ...mids.map(m => [from, m, to])];
  // Coins that only trade well against PLS need one more step on the way in or out of PRGX.
  if (from !== A.WPLS && to !== A.WPLS) for (const m of ['PRVX', 'PCOCK'].map(addrOf)) if (m !== from && m !== to) paths.push(to === A.PRGX ? [from, A.WPLS, m, to] : from === A.PRGX ? [from, m, A.WPLS, to] : [from, A.WPLS, m, to]);
  return (await bestRoutes([{ from, to, amt, paths }]))[0];
}
const buyRoute = async (pls, to = A.PRGX) => (await bestRoutes([{ from: A.WPLS, to, amt: pls, hops: to === A.PRGX ? [...HOPS, ...['PRVX', 'PCOCK', 'WETH', 'WBTC'].map(addrOf)] : HOPS }]))[0];

/* ---------- sell test ----------
   Pretend the wallet has approved the router, then try the real sale against live chain state. */
const BASES = [...Array(22).keys(), 50, 51, 52, 53, 101, 102].map(BigInt).concat(0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace01n);
const MAX = (1n << 256n) - 1n;
function allowanceSlots(owner, spender) {
  const h = (a, b) => keccak(unhex(w(a) + w(b)));
  return BASES.flatMap(b => ['0x' + h(spender, '0x' + h(owner, b)), '0x' + h('0x' + h(b, owner), spender)]);
}
const sellData = (amt, min, path, to) => call('swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', amt, min, path, to, Math.floor(Date.now() / 1000) + 1200);
// With the fee contract the same sale goes through it: it takes 1% of the PLS and pays the rest out.
const feesCall = (router, path, amt, min, junk) => call('swap(address,address[],uint256,uint256,bool,uint256)', router, path, amt, min, junk ? 1n : 0n, Math.floor(Date.now() / 1000) + 1200);
const TIERS = [[0.98, 0], [0.9, 0.1], [0.75, 0.25], [0.5, 0.5]];
async function sellTest(owner, toks, via) {
  const slots = {}, seller = t => via || t.route.router;
  for (const r of via ? [via] : ROUTERS.map(x => x.router)) slots[r] = allowanceSlots(owner, r);
  const a = await rpcBatch(toks.map(t => ['eth_call', [{ to: t.address, data: call('allowance(address,address)', owner, seller(t)) }, 'latest',
    { [t.address]: { stateDiff: Object.fromEntries(slots[seller(t)].map((s, i) => [s, '0x' + w(MAX - BigInt(i))])) } }]]), 6);
  const jobs = [];
  toks.forEach((t, i) => {
    const v = a[i].ok ? num(a[i].data) : null;
    if (v === null) { t.sell = 'untested'; return; }
    let over = {};
    const len = BigInt(slots[seller(t)].length);
    const idx = [256n, 128n, 96n].map(k => (1n << k) - 1n - v).find(d => d >= 0n && d < len); // some tokens store allowances in fewer bits
    if (idx !== undefined) over = { [t.address]: { stateDiff: { [slots[seller(t)][Number(idx)]]: '0x' + w(MAX) } } };
    else if (v < t.balance) { t.sell = 'untested'; return; }
    for (const m of [...TIERS.map(x => x[0]), 0]) jobs.push({ t, m, req: ['eth_call', [{ from: owner, to: seller(t), data: via ? feesCall(t.route.router, t.route.path, t.balance, t.route.out * 99n / 100n * BigInt(Math.round(m * 1000)) / 1000n, true) : sellData(t.balance, t.route.out * BigInt(Math.round(m * 1000)) / 1000n, t.route.path, owner) }, 'latest', over]] });
  });
  const res = await rpcBatch(jobs.map(j => j.req));
  for (const t of new Set(jobs.map(j => j.t))) {
    const mine = jobs.map((j, k) => ({ m: j.m, r: res[k], t: j.t })).filter(x => x.t === t);
    const pass = mine.find(x => x.r.ok);
    if (pass) { t.sell = 'ok'; const tier = TIERS.find(x => x[0] === pass.m); t.tax = tier ? tier[1] : 0.9; }
    else t.sell = mine.some(x => x.r.ok === null) ? 'untested' : 'blocked';
  }
}

/* Can an unsellable token at least be moved out? Sets t.move and the gas it takes. */
const moveData = t => call('transfer(address,uint256)', A.TREASURY, t.balance);
async function moveTest(owner, toks) {
  const r = await rpcBatch(toks.map(t => ['eth_estimateGas', [{ from: owner, to: t.address, data: moveData(t) }]]));
  toks.forEach((t, i) => { const g = r[i].ok ? BigInt(r[i].data) : 0n; t.move = r[i].ok === null ? 'untested' : r[i].ok && g < 600000n ? 'ok' : 'blocked'; t.moveGas = g; });
}

/* ---------- wallet scan ---------- */
const getJson = async url => { for (let n = 0; n < 3; n++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (r.ok) return await r.json(); if (r.status === 404) return {}; } catch {} await sleep(500); } return null; };
async function discover(owner, note) {
  const found = new Map(); let complete = true;
  const add = (a, x) => { a = (a || '').toLowerCase(); if (/^0x[0-9a-f]{40}$/.test(a) && !found.has(a)) found.set(a, x); };
  const paged = async () => {
    let q = '';
    for (let p = 0; p < 40; p++) {
      const j = await getJson(`${EXPLORER_API}/v2/addresses/${owner}/tokens?type=ERC-20${q}`);
      if (!j) { complete = false; return; }
      (j.items || []).forEach(i => add(i.token && i.token.address, { name: i.token.name, symbol: i.token.symbol }));
      note && note(found.size);
      if (!j.next_page_params) return;
      q = '&' + new URLSearchParams(j.next_page_params);
    }
    complete = false;
  };
  const flat = async () => { const j = await getJson(`${EXPLORER_API}?module=account&action=tokenlist&address=${owner}`); return ((j && Array.isArray(j.result)) ? j.result : []).filter(t => !/721|1155/.test(t.type || '')); };
  const [, list] = await Promise.all([paged(), flat()]);
  list.forEach(t => add(t.contractAddress, { name: t.name, symbol: t.symbol }));
  [...Object.keys(CORE), A.PRGX].forEach(a => add(a, {}));
  return { found, complete };
}
const BAIT = /https?:|www\.|\b[\w-]+\.(com|net|org|io|xyz|gd|app|site|nf|top|vip|co|me|fi|gift)\b|claim|airdrop|reward|visit|voucher/i;

async function inspect(owner, metas, ctx) {
  const list = [...metas.keys()], per = 8;
  const res = await multi(list.flatMap(a => [[a, call('balanceOf(address)', owner)], [a, call('decimals()')], [a, call('symbol()')], [a, call('factory()')], [a, call('token0()')], [a, call('UNDERLYING_ASSET_ADDRESS()')], [a, call('underlying()')], [a, call('asset()')]]));
  const real = r => { const x = r.ok && asAddr(r.data); return !!x && BigInt(x) > 65535n; };
  const toks = [];
  list.forEach((a, i) => {
    const [b, d, s, f, t0, ...under] = res.slice(i * per, i * per + per);
    if (b.ok === null) { toks.push({ address: a, symbol: metas.get(a).symbol || '?', name: metas.get(a).name || '', balance: 0n, decimals: 18, unknown: true }); return; }
    const bal = b.ok ? num(b.data) : 0n;
    if (!bal) return;
    const dec = d.ok ? Number(num(d.data) ?? 18n) : 18;
    toks.push({ address: a, balance: bal, decimals: dec > 36 ? 18 : dec, symbol: CORE[a] || (s.ok && asText(s.data)) || metas.get(a).symbol || '?', name: metas.get(a).name || '',
      lp: real(f) && real(t0), // a share of any exchange's pool, not only the ones we trade on
      receipt: under.some(real) }); // proof of a deposit in a lending app or vault
  });
  ctx.note && ctx.note('price', toks.length);
  const priced = toks.filter(t => !t.unknown && t.address !== A.PRGX && t.address !== A.WPLS && !t.lp && !t.receipt);
  const routes = await bestRoutes(priced.map(t => ({ from: t.address, to: A.WPLS, amt: t.balance })));
  priced.forEach((t, i) => { t.route = routes[i].router ? routes[i] : null; t.unknown = !t.route && routes[i].unknown; });
  toks.forEach(t => {
    if (t.address === A.WPLS) t.pls = t.balance;
    else t.pls = t.route ? t.route.out : 0n;
    t.gas = BigInt(t.address === A.WPLS ? 45000 : 60000 + (t.route && t.route.path.length > 2 ? 330000 : 230000)) * ctx.gasPrice;
    t.usd = ctx.plsUsd ? Number(t.pls) / 1e18 * ctx.plsUsd : null;
  });
  const test = priced.filter(t => t.route && t.pls > t.gas);
  ctx.note && ctx.note('test', test.length);
  await findContracts().catch(() => {}); const via = root.PX.FEES;
  await sellTest(owner, test, via);
  if (via) { // a token that only sells on the exchange itself is sold there, without our fee
    const rest = test.filter(t => t.sell !== 'ok'); rest.forEach(t => { t.direct = true; }); if (rest.length) await sellTest(owner, rest);
    test.filter(t => !t.direct).forEach(t => { t.pls = t.pls * 99n / 100n; t.usd = ctx.plsUsd ? Number(t.pls) / 1e18 * ctx.plsUsd : null; });
  }
  toks.forEach(t => describe(t));
  return toks;
}
// Facts about a token that do not depend on the person's settings.
function describe(t) {
  const flags = t.flags = [];
  const label = `${t.symbol} ${t.name}`;
  if (COPIES[t.address]) flags.push(`Ethereum-era copy of ${COPIES[t.address]}, not the bridged coin`);
  else if (!CORE[t.address] && t.address !== A.PRGX && [...Object.values(CORE), 'PLS', 'PRGX', 'ETH', 'BTC'].some(x => x.toUpperCase() === t.symbol.toUpperCase().trim())) flags.push(`Uses the ${t.symbol.toUpperCase()} name but is a different token`);
  t.bait = BAIT.test(label);
  if (t.bait) flags.push('Name looks like bait. Do not visit any site it mentions');
  if (t.tax) flags.push(t.tax >= 0.9 ? 'Takes more than half when sold' : `Takes up to ${t.tax * 100}% when sold`);
  if (t.route && t.route.impact > 0.15) flags.push(`Selling moves its price ${Math.round(t.route.impact * 100)}%`);
}
// Which bin does it go in? limit = the most a token can be worth (USD) and still count as clutter.
function sort(t, limit) {
  if (t.unknown) return ['check', 'Could not be checked. Rescan to try again', false];
  if (t.address === A.PRGX) return ['keep', 'Your PRGX is never sold here', false];
  if (t.lp) return ['keep', 'Pool share. Remove it on the exchange to get both tokens back', false];
  if (t.receipt) return ['keep', 'Looks like a receipt for a deposit. Take the deposit out in the app where you made it', false];
  if (CORE[t.address]) return ['keep', t.address === A.PDAI ? 'The real pDAI. Not pegged to $1' : t.address === A.PCOCK ? 'The real PCOCK' : 'Well-known asset', t.pls > t.gas && (t.address === A.WPLS || t.sell === 'ok')];
  if (!t.route || t.pls === 0n) return ['dead', 'No pool on the exchanges we check', false];
  if (t.pls <= t.gas) return ['dead', 'Costs more in gas than it pays', false];
  if (t.sell === 'blocked') return ['dead', 'The sale fails when tested', false];
  if (t.usd === null || t.usd > limit) return ['keep', t.usd === null ? 'Dollar value unknown' : 'Worth more than your clutter limit', t.sell === 'ok'];
  if (t.sell === 'untested') return ['check', 'We could not test the sale', false];
  if (t.tax >= 0.9) return ['check', 'Takes more than half when sold', false];
  if (t.tax > 0 || (t.route.impact || 0) > 0.15 || t.flags.length) return ['check', t.flags[0], true];
  return ['sell', `Tested on ${t.route.venue}`, true];
}
async function context(note) {
  const [gp, usd] = await Promise.all([rpc('eth_gasPrice'), plsUsd()]);
  return { gasPrice: BigInt(gp), plsUsd: usd, note };
}
// The contract takes its 0.3% before the swap when paying in PLS or PRGX, or when neither side is one of them; else from what comes out.
const isCore = a => a === A.WPLS || a === A.PRGX, feeFirst = (from, to) => isCore(from) || !isCore(to), SWAP_BPS = 30n;
async function netQuote(via, router, path, amt) {
  const first = feeFirst(path[0], path[path.length - 1]), o = words(await view(router, amountsOut(via && first ? amt - amt * SWAP_BPS / 10000n : amt, path))), out = BigInt('0x' + o[o.length - 1]);
  return via && !first ? out - out * SWAP_BPS / 10000n : out;
}
async function swapQuote(from, to, amt) {
  await findContracts().catch(() => {}); const via = root.PX.FEES || null, first = feeFirst(from, to), fee = amt * SWAP_BPS / 10000n;
  const q = await root.PX.swapRoute(from, to, via && first ? amt - fee : amt);
  if (!via || !q.out) return { ...q, via };
  const cut = first ? 0n : q.out * SWAP_BPS / 10000n; return { ...q, via, out: q.out - cut, fee: first ? fee : cut, feeIn: first };
}
async function scan(owner, note = () => {}) {
  owner = owner.toLowerCase();
  note('find', 0);
  const [ctx, d, pls] = await Promise.all([context(note), discover(owner, n => note('find', n)), rpc('eth_getBalance', [owner, 'latest'])]);
  note('read', d.found.size);
  const tokens = await inspect(owner, d.found, ctx);
  return { owner, tokens, complete: d.complete, checked: d.found.size, pls: BigInt(pls), gasPrice: ctx.gasPrice, plsUsd: ctx.plsUsd };
}
async function scanOne(owner, token) { const ctx = await context(); return (await inspect(owner.toLowerCase(), new Map([[token.toLowerCase(), {}]]), ctx))[0] || null; }

/* ---------- PRGX, staking, proof ---------- */
/* Address of the PurgeXRewards contract that takes PRGX. While null, the Stake page uses the original contract. */
const STAKE = null; // PRGX-only staking is retired; rewards go to pools instead
// The original contract's own pendingRewardsOf() ignores unclaimed time once rewards are stopped, so work it out here.
const oldEarned = (j, staked, paid, stored) => {
  const now = BigInt(Math.floor(Date.now() / 1000)), extra = j.staked > 0n && now > j.last ? j.rate * (now - j.last) * 10n ** 18n / j.staked : 0n;
  return staked * (j.perToken + extra - paid) / 10n ** 18n + stored;
};
async function project(user) {
  const S = A.STAKING, u = user || A.DEAD;
  const c = [[A.PRGX, call('totalSupply()')], [A.PRGX, call('owner()')], [S, call('owner()')], [S, call('totalStaked()')], [S, call('rewardRate()')], [S, call('availableRewardBalance()')], [S, call('lastUpdateTime()')], [S, call('paused()')],
    [S, call('userStaked(address)', u)], [S, call('pendingRewards(address)', u)], [A.PRGX, call('balanceOf(address)', u)], [A.PRGX, call('balanceOf(address)', A.TREASURY)], [A.TREASURY, call('numConfirmationsRequired()')], [A.TREASURY, call('getOwners()')],
    [A.PRGX, call('balanceOf(address)', A.POOL)], [A.WPLS, call('balanceOf(address)', A.POOL)], [S, call('rewardPerTokenStored()')], [S, call('userRewardPerTokenPaid(address)', u)]];
  const F = STAKE ? [[STAKE, call('balanceOf(address)', u)], [STAKE, call('earned(address)', u)], [STAKE, call('totalSupply()')], [STAKE, call('rewardRate()')], [STAKE, call('periodFinish()')], [STAKE, call('owner()')]] : [];
  const r = await multi([...c, ...F]), f = r.slice(c.length);
  if (r.some(x => x.ok === null) || f.some(x => !x.ok)) throw new Offline('PulseChain is not answering');
  const n = i => r[i].ok ? num(r[i].data) : null, ad = i => r[i].ok ? asAddr(r[i].data) : null;
  const since = BigInt(Math.floor(Date.now() / 1000)) - n(6);
  const old = { staked: n(3), rate: n(4), last: n(6), perToken: n(16) };
  return { farm: STAKE ? { mine: num(f[0].data), pending: num(f[1].data), staked: num(f[2].data), rate: num(f[3].data), finish: Number(num(f[4].data)), owner: asAddr(f[5].data) } : null, supply: n(0), tokenOwner: ad(1), stakeOwner: ad(2), staked: n(3), rate: n(4), rewards: n(5), accrued: since * n(4), paused: n(7) === 1n, mine: n(8), pending: oldEarned(old, n(8), n(17), n(9)), balance: n(10), treasury: n(11), required: Number(n(12)), signers: words(r[13].data).length - 2, poolPrgx: n(14), poolPls: n(15), plsUsd: await plsUsd() };
}

/* ---------- liquidity pools ----------
   farm: address of that pool's PurgeXRewards contract. Leave null until it is deployed and funded. */
const V2 = ROUTERS[1].router;
const POOLS = [
  { id: 'PLS', pair: A.POOL, coin: A.WPLS, dec: 18, farm: null },
  { id: 'PCOCK', pair: '0xc427f831ff7f8580e9a3e25c750dc9a865c717e5', coin: A.PCOCK, dec: 18, farm: null },
  { id: 'PRVX', pair: '0xcba79d47e11e35a258f26ae1fe912a0809670ee2', coin: addrOf('PRVX'), dec: 18, farm: null },
  { id: 'USDC', pair: '0x650a681ce97fab9daa53756bb2f1de287e8427a1', coin: addrOf('USDC'), dec: 6, farm: null },
  { id: 'WETH', pair: '0xaa93499ad88557cc774afe57d65fac63e8e23247', coin: addrOf('WETH'), dec: 18, farm: null },
  { id: 'pDAI', pair: '0xc5b288377b8521695f712c4b4d548f0dcf81d8e3', coin: A.PDAI, dec: 18, farm: null },
];
// Fill in pools that did not exist when this file was written. Returns the ones that can be used now.
async function livePools() {
  const missing = POOLS.filter(p => !p.pair);
  if (missing.length) {
    const r = await multi(missing.map(p => [ROUTERS[1].factory, call('getPair(address,address)', A.PRGX, p.coin)]));
    const found = missing.map((p, i) => [p, r[i].ok && asAddr(r[i].data)]).filter(([, a]) => a && BigInt(a));
    const s = await multi(found.map(([, a]) => [a, call('totalSupply()')]));
    found.forEach(([p, a], i) => { if (s[i].ok && num(s[i].data) > 0n) p.pair = a; });
  }
  return POOLS.filter(p => p.pair);
}
async function pools(user) {
  const POOLS = await livePools(); await findContracts().catch(() => {}); // the pools still work if the search fails
  const u = user || A.DEAD, per = 7;
  const [r, pls, prices, plsHeld] = await Promise.all([
    multi(POOLS.flatMap(p => [[p.pair, call('getReserves()')], [p.pair, call('totalSupply()')], [p.pair, call('token0()')], [p.pair, call('balanceOf(address)', u)], [p.coin, call('balanceOf(address)', u)], [A.PRGX, call('balanceOf(address)', u)], [p.pair, call('allowance(address,address)', u, V2)]])),
    plsUsd(), bestRoutes(POOLS.map(p => ({ from: p.coin === A.WPLS ? addrOf('DAI') : p.coin, to: A.WPLS, amt: 10n ** BigInt(p.dec) / 100n }))), user ? rpc('eth_getBalance', [user, 'latest']) : '0x0']);
  if (r.some(x => !x.ok)) throw new Offline('PulseChain is not answering');
  const list = POOLS.map((p, i) => {
    const [rs, ts, t0, lp, cb, pb] = r.slice(i * per, i * per + per), v = words(rs.data).map(x => BigInt('0x' + x)), first = asAddr(t0.data) === A.PRGX;
    const native = p.coin === A.WPLS, coinPls = native ? 1 : Number(prices[i].out) / 1e18 * 100;
    const o = { ...p, native, prgx: first ? v[0] : v[1], other: first ? v[1] : v[0], supply: num(ts.data), lp: num(lp.data), staked: 0n, plsBal: BigInt(plsHeld), coinBal: native ? BigInt(plsHeld) : num(cb.data), prgxBal: num(pb.data) };
    o.usd = pls ? Number(o.other) / 10 ** p.dec * coinPls * pls : null; // value of the non-PRGX side
    return o;
  });
  await Promise.all(list.filter(p => p.farm).map(async p => {
    const f = await multi([[p.farm, call('balanceOf(address)', u)], [p.farm, call('earned(address)', u)], [p.farm, call('totalSupply()')], [p.farm, call('rewardRate()')], [p.farm, call('periodFinish()')]]);
    if (f.some(x => !x.ok)) throw new Offline('The rewards contract is not answering');
    const [st, earned, all, rate, fin] = f.map(x => num(x.data));
    Object.assign(p, { staked: st, earned, farmAll: all, rate, finish: Number(fin) });
  }));
  return list;
}

/* Joining with one token. ZAP: address of the deployed PurgeXZap contract. While null, the site looks for one that the owner's wallet deployed. */
const ZAP = null;
/* Swaps and sales through PurgeXFees, which keeps 0.3% or 1%. While null and none is found, both go straight to the exchanges with no fee. */
const FEES = null;
/* Finding the owner's contracts. An address made by a wallet follows from the wallet and its transaction number, so nobody else can put a contract there,
   and the code must match the fingerprint of the contracts in this repo. So a deployment switches itself on without a new upload. */
const OWNER = '0x8544b3d5aa336dfc9290be50defcb69593d6eec7', FROM_NONCE = 280, SPAN = 160;
const PRINT = {"zap":[5684,"0xb8ddd2334be069b1a2a45d957532d8745241a3142e9fa793b659223e00d2fa87"],"farm":[4528,"0xae74bcb9d389228a222ecde14ff0a6df2113264bcbb8f46e05a5104b04582bd7"],"fees":[7020,"0xb867a190b024f39e53a0b77893e3f83c9538c156566c2dadc004c4c2b83cc945"]};
const hexBytes = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
function madeAt(from, nonce) {
  let n = nonce ? nonce.toString(16) : ''; if (n.length % 2) n = '0' + n;
  const enc = !nonce ? '80' : nonce < 128 ? n : (128 + n.length / 2).toString(16) + n;
  return '0x' + keccak(hexBytes((192 + 21 + enc.length / 2).toString(16) + '94' + from.slice(2) + enc)).slice(24);
}
let finding = null;
function findContracts(again) {
  if (!finding || again) finding = (async () => {
    const count = Number(BigInt(await rpc('eth_getTransactionCount', [OWNER, 'latest']))), at = [];
    for (let n = FROM_NONCE; n < Math.min(count, FROM_NONCE + SPAN); n++) at.push(madeAt(OWNER, n));
    const got = await rpcBatch(at.map(a => ['eth_getCode', [a, 'latest']])), out = { zap: null, fees: null, farms: {} };
    const is = (hex, kind, known) => { let c = hex.slice(2); if (c.length / 2 !== PRINT[kind][0]) return false; for (const k of known) c = c.replaceAll(w(k), w(0)); return '0x' + keccak(hexBytes(c)) === PRINT[kind][1]; };
    for (let i = 0; i < at.length; i++) {
      const code = got[i].ok && got[i].data; if (!code || code === '0x') continue;
      if (is(code, 'zap', [A.PRGX, A.WPLS, ROUTERS[1].factory, V2])) { out.zap = at[i]; continue; }
      if (is(code, 'fees', [A.PRGX, A.WPLS, OWNER, ...ROUTERS.map(r => r.router)])) { out.fees = at[i]; continue; }
      for (const p of POOLS) if (p.pair && is(code, 'farm', [p.pair, A.PRGX])) {
        const r = await multi([[at[i], call('stakingToken()')], [at[i], call('periodFinish()')]]), old = out.farms[p.id];
        if (r.every(x => x.ok) && asAddr(r[0].data) === p.pair && (!old || num(r[1].data) > 0n || !old.funded)) out.farms[p.id] = { at: at[i], funded: num(r[1].data) > 0n }; // newest one with rewards wins
      }
    }
    if (!root.PX.ZAP && out.zap) root.PX.ZAP = out.zap;
    if (!root.PX.FEES && out.fees) root.PX.FEES = out.fees;
    for (const p of POOLS) if (!p.farm && out.farms[p.id]) p.farm = out.farms[p.id].at;
    return out;
  })().catch(e => { finding = null; throw e; });
  return finding;
}
// Yearly rates as fractions. Rewards and half of every pool share are both PRGX, so no dollar price is needed.
const yearly = (p, extra = 0n) => { const lp = (p.farmAll || 0n) + extra; if (!p.farm || !lp || p.finish * 1000 <= Date.now()) return null; return Number(p.rate) * 31536000 / (2 * Number(p.prgx) * Number(lp) / Number(p.supply)); };
const feeCache = {};
// PulseX V2 takes 0.29% of each trade and leaves 0.22% with the pool.
function feeYearly(p) {
  return feeCache[p.id] || (feeCache[p.id] = getJson(`https://api.geckoterminal.com/api/v2/networks/pulsechain/pools/${p.pair}/ohlcv/day?limit=90&currency=usd`).then(j => {
    const l = j && j.data && j.data.attributes && j.data.attributes.ohlcv_list; if (!l || !l.length || !p.usd) return null;
    const from = Date.now() / 1000 - 90 * 86400; return l.filter(x => x[0] > from).reduce((s, x) => s + x[5], 0) * 0.0022 * 365 / 90 / (p.usd * 2);
  }).catch(() => null));
}
function sqrt(n) { if (n < 2n) return n; let x = 1n << BigInt((n.toString(2).length + 1) >> 1); for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; } }
// Mirrors PurgeXZap.swapAmount and PulseX's own share maths. `loss` is what the swap costs you against a perfectly balanced deposit.
async function zapQuote(p, pay, amount) {
  let inn = amount;
  if (pay === 'PLS' && !p.native) { const r = await view(V2, amountsOut(amount, [A.WPLS, p.coin])); inn = BigInt('0x' + words(r).pop()); }
  const R = pay === 'PRGX' ? p.prgx : p.other, Q = pay === 'PRGX' ? p.other : p.prgx, k = 19971n;
  const part = (sqrt(R * (R * k * k + 4n * 10000n * 9971n * inn)) - R * k) / (2n * 9971n);
  const got = part * 9971n * Q / (R * 10000n + part * 9971n);
  const a = (inn - part) * p.supply / (R + part), b = got * p.supply / (Q - got), share = a < b ? a : b;
  const fair = Number(inn) * Number(p.supply) / (2 * Number(R));
  return { share, loss: fair > 0 ? Math.max(0, 1 - Number(share) / fair) : 0 };
}

/* ---------- stats page ---------- */
const RESERVE = '0x122b1272ce5b9a7d78ed6cb5ac2a7f86a8143f76'; // time lock holding 99M PRGX
const OTHER_POOLS = [ // trade PRGX, but are not offered on the Pools page
  { id: 'WBTC', pair: '0x47437aba8d6da40456a412014fa1e16041d8720d', coin: addrOf('WBTC') },
  { id: 'SHDW', pair: '0xfccd80f87dc4aa0d8a267d969d2dd74e6ae80654', coin: '0xa018bf1e0fe8126c31200ed246352e8fd8aad173' },
];
async function stats() {
  const all = [...await livePools(), ...OTHER_POOLS], bal = a => [A.PRGX, call('balanceOf(address)', a)];
  const S = A.STAKING, T = A.TREASURY, F = STAKE || S;
  const [r, coins, usd, x] = await Promise.all([multi([[A.PRGX, call('totalSupply()')], bal(A.TREASURY), bal(RESERVE), bal(A.STAKING), bal(STAKE || A.DEAD), bal(A.DEAD), ...all.map(p => bal(p.pair))]), multi(all.map(p => [p.coin, call('balanceOf(address)', p.pair)])), plsUsd(),
    multi([[addrOf('PRVX'), call('balanceOf(address)', T)], [T, call('numConfirmationsRequired()')], [T, call('getOwners()')], [T, call('getTransactionCount()')], [S, call('totalStaked()')], [S, call('availableRewardBalance()')], [S, call('rewardRate()')], [F, call(STAKE ? 'totalSupply()' : 'totalStaked()')], [F, call('rewardRate()')], [F, call(STAKE ? 'periodFinish()' : 'lastUpdateTime()')]])]);
  if ([...r, ...coins, ...x].some(x => !x.ok)) throw new Offline('PulseChain is not answering');
  const v = r.map(x => num(x.data)), sides = coins.map(x => num(x.data)), dead = v[5], pools = v.slice(6);
  // What each pool's other coin would fetch in PLS.
  const q = await bestRoutes(all.map((p, i) => ({ from: p.coin === A.WPLS ? addrOf('DAI') : p.coin, to: A.WPLS, amt: sides[i] / 50n || 1n })));
  const size = all.map((p, i) => ({ id: p.id === 'PLS' ? 'PLS' : p.id, prgx: pools[i], pls: p.coin === A.WPLS ? Number(sides[i]) / 1e18 : Number(q[i].out) / 1e18 * Number(sides[i]) / Number(sides[i] / 50n || 1n) }));
  const supply = v[0], staking = v[3] + (STAKE ? v[4] : 0n), inPools = pools.reduce((a, b) => a + b, 0n);
  const e = x.map((y, i) => i === 2 ? words(y.data).length - 2 : num(y.data));
  const extra = { prvx: e[0], required: Number(e[1]), signers: e[2], actions: Number(e[3]) }, stake = { old: e[4], left: e[5], oldRate: e[6], now: STAKE ? { staked: e[7], rate: Number(e[9]) * 1000 > Date.now() ? e[8] : 0n } : null };
  return { extra, stake, supply, burned: 10n ** 27n - supply + dead, inPools, treasury: v[1], reserve: v[2], staking, wallets: supply - inPools - v[1] - v[2] - staking - dead, pools: size.map(p => ({ ...p, usd: usd === null ? null : p.pls * usd * 2 })), usd };
}
const holders = async () => { const j = await getJson(`${EXPLORER_API}/v2/tokens/${A.PRGX}`); return j && j.holders ? +j.holders : null; };
// Daily [time, USD price of one PRGX, USD traded] in the main pool, oldest first. From GeckoTerminal.
async function history() {
  const j = await getJson(`https://api.geckoterminal.com/api/v2/networks/pulsechain/pools/${A.POOL}/ohlcv/day?limit=365&currency=usd&token=${A.PRGX}`);
  const l = j && j.data && j.data.attributes && j.data.attributes.ohlcv_list; if (!l || !l.length) throw new Offline('Price history is not available right now');
  return l.map(x => ({ t: x[0] * 1000, price: x[4], volume: x[5] })).sort((a, b) => a.t - b.t);
}

/* Wallet differences, kept in one place for the site and the setup page. */
// Internet Money can announce itself a second time as "MetaMask". Show each wallet once, under its real name.
function walletList(map) {
  const out = [];
  for (const w of map.values()) { const im = !!w.provider._isInternetMoney; if (im && out.some(x => x.im)) continue; out.push({ im, name: im ? 'Internet Money' : w.info.name, icon: w.info.icon, provider: w.provider }); }
  if (!out.length && root.ethereum) out.push({ im: !!root.ethereum._isInternetMoney, name: 'Browser wallet', provider: root.ethereum });
  return out;
}
const asList = r => (Array.isArray(r) ? r : []).filter(a => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a)).map(a => a.toLowerCase());
async function firstAccount(p) {
  const got = asList(await p.request({ method: 'eth_requestAccounts' })), a = got[0] || asList(await p.request({ method: 'eth_accounts' }))[0];
  if (!a) throw new Error('The wallet connected but gave no address. Unlock it, choose an account and try again');
  return a;
}
// Stop only if the wallet names other accounts. Some wallets answer with an empty list; the sender is in the transaction, so they still check it.
const accountMoved = (answer, from) => { const l = asList(answer); return l.length > 0 && !l.includes(from.toLowerCase()); };
root.PX = { FEES, feesCall, netQuote, swapQuote, findContracts, yearly, feeYearly, OWNER, walletList, firstAccount, accountMoved, SWAP, swapRoute, stats, holders, history, moveTest, moveData, livePools, STAKE, oldEarned, ZAP, zapQuote, V2, POOLS, pools, A, ROUTERS, CORE, keccak, sel, topic, call, words, num, asAddr, rpc, view, multi, rpcBatch, plsUsd, bestRoutes, buyRoute, sellData, sellTest, scan, scanOne, sort, project, discover, inspect, context, Reverted, Offline, sleep, w };
})(typeof window === 'undefined' ? globalThis : window);
