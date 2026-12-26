/* PurgeX interface and wallet actions. */
(function () {
'use strict';
const P = window.PX, { A, call, rpc, view } = P;
const SCAN = 'https://scan.pulsechain.com';
const CHAIN = '0x171', E18 = 10n ** 18n;
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const k in props) {
    if (k === 'on') for (const e in props.on) n.addEventListener(e, props.on[e]);
    else if (k in n && k !== 'list') n[k] = props[k]; else n.setAttribute(k, props[k]);
  }
  n.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false));
  return n;
};
const out = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s);
const short = a => a.slice(0, 6) + '…' + a.slice(-4);
function amount(v, dec = 18) {
  const x = Number(v) / 10 ** dec;
  if (x === 0) return '0';
  if (x < 0.00000001) return '<0.00000001';
  if (x < 0.001) return x.toFixed(8).replace(/0+$/, '');
  if (x >= 1e15) return x.toExponential(1);
  if (x >= 1e12) return (x / 1e12).toFixed(1) + 'T';
  if (x >= 1e9) return (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return (x / 1e6).toFixed(2) + 'M';
  return x.toLocaleString('en', { maximumFractionDigits: x < 1 ? 4 : x < 1000 ? 2 : 0 });
}
const money = u => u === null || u === undefined ? '' : u === 0 ? '$0' : u < 0.01 ? 'under $0.01' : '$' + u.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function toWei(s) { const m = /^(\d+)(?:\.(\d{0,18}))?$/.exec(String(s).replace(/,/g, '').trim()); return m ? BigInt(m[1]) * E18 + BigInt((m[2] || '').padEnd(18, '0')) : null; }

const state = { account: null, provider: null, scan: null, bin: 'sell', picked: new Set(), trash: new Set(), sure: false, price: null, limit: 5, get: 'PLS', coin: 'pDAI', slip: 2, buy: null, buyFor: null, run: null, proj: null };
const BINS = {
  sell: { name: 'Sell', say: 'Clutter that passed a test sale', title: 'Ready to sell', note: 'Each of these passed a test sale a moment ago. Untick anything you want to keep.' },
  check: { name: 'Check first', say: 'Heavy taxes, copycats and odd names', title: 'Look before you sell', note: 'These have a catch. Nothing here is ticked for you.' },
  keep: { name: 'Keep', say: 'PRGX, pool shares, known coins and anything of real value', title: 'Probably worth keeping', note: 'We never pick these for you. You can still sell some of them if you want to.' },
  dead: { name: 'No sale', say: 'No buyers, or a trap that blocks selling', title: 'Nobody will buy these', note: 'Clear them out by burning a little PRGX, or hide them in your wallet app. Never visit a site named in a token.' },
};

/* ---------- groups and list ---------- */
const bucket = t => P.sort(t, state.limit), bucketDead = t => bucket(t)[0] === 'dead';
function drawBins() {
  const s = state.scan, box = $('bins');
  box.classList.toggle('sorted', !!s);
  box.replaceChildren(...Object.entries(BINS).map(([id, b]) => {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), hex = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 200 220'); svg.setAttribute('aria-hidden', 'true');
    hex.setAttribute('d', 'M100 8 L192 60 V160 L100 212 L8 160 V60 Z'); svg.append(hex);
    const inside = [el('span', { className: 'cell' }, svg, el('span', { className: 'in' }, s ? el('span', { className: 'n' }, String(s.tokens.filter(t => bucket(t)[0] === id).length)) : null, el('b', {}, b.name))),
      el('span', { className: 'say' }, b.say)];
    const n = s ? el('button', { className: 'bin', type: 'button', on: { click: () => { state.bin = id; if (state.run && state.run.done) state.run = null; draw(); } } }, inside) : el('div', { className: 'bin' }, inside);
    n.dataset.bin = id;
    if (s) n.setAttribute('aria-pressed', String(state.bin === id));
    return n;
  }));
}
function row(t) {
  const [bin, why, can] = bucket(t), locked = !!state.run;
  const box = bin === 'dead' ? t.move === 'ok' ? el('input', { type: 'checkbox', checked: state.trash.has(t.address), disabled: locked, 'aria-label': `Clear out ${t.symbol}`, on: { change: e => { e.target.checked ? state.trash.add(t.address) : state.trash.delete(t.address); drawTicket(); } } }) : el('span') : can ? el('input', { type: 'checkbox', checked: state.picked.has(t.address), disabled: locked, 'aria-label': `Sell ${t.symbol}`, on: { change: e => { e.target.checked ? state.picked.add(t.address) : state.picked.delete(t.address); drawTicket(); } } }) : el('span');
  const warn = t.flags.length > 0;
  const notes = warn ? (t.flags.includes(why) ? [...t.flags] : [why, ...t.flags]) : [why];
  if (bin === 'dead' && t.move === 'blocked') notes.push('It blocks being moved too, so it can only be hidden');
  const worth = t.pls > 0n ? [el('b', {}, amount(t.pls) + ' PLS'), el('span', {}, money(t.usd))] : [el('b', {}, 'No price')];
  return el('li', { className: 'tok' }, box, el('span', { className: 'disc', 'aria-hidden': 'true' }, [...t.symbol.replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 3).join('') || '?'),
    el('div', { className: 'who' }, el('div', { className: 'sym' }, t.symbol.slice(0, 40), out(`${SCAN}/token/${t.address}`, short(t.address))),
      el('div', { className: 'why' + (warn ? ' warn' : '') }, `${amount(t.balance, t.decimals)} held. ${notes.join('. ')}.`)),
    el('div', { className: 'worth' }, worth));
}
function drawList() {
  const b = BINS[state.bin], list = state.scan.tokens.filter(t => bucket(t)[0] === state.bin).sort((x, y) => (y.pls > x.pls ? 1 : y.pls < x.pls ? -1 : 0));
  $('bin-title').textContent = b.title; $('bin-note').textContent = b.note;
  $('tokens').replaceChildren(...(list.length ? list.map(row) : [el('li', { className: 'empty' }, state.bin === 'sell' ? 'No clutter worth selling in this wallet. Raise the clutter limit, or look in Check first.' : 'Nothing here.')]));
}
function draw() { drawBins(); $('work').hidden = !state.scan; if (state.scan) { drawList(); drawTicket(); } }

/* ---------- ticket ---------- */
const chosen = () => state.scan ? state.scan.tokens.filter(t => state.picked.has(t.address) && bucket(t)[2] && !(state.get !== 'PLS' && t.address === target(state.get).addr)) : []; // never swap a coin for itself
const CHOICES = [['PLS', 'PLS', 'Native coin. Best price.'], ['COIN', 'Another coin', ''], ['PRGX', 'PRGX', 'Buys PRGX with the proceeds.'], ['STAKE', 'PRGX, staked', 'Buys PRGX and stakes it.'], ['BURN', 'Nothing, burn PRGX', 'Buys PRGX and destroys it for good. Supply falls.']];
const expected = list => list.reduce((s, t) => s + (t.address === A.WPLS ? t.pls : t.pls * BigInt(Math.round((1 - (t.tax || 0)) * 100)) / 100n), 0n);
let quoteTimer;
// What the proceeds buy. PRGX is also what the stake and burn choices use.
const at = sym => Object.keys(P.CORE).find(a => P.CORE[a] === sym);
const COINS = [['pDAI', 18, 'The real pDAI. Not pegged to $1.'], ['PCOCK', 18, 'PulseChain Peacock.'], ['PRVX', 18, 'ProveX.'], ['USDC', 6, 'Bridged from Ethereum.'], ['WETH', 18, 'Bridged from Ethereum.'], ['WBTC', 8, 'Bridged from Ethereum.']]
  .map(([sym, dec, about]) => ({ sym, dec, about, addr: at(sym) }));
const target = (get, coin = state.coin) => get === 'COIN' ? COINS.find(c => c.sym === coin) : { addr: A.PRGX, sym: 'PRGX', dec: 18 };
function askBuy(pls) {
  const to = target(state.get).addr, key = to + pls; if (state.buyFor === key) return;
  state.buyFor = key; state.buy = null; clearTimeout(quoteTimer);
  quoteTimer = setTimeout(async () => { let b; try { b = await P.buyRoute(pls, to); } catch { b = { unknown: true }; } if (state.buyFor === key) { state.buy = b; if (!state.run) drawTicket(); } }, 250);
}
function coinPicker() {
  const pick = el('select', { 'aria-label': 'Which coin', on: { change: e => { state.coin = e.target.value; state.get = 'COIN'; drawTicket(); } } }, COINS.map(c => el('option', { value: c.sym, selected: c.sym === state.coin }, c.sym)));
  return [pick, ' ', target('COIN').about];
}
/* ---------- clearing out tokens nobody buys ----------
   Costs PRGX worth BURN_RATE times the network fee of moving the tokens. That PRGX is burned. */
const BURN_RATE = 1;
const trashed = () => state.scan.tokens.filter(t => state.trash.has(t.address) && t.move === 'ok' && bucket(t)[0] === 'dead');
async function burnPrice() {
  const [q, have] = await Promise.all([P.buyRoute(1000n * E18), state.account ? read(A.PRGX, 'balanceOf(address)', state.account) : 0n]);
  if (!q.out) throw new Error('No PRGX price right now');
  return { per: q.out / 1000n, have }; // PRGX (in wei) that one PLS buys
}
const burnFor = (gas, per) => { const v = gas * state.scan.gasPrice * BigInt(Math.round(BURN_RATE * 100)) / 100n * per / E18; return (v / E18 + 1n) * E18; }; // whole PRGX, rounded up
function drawClear() {
  const s = state.scan, list = trashed(), able = s.tokens.filter(t => bucket(t)[0] === 'dead' && t.move === 'ok' && (t.route || t.bait)), odd = list.filter(t => !t.route && !t.bait).length, // odd: no price and nothing that marks it as junk
    mine = state.account && state.account === s.owner;
  if (!state.price) { state.price = { wait: true }; burnPrice().then(x => { state.price = x; }, e => { state.price = { err: plain(e) }; }).then(() => { if (!state.run && state.bin === 'dead') drawTicket(); }); }
  const pr = state.price, gas = list.reduce((a, t) => a + t.moveGas, 0n), burn = pr.per && list.length ? burnFor(gas, pr.per) : 0n, short_ = mine && burn > pr.have ? burn - pr.have : 0n;
  const net = (gas + 60000n + (short_ ? 330000n : 0n)) * s.gasPrice, buyPls = short_ ? short_ * E18 / pr.per * 105n / 100n + 1n : 0n;
  const all = able.length && able.every(t => state.trash.has(t.address));
  const kids = [el('h2', {}, list.length ? `${list.length} token${list.length > 1 ? 's' : ''} to clear out` : 'Pick tokens to clear out'),
    el('p', {}, 'You burn a little PRGX, then each token goes to the PurgeX treasury. You get nothing back for them.')];
  if (able.length) kids.push(el('button', { className: 'link', type: 'button', on: { click: () => { state.trash = new Set(all ? [] : able.map(t => t.address)); drawList(); drawTicket(); } } }, all ? 'Untick all' : `Tick ${able.length} known to be worthless`));
  if (list.length) {
    if (pr.err) kids.push(el('p', { className: 'hint bad' }, pr.err));
    else kids.push(el('dl', { className: 'sums' }, [['PRGX to burn', pr.per ? amount(burn) + ' PRGX' : 'Checking…'], ...(mine && pr.per ? [['You have', amount(pr.have) + ' PRGX']] : []), ...(short_ ? [['Buy the rest with', amount(buyPls) + ' PLS']] : []), ['Network cost, about', amount(net) + ' PLS']].flatMap(([k, v], i) => [el('dt', {}, k), el('dd', { className: i ? '' : 'big' }, v)])));
    if (odd) kids.push(el('p', { className: 'note' }, `${odd} of these ${odd > 1 ? 'have' : 'has'} no price we can find, which is not proof of being worthless. Make sure ${odd > 1 ? 'they are not receipts' : 'it is not a receipt'} for something you staked, lent or deposited.`));
    kids.push(el('label', { className: 'opt' }, el('input', { type: 'checkbox', checked: state.sure, on: { change: e => { state.sure = e.target.checked; drawTicket(); } } }), 'I understand these tokens and the burned PRGX are gone for good'));
  }
  kids.push(!state.account ? el('button', { className: 'btn wide', type: 'button', on: { click: openWallets } }, 'Connect wallet to clear')
    : !mine ? el('p', { className: 'note' }, `You are viewing ${short(s.owner)}, but ${short(state.account)} is connected. `, el('button', { className: 'link', type: 'button', on: { click: () => startScan(state.account) } }, 'Check the connected wallet'))
    : el('button', { className: 'btn wide', type: 'button', disabled: !list.length || !burn || !state.sure, on: { click: () => clearOut(list) } }, burn ? `Burn ${amount(burn)} PRGX and clear ${list.length}` : 'Burn PRGX and clear'));
  if (mine && list.length) kids.push(el('p', { className: 'hint' }, `Your wallet will ask you to sign ${list.length + 1 + (short_ ? 1 : 0)} times.`));
  $('ticket').replaceChildren(...kids);
}
async function clearOut(list) {
  if (txGoing()) return;
  const me = state.account;
  state.run = { clear: true, steps: [], got: 0n, bought: 0n, sold: [], done: false, stop: false, burnt: 0n };
  drawList(); drawRun();
  try {
    const { per, have } = await burnPrice(), gas = list.reduce((a, t) => a + t.moveGas, 0n), burn = burnFor(gas, per), need = burn > have ? burn - have : 0n;
    const pay = need ? need * E18 / per * 105n / 100n + 1n : 0n, fees = (gas + 60000n + (need ? 330000n : 0n)) * state.scan.gasPrice * 12n / 10n;
    if (await plsBal() < pay + fees) { mark(step('Check network fee'), 'bad', `You need about ${amount(pay + fees)} PLS in this wallet`); return; }
    if (need) {
      const s = step('Buy the PRGX you are short');
      try {
        const q = await P.buyRoute(pay); if (!q.router || q.out < need) throw new Error('The PRGX price moved. Try again');
        mark(s, 'now', 'Confirm in your wallet');
        const r = await send({ to: q.router, value: pay, data: call('swapExactETHForTokens(uint256,address[],address,uint256)', need, q.path, me, Math.floor(Date.now() / 1000) + 1200) });
        mark(s, 'ok', `${amount(tokenTo(r.logs, A.PRGX, me))} PRGX for ${amount(pay)} PLS`, r.hash);
      } catch (e) { failed(s, e); return; }
    }
    const b = step('Burn PRGX');
    try { mark(b, 'now', 'Confirm in your wallet'); const r = await send({ to: A.PRGX, data: call('burn(uint256)', burn) }); state.run.burnt = burn; mark(b, 'ok', `${amount(burn)} PRGX destroyed`, r.hash); } catch (e) { failed(b, e); return; }
    for (const t of list) {
      if (state.run.stop) break;
      const s = step(`Clear out ${t.symbol.slice(0, 24)}`);
      try {
        const bal = await read(t.address, 'balanceOf(address)', me); if (!bal) { mark(s, 'skip-step', 'Already gone'); continue; }
        mark(s, 'now', 'Confirm in your wallet');
        const r = await send({ to: t.address, data: P.moveData({ balance: bal }) });
        if (await read(t.address, 'balanceOf(address)', me) >= bal) throw Object.assign(new Error('The token did not move'), { hash: r.hash });
        state.run.sold.push(t.address); mark(s, 'ok', 'Sent to the treasury', r.hash);
      } catch (e) { if (failed(s, e) === 'stop') break; }
    }
  } catch (e) { failed(step('Run stopped'), e); }
  finally {
    const gone = new Set(state.run.sold);
    state.scan.tokens = state.scan.tokens.filter(t => !gone.has(t.address)); state.trash.clear(); state.sure = false; state.price = null;
    state.run.done = true; draw();
  }
}
function drawTicket() {
  if (state.run) return drawRun();
  if (state.bin === 'dead') return drawClear();
  const list = chosen(), got = expected(list), box = $('ticket'), mine = state.account && state.account === state.scan.owner;
  const gas = list.reduce((s, t) => s + t.gas, 0n) + (state.get === 'PLS' ? 0n : BigInt({ COIN: 330000, PRGX: 330000, STAKE: 480000, BURN: 400000 }[state.get]) * state.scan.gasPrice);
  const coin = target(state.get).sym, buying = state.get !== 'PLS' && list.length > 0;
  if (buying) askBuy(got);
  const b = buying ? state.buy : null, impact = b && b.impact || 0;
  const usd = v => state.scan.plsUsd ? money(Number(v) / 1e18 * state.scan.plsUsd) : '';
  const kids = [el('h2', {}, list.length ? `${list.length} token${list.length > 1 ? 's' : ''} to sell` : 'Pick tokens to sell'),
    el('fieldset', {}, el('legend', {}, 'What do you want back?'), CHOICES.map(([id, name, say]) => el('label', { className: 'opt' }, el('input', { type: 'radio', name: 'get', checked: state.get === id, on: { change: () => { state.get = id; drawTicket(); } } }), name, el('small', {}, id === 'COIN' ? coinPicker() : say))))];
  if (list.length) {
    const rows = [['You sell for about', `${amount(got)} PLS`], ['', usd(got)]];
    if (buying) rows.push(['Which buys', b ? (b.out ? `${amount(b.out, target(state.get).dec)} ${coin}` : 'No quote') : 'Checking…'], [`Effect on ${coin} price`, b && b.out ? `${(impact * 100).toFixed(1)}% worse than quoted` : '']);
    rows.push(['Network cost, about', `${amount(gas)} PLS`]);
    kids.push(el('dl', { className: 'sums' }, rows.filter(r => r[1]).flatMap(([k, v], i) => [el('dt', {}, k), el('dd', { className: i === 0 ? 'big' : '' }, v)])));
    if (impact > 0.1) kids.push(el('p', { className: 'note' }, `The ${coin} pool is small, so this purchase loses about ${Math.round(impact * 100)}% to price movement. Taking PLS avoids that.`));
    if (gas > got) kids.push(el('p', { className: 'note' }, 'This costs more in network fees than it pays.'));
  }
  if (state.get !== 'PLS' && state.picked.has(target(state.get).addr)) kids.push(el('p', { className: 'note' }, `You asked for ${coin}, so the ${coin} you already hold will be kept.`));
  if (state.get === 'STAKE' && !P.STAKE && state.proj && state.proj.accrued > state.proj.rewards) kids.push(el('p', { className: 'note' }, 'The staking reward pool is short right now, so new rewards may not be paid. See Stake.'));
  kids.push(el('label', {}, 'Cancel a sale if the price drops more than ', el('select', { on: { change: e => { state.slip = +e.target.value; } } }, [1, 2, 5].map(n => el('option', { value: n, selected: state.slip === n }, n + '%')))));
  const verb = { PLS: 'for PLS', COIN: 'for ' + coin, PRGX: 'for PRGX', STAKE: 'and stake PRGX', BURN: 'and burn PRGX' }[state.get];
  kids.push(!state.account ? el('button', { className: 'btn wide', type: 'button', on: { click: openWallets } }, 'Connect wallet to sell')
    : !mine ? el('p', { className: 'note' }, `You are viewing ${short(state.scan.owner)}, but ${short(state.account)} is connected. `, el('button', { className: 'link', type: 'button', on: { click: () => startScan(state.account) } }, 'Check the connected wallet'))
    : el('button', { className: 'btn wide', type: 'button', disabled: !list.length || (buying && !(b && b.out)), on: { click: () => sell(list) } }, list.length ? `Sell ${list.length} ${verb}` : 'Sell'));
  if (mine && list.length) kids.push(el('p', { className: 'hint' }, `Your wallet will ask you to sign up to ${list.reduce((s, t) => s + (t.address === A.WPLS ? 1 : 2), 0) + { PLS: 0, COIN: 1, PRGX: 1, STAKE: 3, BURN: 2 }[state.get]} times. Approvals are for the exact amount only.`));
  box.replaceChildren(...kids);
}

/* ---------- scanning ---------- */
const say = (t, bad) => { $('status').hidden = !t; $('status').textContent = t || ''; $('status').classList.toggle('bad', !!bad); };
let scanNo = 0;
async function startScan(addr) {
  if (state.run && !state.run.done) return;
  const me = ++scanNo;
  location.hash = '#sort'; $('addr').value = addr;
  Object.assign(state, { scan: null, run: null, bin: 'sell', buyFor: null, buy: null, price: null, sure: false }); state.picked.clear(); state.trash.clear();
  $('intro').classList.add('small'); draw(); $('bins').classList.add('busy');
  const stages = { find: n => n ? `Found ${n} tokens so far…` : 'Finding tokens…', read: n => `Reading ${n} balances from PulseChain…`, price: n => `Pricing ${n} tokens on four exchanges…`, test: n => `Running ${n} test sale${n === 1 ? '' : 's'}…` };
  try {
    const s = await P.scan(addr, (k, n) => { if (me === scanNo) say(stages[k](n)); });
    if (me !== scanNo) return;
    await P.moveTest(s.owner, s.tokens.filter(t => bucketDead(t)));
    if (me !== scanNo) return;
    state.scan = s; tick();
    say(`${s.tokens.length} tokens held. ${s.complete ? '' : 'The explorer did not send the full list, so some may be missing. '}${s.plsUsd ? '' : 'Dollar prices are unavailable.'}`, !s.complete);
  } catch (e) {
    if (me !== scanNo) return;
    say(`The wallet could not be checked: ${e.message}. Try again in a moment.`, true);
  } finally { if (me === scanNo) { $('bins').classList.remove('busy'); draw(); } }
}
function tick() { state.picked.clear(); state.scan.tokens.forEach(t => { const b = bucket(t); if (b[0] === 'sell' && b[2]) state.picked.add(t.address); }); }

/* ---------- wallet ---------- */
const wallets = new Map();
window.addEventListener('eip6963:announceProvider', e => { wallets.set(e.detail.info.uuid, e.detail); });
window.dispatchEvent(new Event('eip6963:requestProvider'));
const heard = new WeakSet(); // wallets whose account changes we already listen to
function openWallet() {
  const a = state.account, busy = (tx && !tx.end) || (state.run && !state.run.done), copy = el('button', { className: 'wallet', type: 'button', on: { click: async () => { try { await navigator.clipboard.writeText(a); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select the address above to copy it'; } } } }, 'Copy address');
  $('wallets-title').textContent = 'Your wallet';
  $('wallet-list').replaceChildren(el('p', { className: 'addr' }, a), copy,
    el('button', { className: 'wallet', type: 'button', on: { click: () => { $('wallets').close(); location.hash = '#sort'; startScan(a); } }, disabled: busy }, 'Check this wallet for junk'),
    el('a', { className: 'wallet', href: `${SCAN}/address/${a}`, target: '_blank', rel: 'noopener' }, 'View on the explorer'),
    el('button', { className: 'wallet', type: 'button', disabled: busy, on: { click: () => { disconnect(); openWallets(); } } }, 'Switch wallet'),
    el('button', { className: 'wallet out', type: 'button', disabled: busy, on: { click: () => { disconnect(); $('wallets').close(); } } }, 'Disconnect'),
    ...(busy ? [el('p', { className: 'hint' }, 'A transaction is still going. You can disconnect once it finishes.')] : []));
  if (!$('wallets').open) $('wallets').showModal();
}
function disconnect() {
  const p = state.provider; state.provider = null; state.account = null;
  if (p) Promise.resolve().then(() => p.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] })).catch(() => {}); // wallets that support it forget this site too
  stakeMsg = null; pl.msg = null; sw.msg = null; sw.bal = {}; state.proj = null; accountChanged();
}
function openWallets() {
  $('wallets-title').textContent = 'Choose a wallet';
  const list = [...wallets.values()];
  if (!list.length && window.ethereum) list.push({ info: { name: 'Browser wallet' }, provider: window.ethereum });
  $('wallet-list').replaceChildren(...(list.length ? list.map(w => el('button', { className: 'wallet', type: 'button', on: { click: () => connect(w.provider) } }, w.info.icon && /^data:image\//.test(w.info.icon) ? el('img', { src: w.info.icon, alt: '' }) : null, w.info.name))
    : [el('p', {}, 'No wallet found in this browser. On a computer, install a wallet extension. On a phone, open this site inside your wallet app.'), el('a', { className: 'wallet', href: 'https://metamask.app.link/dapp/' + location.host }, 'Open in MetaMask app')]));
  if (!$('wallets').open) $('wallets').showModal();
}
async function onChain(p) {
  if (BigInt(await ask(p, 'eth_chainId')) === 369n) return;
  try { await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] }); }
  catch (e) {
    if (rejected(e)) throw e;
    await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN, chainName: 'PulseChain', nativeCurrency: { name: 'Pulse', symbol: 'PLS', decimals: 18 }, rpcUrls: ['https://rpc.pulsechain.com'], blockExplorerUrls: [SCAN] }] });
  }
  if (BigInt(await ask(p, 'eth_chainId')) !== 369n) throw new Error('Switch your wallet to PulseChain first');
}
async function connect(p) {
  try {
    const [a] = await p.request({ method: 'eth_requestAccounts' });
    await onChain(p);
    if (!heard.has(p) && p.on) { heard.add(p); p.on('accountsChanged', l => { if (state.provider !== p) return; state.account = l[0] ? l[0].toLowerCase() : null; accountChanged(); }); }
    state.provider = p; state.account = a.toLowerCase(); $('wallets').close(); accountChanged();
  } catch (e) { $('wallet-list').append(el('p', { className: 'hint bad' }, rejected(e) ? 'Connection cancelled.' : plain(e))); }
}
function accountChanged() {
  $('connect').textContent = state.account ? short(state.account) : 'Connect wallet';
  const page = current();
  if (page === 'sort' && state.account && !(state.run && !state.run.done) && (!state.scan || state.scan.owner !== state.account)) startScan(state.account);
  else if (state.scan) drawTicket();
  if (page === 'swap') loadSwap();
  if (page === 'stake') loadStake();
  if (page === 'pools') loadPools();
}

/* ---------- transactions ---------- */
// Quick questions to the wallet. If the extension has lost touch with the page they never come back, so stop waiting and say so.
const ask = (p, method) => Promise.race([p.request({ method }), P.sleep(12000).then(() => { throw new Error('Your wallet is not answering. Reload this page, unlock the wallet and connect again'); })]);
const errText = e => { const m = e && (e.shortMessage || (e.data && (e.data.message || (e.data.originalError && e.data.originalError.message))) || e.message) || (typeof e === 'string' ? e : ''); return e && e.code === -32002 ? 'Your wallet already has a request open. Open the wallet and answer it first' : String(m || (e && e.code ? `The wallet gave error ${e.code}` : '')); };
const rejected = e => e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''));
const plain = e => { const m = errText(e).replace(/execution reverted:?\s*/i, '').trim(); return m ? m.slice(0, 140) : 'The transaction would fail'; };
const txError = e => e instanceof Pending ? 'Not confirmed yet. Check the explorer before trying again.' : rejected(e) ? 'Cancelled.' : plain(e);
/* The progress window: one row per transaction, moved along by send() and approve(). */
let tx = null;
const txGoing = () => tx && !tx.end && (drawTx(), $('tx').open || $('tx').showModal(), true);
const txRow = (st, sub, hash) => { if (!tx || tx.end) return; Object.assign(tx.rows[tx.at], { st, sub, hash: hash || tx.rows[tx.at].hash }); tx.asked = /in your wallet/.test(sub) ? Date.now() : 0; tx.sent = st === 'now' && hash ? Date.now() : 0; drawTx(); };
async function withTx(title, done, fn) {
  if (txGoing()) throw new Error('Finish the transaction already running first');
  if (state.run && !state.run.done) throw new Error('Wait for the sale on the Sort page to finish first');
  const t = tx = { title, rows: [{ text: title, st: 'now', sub: 'Getting it ready' }], at: 0, sent: 0, end: '' };
  drawTx(); $('tx').showModal(); const tick = setInterval(() => tx === t && (t.sent || t.asked) && drawTx(), 1000);
  try { const got = await fn(); t.end = 'ok'; t.title = typeof got === 'string' ? got : done; return got; }
  catch (e) {
    const row = t.rows[t.at], before = t.rows.slice(0, t.at).some(x => x.st === 'ok'), late = e instanceof Pending;
    Object.assign(row, { st: late || !rejected(e) ? 'bad' : 'skip-step', sub: rejected(e) ? 'You cancelled this in your wallet.' : late ? 'Not confirmed yet. Check it on the explorer before trying again.' : plain(e), hash: e.hash || row.hash });
    t.end = 'bad'; t.title = late ? 'Still waiting' : rejected(e) ? 'Cancelled' : 'It did not go through';
    if (before && !late) t.note = 'The approval went through but the last step did not. You can try again.';
    throw e;
  } finally { clearInterval(tick); t.sent = 0; t.asked = 0; drawTx(); }
}
function drawTx() {
  const t = tx, stage = t.end || (t.sent ? 'sent' : 'wait'), secs = t.sent ? Math.floor((Date.now() - t.sent) / 1000) : 0;
  $('tx').dataset.stage = stage; $('tx-title').textContent = t.title;
  $('tx-body').replaceChildren(el('ul', { className: 'steps' }, t.rows.map((x, i) => el('li', { className: x.st }, el('i', { 'aria-hidden': 'true' }), el('div', {}, x.text, el('small', {}, x.sub, i === t.at && secs > 2 ? ` ${secs} seconds so far.` : '', x.hash ? [' ', out(`${SCAN}/tx/${x.hash}`, 'View')] : null))))),
    ...(t.asked && Date.now() - t.asked > 15000 ? [el('p', { className: 'note' }, 'No wallet window? Click the wallet’s icon in your browser and look for a waiting request. If there is none, reload this page and try again. Nothing is sent until you confirm.')] : []),
    ...(t.note ? [el('p', { className: 'note' }, t.note)] : []), ...(stage === 'sent' ? [el('p', { className: 'hint' }, 'You can hide this. The transaction carries on, but keep the page open.')] : []));
  const say = t.rows[t.at].text + '. ' + (t.end ? t.title : t.rows[t.at].sub); if ($('tx-say').textContent !== say) $('tx-say').textContent = say; // read aloud once per change, not every second
  $('tx-close').textContent = !t.end ? 'Hide' : t.end === 'ok' ? 'Done' : 'Close'; $('tx-close').className = 'btn wide' + (t.end === 'ok' ? '' : ' ghost');
}
class Pending extends Error { constructor(h) { super('Still waiting for PulseChain to confirm'); this.hash = h; } }
async function send(tx) {
  const p = state.provider, from = state.account;
  txRow('now', 'Checking it will work');
  await onChain(p);
  const [now] = await ask(p, 'eth_accounts');
  if (!now || now.toLowerCase() !== from) throw new Error('The connected account changed');
  const t = { from, to: tx.to, data: tx.data, value: '0x' + (tx.value || 0n).toString(16) };
  const gas = BigInt(await rpc('eth_estimateGas', [t])); // also catches a transaction that would fail
  txRow('now', 'Confirm it in your wallet');
  const hash = await p.request({ method: 'eth_sendTransaction', params: [{ ...t, gas: '0x' + (gas * 15n / 10n).toString(16) }] });
  txRow('now', 'Sent. PulseChain is processing it, usually in 10 to 30 seconds.', hash);
  for (let i = 0; i < 120; i++) {
    await P.sleep(2500);
    let r = null; try { r = await rpc('eth_getTransactionReceipt', [hash]); } catch {}
    if (r) { if (BigInt(r.status) !== 1n) throw Object.assign(new Error('The transaction failed on PulseChain'), { hash }); txRow('ok', 'Confirmed', hash); return { hash, logs: r.logs }; }
  }
  throw new Pending(hash);
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const tAddr = t => '0x' + t.slice(26).toLowerCase();
const T_OUT = P.topic('Withdrawal(address,uint256)'), T_MOVE = P.topic('Transfer(address,address,uint256)');
const plsFrom = (logs, src) => logs.filter(l => same(l.address, A.WPLS) && l.topics[0] === T_OUT && tAddr(l.topics[1]) === src).reduce((s, l) => s + BigInt(l.data), 0n);
const tokenTo = (logs, token, who) => logs.filter(l => same(l.address, token) && l.topics[0] === T_MOVE && tAddr(l.topics[2]) === who).reduce((s, l) => s + BigInt(l.data), 0n);
const read = async (to, sig, ...a) => P.num(await view(to, call(sig, ...a)));
const plsBal = async () => BigInt(await rpc('eth_getBalance', [state.account, 'latest']));
async function approve(token, spender, amt) {
  if (await read(token, 'allowance(address,address)', state.account, spender) >= amt) return;
  const data = call('approve(address,uint256)', spender, amt), known = P.SWAP.find(c => c.addr === token);
  if (tx && !tx.end) { tx.rows[tx.at].st = 'todo'; tx.rows[tx.at].sub = 'After the approval'; tx.rows.splice(tx.at, 0, { text: known ? `Approve ${amount(amt, known.dec)} ${known.sym}` : 'Approve your pool share', st: 'now', sub: 'Getting it ready' }); drawTx(); }
  try { await view(token, data, state.account); } catch (e) { if (!(e instanceof P.Reverted)) throw e; await send({ to: token, data: call('approve(address,uint256)', spender, 0n) }); }
  await send({ to: token, data });
  if (tx && !tx.end) { tx.at++; txRow('now', 'Getting it ready'); }
}

function step(text) { const s = { text, st: 'now', sub: '' }; state.run.steps.push(s); drawRun(); return s; }
function mark(s, st, sub = '', hash) { Object.assign(s, { st, sub, hash }); drawRun(); }
// Returns 'stop' when the whole run should end.
function failed(s, e) {
  if (e instanceof Pending) { mark(s, 'bad', 'Not confirmed yet. Check it on the explorer before trying again.', e.hash); return 'stop'; }
  if (e instanceof P.Offline) { mark(s, 'bad', 'Lost contact with PulseChain. Nothing more was sent.'); return 'stop'; }
  if (rejected(e)) { mark(s, 'skip-step', 'You cancelled this one'); return 'skip'; }
  mark(s, 'skip-step', 'Skipped. ' + plain(e), e.hash); return /account changed|Switch your wallet/.test(e.message) ? 'stop' : 'skip';
}
async function sellOne(t) {
  const s = step(`Sell ${t.symbol.slice(0, 24)}`);
  try {
    const me = state.account, bal = await read(t.address, 'balanceOf(address)', me);
    if (!bal) { mark(s, 'skip-step', 'Already gone'); return; }
    if (t.address === A.WPLS) { const r = await send({ to: t.address, data: call('withdraw(uint256)', bal) }); const got = plsFrom(r.logs, me); state.run.got += got; state.run.sold.push(t.address); mark(s, 'ok', `${amount(got)} PLS`, r.hash); return; }
    let [q] = await P.bestRoutes([{ from: t.address, to: A.WPLS, amt: bal }]);
    if (!q.router) { if (q.unknown) throw new P.Offline('no answer'); throw new Error('Its pool has gone'); }
    if (q.out < t.pls * bal / t.balance * 9n / 10n) throw new Error('The price dropped more than 10% since the check');
    mark(s, 'now', 'Approve the exact amount in your wallet'); await approve(t.address, q.router, bal);
    // Approving takes time, so price it again on the approved exchange before selling.
    const fresh = P.words(await view(q.router, call('getAmountsOut(uint256,address[])', bal, q.path)));
    const quote = BigInt('0x' + fresh[fresh.length - 1]);
    if (quote < q.out * BigInt(100 - state.slip) / 100n) throw new Error('The price moved while you were approving');
    const min = quote * BigInt(Math.round((1 - (t.tax || 0)) * 100)) / 100n * BigInt(100 - state.slip) / 100n;
    const data = P.sellData(bal, min, q.path, me);
    try { await view(q.router, data, me); } catch (e) { if (e instanceof P.Offline) throw e; throw new Error('The sale would fail, so it was not sent'); }
    mark(s, 'now', 'Confirm the sale in your wallet');
    const r = await send({ to: q.router, data }), got = plsFrom(r.logs, q.router);
    state.run.got += got; state.run.sold.push(t.address); mark(s, 'ok', `${amount(got)} PLS on ${q.venue}`, r.hash);
  } catch (e) { return failed(s, e); }
}
async function buyCoin() {
  const run = state.run, coin = target(run.get, run.coin), me = state.account, gp = BigInt(await rpc('eth_gasPrice'));
  const spare = await plsBal() - 700000n * gp * 3n / 2n; // keep enough for the remaining steps
  const spend = run.got < spare ? run.got : spare;
  const s = step('Buy ' + coin.sym);
  try {
    if (spend <= 0n) { mark(s, 'skip-step', 'Your PLS is needed for network fees, so you kept it'); return; }
    const q = await P.buyRoute(spend, coin.addr);
    if (!q.router) throw new Error(`No ${coin.sym} quote. You kept your PLS`);
    if ((q.impact || 0) > run.impact + 0.05) throw new Error(`The ${coin.sym} price moved too far. You kept your PLS`);
    const data = call('swapExactETHForTokens(uint256,address[],address,uint256)', q.out * BigInt(100 - state.slip) / 100n, q.path, me, Math.floor(Date.now() / 1000) + 1200);
    mark(s, 'now', 'Confirm in your wallet');
    const r = await send({ to: q.router, data, value: spend }); run.bought = tokenTo(r.logs, coin.addr, me);
    mark(s, 'ok', `${amount(run.bought, coin.dec)} ${coin.sym} for ${amount(spend)} PLS`, r.hash); return true;
  } catch (e) { failed(s, e); }
}
async function sell(list) {
  if (txGoing()) return;
  const get = state.get;
  state.run = { steps: [], got: 0n, bought: 0n, sold: [], done: false, stop: false, get, coin: state.coin, impact: state.buy && state.buy.impact || 0 };
  drawList(); drawRun();
  try {
    const first = list[0].gas; // later sales are paid for by earlier ones
    if (await plsBal() < first) { mark(step('Check network fee'), 'bad', `You need about ${amount(first)} PLS in this wallet to start`); return; }
    for (const t of list) { if (state.run.stop) break; if (await sellOne(t) === 'stop') { state.run.halt = true; break; } }
    if (get !== 'PLS' && state.run.got > 0n && !state.run.halt && !state.run.stop && await buyCoin()) {
      const amt = state.run.bought;
      if (get === 'STAKE') { const s = step('Stake PRGX'); try { const to = P.STAKE || A.STAKING; await approve(A.PRGX, to, amt); const r = await send({ to, data: call('stake(uint256)', amt) }); mark(s, 'ok', `${amount(amt)} PRGX staked`, r.hash); state.run.staked = true; } catch (e) { failed(s, e); } }
      if (get === 'BURN') { const s = step('Burn PRGX'); try { const r = await send({ to: A.PRGX, data: call('burn(uint256)', amt) }); mark(s, 'ok', `${amount(amt)} PRGX destroyed`, r.hash); state.run.burned = true; } catch (e) { failed(s, e); } }
    }
  } catch (e) { failed(step('Run stopped'), e); }
  finally {
    const gone = new Set(state.run.sold);
    state.scan.tokens = state.scan.tokens.filter(t => !gone.has(t.address)); gone.forEach(a => state.picked.delete(a));
    state.run.done = true; draw();
  }
}
function drawRun() {
  const r = state.run, n = r.sold.length, c = r.clear;
  const kids = [el('h2', {}, !r.done ? `${c ? 'Clearing out' : 'Selling'}. Keep this page open` : n ? `${n} token${n > 1 ? 's' : ''} ${c ? 'cleared out' : 'sold'}` : c ? 'Nothing was cleared out' : 'Nothing was sold')];
  if (r.done && c && r.burnt) kids.push(el('dl', { className: 'sums' }, el('dt', {}, 'Burned'), el('dd', { className: 'big' }, `${amount(r.burnt)} PRGX`)));
  if (r.done && n && !c) kids.push(el('dl', { className: 'sums' }, el('dt', {}, 'Sold for'), el('dd', { className: 'big' }, `${amount(r.got)} PLS`), r.bought ? [el('dt', {}, r.burned ? 'Burned' : r.staked ? 'Staked' : 'Bought'), el('dd', {}, `${amount(r.bought, target(r.get, r.coin).dec)} ${target(r.get, r.coin).sym}`)] : []));
  kids.push(el('ul', { className: 'steps', 'aria-live': 'polite' }, r.steps.map(s => el('li', { className: s.st }, el('i', { 'aria-hidden': 'true' }), el('div', {}, s.text, el('small', {}, s.sub, s.hash ? [' ', out(`${SCAN}/tx/${s.hash}`, 'View')] : null))))));
  if (!r.done) kids.push(el('button', { className: 'btn ghost wide', type: 'button', disabled: r.stop, on: { click: () => { r.stop = true; drawRun(); } } }, r.stop ? 'Stopping after this token' : 'Stop after this token'));
  else {
    kids.push(el('button', { className: 'btn wide', type: 'button', on: { click: () => startScan(state.account) } }, 'Check wallet again'));
    if (n) { const what = `I just cleared ${n} junk token${n > 1 ? 's' : ''} out of my PulseChain wallet with PurgeX${r.burned || c ? ` and burned ${amount(c ? r.burnt : r.bought)} PRGX` : ''}.`; kids.push(out(`https://x.com/intent/post?text=${encodeURIComponent(what)}&url=${encodeURIComponent('https://purgex.xyz')}`, 'Post about it on X')); }
  }
  $('ticket').replaceChildren(...kids);
}

/* ---------- stake ---------- */
let stakeMsg = null;
async function loadStake() {
  const box = $('stake-body');
  if (!box.childElementCount) box.replaceChildren(el('p', {}, 'Reading the staking contract…'));
  try { state.proj = await P.project(state.account); } catch (e) { box.replaceChildren(el('p', { className: 'hint bad' }, plain(e)), el('button', { className: 'btn ghost', type: 'button', on: { click: loadStake } }, 'Try again')); return; }
  drawStake();
}
const act = (label, done, fn) => async e => {
  e && e.preventDefault();
  stakeMsg = [label + '. Check your wallet…']; drawStake(true);
  try { await withTx(label, done, fn); stakeMsg = [done + '.']; } catch (x) { stakeMsg = [txError(x), true]; }
  await loadStake();
};
function drawNewStake(busy) {
  const j = state.proj, f = j.farm, live = f.finish * 1000 > Date.now() && f.rate > 0n, dis = !!busy;
  const pool = el('div', { className: 'panel' }, el('h2', {}, 'The pool'), el('dl', { className: 'sums' }, [['Staked by everyone', amount(f.staked) + ' PRGX'], ['Paid out each day', live ? amount(f.rate * 86400n) + ' PRGX' : 'Nothing right now'], ...(live ? [['Rewards run until', new Date(f.finish * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })]] : [])].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
    el('p', {}, 'Rewards are paid into the contract before they are promised. Nobody, including PurgeX, can take staked PRGX or pause unstaking.'));
  const note = stakeMsg ? el('p', { className: 'hint' + (stakeMsg[1] ? ' bad' : ''), role: 'status' }, stakeMsg[0]) : null;
  const form = (id, label, max, btn, fn) => { const inp = el('input', { id, inputMode: 'decimal', placeholder: '0', autocomplete: 'off' }); return el('form', { noValidate: true, on: { submit: e => { e.preventDefault(); const v = toWei(inp.value); if (!v || v > max) { stakeMsg = [v ? 'That is more than you have.' : 'Enter an amount.', true]; return drawStake(); } act(`${btn} ${amount(v)} PRGX`, `${amount(v)} PRGX ${btn.toLowerCase()}d`, () => fn(v))(e); } } }, el('label', { htmlFor: id }, label), el('div', { className: 'field' }, inp, el('button', { className: 'btn ghost', type: 'button', disabled: dis, on: { click: () => { inp.value = exact(max, 18); } } }, 'Max'), el('button', { className: 'btn', type: 'submit', disabled: dis }, btn)), el('p', { className: 'hint' }, `${amount(max)} PRGX available`)); };
  const mine = el('div', { className: 'panel' }, el('h2', {}, 'Your stake'), !state.account ? [el('p', {}, 'Connect your wallet to see your stake and rewards.'), el('button', { className: 'btn', type: 'button', on: { click: openWallets } }, 'Connect wallet')] : [
    el('dl', { className: 'sums' }, el('dt', {}, 'Staked'), el('dd', { className: 'big' }, amount(f.mine) + ' PRGX'), el('dt', {}, 'Rewards built up'), el('dd', {}, amount(f.pending) + ' PRGX')),
    el('button', { className: 'btn ghost', type: 'button', disabled: dis || f.pending === 0n, on: { click: act('Claim rewards', 'Rewards claimed', () => send({ to: P.STAKE, data: call('getReward()') })) } }, 'Claim rewards'),
    form('st-in', 'Stake PRGX', j.balance, 'Stake', async v => { await approve(A.PRGX, P.STAKE, v); await send({ to: P.STAKE, data: call('stake(uint256)', v) }); }),
    form('st-out', 'Unstake PRGX', f.mine, 'Unstake', v => send({ to: P.STAKE, data: call('withdraw(uint256)', v) })), note]);
  const old = j.mine > 0n || j.pending > 0n ? el('div', { className: 'panel' }, el('h2', {}, 'Your old stake'), el('p', {}, 'This is in the original staking contract, which no longer pays new rewards. Take it out, then stake it here.'),
    el('dl', { className: 'sums' }, el('dt', {}, 'Staked'), el('dd', {}, amount(j.mine) + ' PRGX'), el('dt', {}, 'Rewards built up'), el('dd', {}, amount(j.pending) + ' PRGX')),
    el('div', { className: 'row' }, el('button', { className: 'btn', type: 'button', disabled: dis || j.mine === 0n, on: { click: act('Unstake everything', 'Everything is unstaked', () => send({ to: A.STAKING, data: call('withdrawAll()') })) } }, 'Unstake all'), el('button', { className: 'btn ghost', type: 'button', disabled: dis || j.pending === 0n || j.pending > j.rewards, on: { click: act('Claim rewards', 'Rewards claimed', () => send({ to: A.STAKING, data: call('claimReward()') })) } }, j.pending > j.rewards ? 'Pool too low to claim' : 'Claim rewards'))) : null;
  $('stake-body').replaceChildren(el('div', { className: 'stake-grid' }, mine, el('div', { className: 'stack' }, old, pool)));
}
function drawStake(busy) {
  if (state.proj.farm) return drawNewStake(busy);
  const j = state.proj, box = $('stake-body'), short_ = j.accrued > j.rewards;
  const risky = j.stakeOwner && BigInt(j.stakeOwner) > 1n && !same(j.stakeOwner, A.TREASURY);
  const facts = el('div', { className: 'panel' }, el('h2', {}, 'The pool'), el('dl', { className: 'sums' }, [['Staked by everyone', amount(j.staked) + ' PRGX'], ['Left to pay rewards', amount(j.rewards) + ' PRGX'], ['Paid out each day, if funded', amount(j.rate * 86400n) + ' PRGX']].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
    short_ ? el('p', { className: 'note' }, `The reward pool is short. ${amount(j.rewards)} PRGX is left, and at least ${amount(j.accrued)} has built up since the last claim. A claim bigger than what is left will fail until the pool is topped up. Unstaking still works.`) : null,
    risky ? el('p', { className: 'note' }, 'One wallet still controls this contract and is able to withdraw PRGX from it, including staked PRGX. Stake only what you accept that risk on.') : null);
  let mine;
  if (!state.account) mine = el('div', { className: 'panel' }, el('h2', {}, 'Your stake'), el('p', {}, 'Connect your wallet to see your stake and rewards.'), el('button', { className: 'btn', type: 'button', on: { click: openWallets } }, 'Connect wallet'));
  else {
    const form = (id, label, max, btn, fn) => { const inp = el('input', { id, inputMode: 'decimal', placeholder: '0', autocomplete: 'off' }); return el('form', { noValidate: true, on: { submit: e => { e.preventDefault(); const v = toWei(inp.value); if (!v || v > max) { stakeMsg = [v ? 'That is more than you have.' : 'Enter an amount.', true]; return drawStake(); } act(`${btn} ${amount(v)} PRGX`, `${amount(v)} PRGX ${btn.toLowerCase()}d`, () => fn(v))(e); } } }, el('label', { htmlFor: id }, label), el('div', { className: 'field' }, inp, el('button', { className: 'btn ghost', type: 'button', disabled: !!busy, on: { click: () => { inp.value = `${max / E18}.${(max % E18).toString().padStart(18, '0')}`; } } }, 'Max'), el('button', { className: 'btn', type: 'submit', disabled: !!busy || j.paused }, btn)), el('p', { className: 'hint' }, `${amount(max)} PRGX available`)); };
    mine = el('div', { className: 'panel' }, el('h2', {}, 'Your stake'),
      el('dl', { className: 'sums' }, el('dt', {}, 'Staked'), el('dd', { className: 'big' }, amount(j.mine) + ' PRGX'), el('dt', {}, 'Rewards built up'), el('dd', {}, amount(j.pending) + ' PRGX')),
      el('button', { className: 'btn ghost', type: 'button', disabled: !!busy || j.pending === 0n || j.pending > j.rewards, on: { click: act('Claim rewards', 'Rewards claimed', () => send({ to: A.STAKING, data: call('claimReward()') })) } }, j.pending > j.rewards ? 'Pool too low to claim' : 'Claim rewards'),
      form('st-in', 'Stake PRGX', j.balance, 'Stake', async v => { await approve(A.PRGX, A.STAKING, v); await send({ to: A.STAKING, data: call('stake(uint256)', v) }); }),
      form('st-out', 'Unstake PRGX', j.mine, 'Unstake', v => send({ to: A.STAKING, data: call('withdraw(uint256)', v) })),
      j.mine > 0n ? el('button', { className: 'btn', type: 'button', disabled: !!busy, on: { click: act('Unstake everything', 'Everything is unstaked', () => send({ to: A.STAKING, data: call('withdrawAll()') })) } }, `Unstake all ${amount(j.mine)} PRGX`) : null,
      stakeMsg ? el('p', { className: 'hint' + (stakeMsg[1] ? ' bad' : ''), role: 'status' }, stakeMsg[0]) : null);
  }
  box.replaceChildren(el('div', { className: 'stake-grid' }, mine, facts));
}

/* ---------- swap ---------- */
const sw = { from: 'PLS', to: 'PRGX', amt: '', q: null, sure: false, bal: {}, gp: 0n, busy: false, msg: null, no: 0, timer: 0 };
const coinOf = s => P.SWAP.find(c => c.sym === s);
const swapGas = q => BigInt(120000 + 110000 * (q ? q.path.length : 2));
async function loadSwap() {
  drawSwap();
  const me = state.account;
  try {
    const [gp, pls, r] = await Promise.all([rpc('eth_gasPrice'), me ? rpc('eth_getBalance', [me, 'latest']) : '0x0', me ? P.multi(P.SWAP.map(c => [c.addr, call('balanceOf(address)', me)])) : []]);
    if (me !== state.account) return;
    sw.gp = BigInt(gp); sw.bal = {}; r.forEach((x, i) => { const c = P.SWAP[i]; sw.bal[c.sym] = c.native ? BigInt(pls) : x.ok ? P.num(x.data) : null; });
  } catch (e) { sw.msg = [plain(e), true]; }
  if (!sw.busy) drawSwap();
}
const swapMax = c => { const b = sw.bal[c.sym] || 0n, keep = c.native ? 600000n * sw.gp : 0n; return b > keep ? b - keep : 0n; };
function askSwap(quiet) {
  clearTimeout(sw.timer); const no = ++sw.no, a = coinOf(sw.from), b = coinOf(sw.to), v = parse(sw.amt, a.dec);
  if (!quiet) { sw.q = null; sw.sure = false; } showQuote(); if (!v) return;
  sw.timer = setTimeout(async () => {
    let q; try { q = await P.swapRoute(a.addr, b.addr, v); if (!q.out) q = { err: q.unknown ? 'PulseChain is not answering. Trying again soon.' : 'Nobody trades that amount of these two coins.' }; } catch (e) { q = { err: plain(e) }; }
    if (no !== sw.no || sw.busy) return; sw.q = q; showQuote();
    sw.timer = setTimeout(() => { if (current() === 'swap' && !sw.busy && no === sw.no) askSwap(true); }, 20000); // keep the price fresh
  }, quiet ? 0 : 300);
}
function showQuote() {
  const box = $('sw-quote'); if (!box) return;
  const a = coinOf(sw.from), b = coinOf(sw.to), v = parse(sw.amt, a.dec), q = sw.q, on = !!state.account, big = q && (q.impact || 0) > 0.15, over = on && v && sw.bal[a.sym] !== undefined && v > swapMax(a);
  const kids = [];
  if (!v) kids.push(el('p', { className: 'hint' }, 'Enter an amount to see the price.'));
  else if (!q) kids.push(el('p', { className: 'hint' }, 'Finding the best price…'));
  else if (q.err) kids.push(el('p', { className: 'hint bad' }, q.err));
  else {
    const names = q.path.map(x => (P.SWAP.find(c => c.addr === x) || { sym: '?' }).sym), one = Number(q.out) / 10 ** b.dec / (Number(v) / 10 ** a.dec), flip = one < 0.001;
    const rate = flip ? `1 ${b.sym} = ${(1 / one).toLocaleString('en', { maximumSignificantDigits: 5 })} ${a.sym}` : `1 ${a.sym} = ${one.toLocaleString('en', { maximumSignificantDigits: 5 })} ${b.sym}`;
    kids.push(el('dl', { className: 'sums' }, [['You get about', `${amount(q.out, b.dec)} ${b.sym}`], ['At least', `${amount(q.out * BigInt(100 - state.slip) / 100n, b.dec)} ${b.sym}`], ['Price', rate], ['Lost to price movement', q.impact === undefined ? 'Too small to measure' : `${(q.impact * 100).toFixed(1)}%`], ['Route', `${q.venue}: ${names.join(' to ')}`], ['Network cost, about', sw.gp ? `${amount(swapGas(q) * sw.gp)} PLS` : '']].filter(r => r[1]).flatMap(([k, t], i) => [el('dt', {}, k), el('dd', { className: i ? '' : 'big' }, t)])));
    if ((q.impact || 0) > 0.05) kids.push(el('p', { className: 'note' }, `The pools for this pair are small, so an amount this size moves the price a lot. A smaller swap gets a better rate.`));
    if (big) kids.push(el('label', { className: 'opt' }, el('input', { type: 'checkbox', checked: sw.sure, on: { change: e => { sw.sure = e.target.checked; showQuote(); } } }), `Swap anyway and lose about ${Math.round(q.impact * 100)}%`));
  }
  if (over) kids.push(el('p', { className: 'hint bad' }, `You have ${amount(swapMax(a), a.dec)} ${a.sym} to use${a.native ? ' after keeping some for network fees' : ''}.`));
  box.replaceChildren(...kids);
  const btn = $('sw-go'); if (btn) { btn.disabled = sw.busy || !v || !q || !!q.err || over || (big && !sw.sure); btn.textContent = sw.busy ? 'Swapping…' : `Swap ${a.sym} for ${b.sym}`; }
}
function drawSwap() {
  const a = coinOf(sw.from), b = coinOf(sw.to), on = !!state.account;
  const pick = (id, side, other) => el('select', { id, disabled: sw.busy, on: { change: e => { const was = sw[side]; sw[side] = e.target.value; if (sw[side] === sw[other]) sw[other] = was; if (side === 'from') sw.amt = ''; sw.msg = null; drawSwap(); askSwap(); } } }, P.SWAP.map(c => el('option', { value: c.sym, selected: c.sym === sw[side] }, c.sym === 'DAI' ? 'DAI (bridged)' : c.sym)));
  const inp = el('input', { id: 'sw-amt', inputMode: 'decimal', autocomplete: 'off', placeholder: '0', value: sw.amt, disabled: sw.busy, on: { input: e => { sw.amt = e.target.value; sw.msg = null; askSwap(); } } });
  const have = c => on ? el('p', { className: 'hint' }, sw.bal[c.sym] === undefined ? 'Reading your balance…' : sw.bal[c.sym] === null ? 'Balance unavailable' : `${amount(sw.bal[c.sym], c.dec)} ${c.sym} in your wallet`) : null;
  $('swap-body').replaceChildren(el('div', { className: 'panel swap' }, el('form', { noValidate: true, on: { submit: e => { e.preventDefault(); if (!$('sw-go').disabled) doSwap(); } } },
    el('label', { htmlFor: 'sw-amt' }, 'You pay'), el('div', { className: 'field' }, inp, on ? el('button', { className: 'btn ghost', type: 'button', disabled: sw.busy, on: { click: () => { sw.amt = exact(swapMax(a), a.dec); drawSwap(); askSwap(); } } }, 'Max') : null, el('label', { className: 'sr', htmlFor: 'sw-from' }, 'Coin you pay with'), pick('sw-from', 'from', 'to')), have(a),
    el('button', { className: 'link', type: 'button', disabled: sw.busy, on: { click: () => { [sw.from, sw.to] = [sw.to, sw.from]; sw.amt = ''; sw.msg = null; drawSwap(); askSwap(); } } }, 'Switch the two coins'),
    el('label', { htmlFor: 'sw-to' }, 'You get'), pick('sw-to', 'to', 'from'), have(b), el('div', { id: 'sw-quote', 'aria-live': 'polite' }),
    el('label', {}, 'Cancel if the price drops more than ', el('select', { disabled: sw.busy, on: { change: e => { state.slip = +e.target.value; showQuote(); } } }, [1, 2, 5].map(n => el('option', { value: n, selected: state.slip === n }, n + '%')))),
    on ? el('button', { className: 'btn wide', id: 'sw-go', type: 'submit' }, 'Swap') : el('button', { className: 'btn wide', type: 'button', on: { click: openWallets } }, 'Connect wallet to swap'),
    on && !a.native ? el('p', { className: 'hint' }, 'You may need to sign twice: once to approve this exact amount, then the swap.') : null),
    sw.msg ? el('p', { className: 'hint' + (sw.msg[1] ? ' bad' : ''), role: 'status' }, ...sw.msg[0] instanceof Array ? sw.msg[0] : [sw.msg[0]]) : null));
  showQuote();
}
async function doSwap() {
  const me = state.account, a = coinOf(sw.from), b = coinOf(sw.to), v = parse(sw.amt, a.dec), seen = sw.q.out;
  sw.busy = true; sw.no++; clearTimeout(sw.timer); sw.msg = ['Check your wallet…']; drawSwap();
  const q = sw.q;
  try { await withTx(`Swap ${sw.amt} ${a.sym} for ${b.sym}`, 'Done', async () => {
    if (!a.native) await approve(a.addr, q.router, v);
    // Price the same route again: time may have passed, and the approval belongs to this exchange.
    const w = P.words(await view(q.router, call('getAmountsOut(uint256,address[])', v, q.path))), out = BigInt('0x' + w[w.length - 1]);
    if (out < less(seen)) throw new Error('The price moved. Check the new price and try again');
    const min = less(out), end = deadline();
    const tx = a.native ? { value: v, data: call('swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)', min, q.path, me, end) }
      : { data: call(b.native ? 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)' : 'swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', v, min, q.path, me, end) };
    const r = await send({ to: q.router, ...tx }), got = b.native ? plsFrom(r.logs, q.router) : tokenTo(r.logs, b.addr, me);
    sw.msg = [[`Done. You got ${amount(got, b.dec)} ${b.sym}. `, out_(r.hash)]]; sw.amt = ''; return `You got ${amount(got, b.dec)} ${b.sym}`; });
  } catch (e) { sw.msg = [e instanceof Pending ? 'Not confirmed yet. Check the explorer before trying again.' : rejected(e) ? 'Cancelled. Nothing was swapped.' : plain(e), true]; }
  sw.busy = false; sw.q = null; sw.sure = false; await loadSwap(); if (sw.amt) askSwap();
}
const out_ = h => out(`${SCAN}/tx/${h}`, 'View');

/* ---------- pools ---------- */
const pl = { one: !!P.ZAP, pay: 'PLS', inOne: '', quote: null, list: null, id: 'PLS', msg: null, busy: false, inA: '', inB: '' };
const parse = (s, dec) => { const m = /^(\d*)(?:\.(\d*))?$/.exec(String(s).replace(/,/g, '').trim()); return m && (m[1] || m[2]) ? BigInt(m[1] || 0) * 10n ** BigInt(dec) + BigInt((m[2] || '').slice(0, dec).padEnd(dec, '0') || 0) : null; };
const exact = (v, dec) => { const s = v.toString().padStart(dec + 1, '0'), f = s.slice(-dec).replace(/0+$/, ''); return s.slice(0, -dec) + (f ? '.' + f : ''); };
const deadline = () => Math.floor(Date.now() / 1000) + 1200;
async function loadPools() {
  const box = $('pools-body');
  if (!pl.list) box.replaceChildren(el('p', {}, 'Reading the pools…'));
  try { pl.list = await P.pools(state.account); } catch (e) { box.replaceChildren(el('p', { className: 'hint bad' }, plain(e)), el('button', { className: 'btn ghost', type: 'button', on: { click: loadPools } }, 'Try again')); return; }
  drawPools();
}
async function poolAct(label, fn) {
  if (pl.busy) return;
  pl.busy = true; pl.msg = [label + '. Check your wallet…']; drawPools();
  try { await withTx(label, 'Done', fn); pl.msg = ['Done.']; pl.inA = pl.inB = pl.inOne = ''; } catch (e) { pl.msg = [txError(e), true]; }
  pl.busy = false; await loadPools();
}
const less = v => v * BigInt(100 - state.slip) / 100n;
async function addTo(p, coinAmt, prgxAmt) {
  const me = state.account;
  await approve(A.PRGX, P.V2, prgxAmt);
  if (p.native) return send({ to: P.V2, value: coinAmt, data: call('addLiquidityETH(address,uint256,uint256,uint256,address,uint256)', A.PRGX, prgxAmt, less(prgxAmt), less(coinAmt), me, deadline()) });
  await approve(p.coin, P.V2, coinAmt);
  return send({ to: P.V2, data: call('addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)', A.PRGX, p.coin, prgxAmt, coinAmt, less(prgxAmt), less(coinAmt), me, deadline()) });
}
async function removeFrom(p, lp) {
  const me = state.account; await approve(p.pair, P.V2, lp);
  const [now] = (await P.pools(me)).filter(x => x.id === p.id); // fresh amounts for the minimums
  const minP = less(now.prgx * lp / now.supply), minC = less(now.other * lp / now.supply);
  return send({ to: P.V2, data: p.native ? call('removeLiquidityETH(address,uint256,uint256,uint256,address,uint256)', A.PRGX, lp, minP, minC, me, deadline()) : call('removeLiquidity(address,address,uint256,uint256,uint256,address,uint256)', A.PRGX, p.coin, lp, minP, minC, me, deadline()) });
}
// Which coins can pay on their own: PLS, PRGX, or the pool's other coin.
const payers = p => [['PLS', 18, p.plsBal], ['PRGX', 18, p.prgxBal], ...(p.native ? [] : [[p.id, p.dec, p.coinBal]])];
let zapTimer, zapNo = 0;
function zapForm(p) {
  if (!payers(p).some(x => x[0] === pl.pay)) pl.pay = 'PLS';
  const [sym, dec, bal] = payers(p).find(x => x[0] === pl.pay), keep = sym === 'PLS' ? 1500n * E18 : 0n, max = bal > keep ? bal - keep : 0n;
  const inp = el('input', { id: 'zap-in', inputMode: 'decimal', autocomplete: 'off', placeholder: '0', value: pl.inOne }), info = el('div', { 'aria-live': 'polite' });
  const btn = el('button', { className: 'btn', type: 'submit', disabled: true }, 'Add to pool');
  const show = () => {
    const q = pl.quote; btn.disabled = pl.busy || !q || !q.share;
    if (!q) return info.replaceChildren(el('p', { className: 'hint' }, `About half your ${sym} is swapped${sym === 'PLS' && !p.native ? `, by way of ${p.id},` : ''} so you hold both sides. Leftovers come back to you.`));
    if (q.err) return info.replaceChildren(el('p', { className: 'hint bad' }, q.err));
    info.replaceChildren(el('dl', { className: 'sums' }, el('dt', {}, 'Your share of the pool'), el('dd', {}, (Number(q.share) / Number(p.supply + q.share) * 100).toFixed(2) + '%'), el('dt', {}, 'Lost to the swap'), el('dd', {}, (q.loss * 100).toFixed(1) + '%')),
      ...(q.loss > 0.05 ? [el('p', { className: 'note' }, 'This is a lot for a pool this size. A smaller amount, or adding both coins yourself, costs you less.')] : []));
  };
  const ask = () => {
    clearTimeout(zapTimer); pl.quote = null; const no = ++zapNo, v = parse(pl.inOne, dec); show();
    if (!v) return;
    if (v > max) { pl.quote = { err: `You have ${amount(max, dec)} ${sym} to use${keep ? ' after keeping some for network fees' : ''}.` }; return show(); }
    zapTimer = setTimeout(async () => { let q; try { q = await P.zapQuote(p, sym, v); if (!q.share) q = { err: 'That is too small to add.' }; } catch (e) { q = { err: plain(e) }; } if (no === zapNo) { pl.quote = q; show(); } }, 250);
  };
  inp.addEventListener('input', () => { pl.inOne = inp.value; ask(); });
  if (pl.inOne && !pl.busy) ask(); else show();
  return el('form', { noValidate: true, on: { submit: e => { e.preventDefault(); const v = parse(pl.inOne, dec); if (v && pl.quote && pl.quote.share) { const seen = pl.quote.share; poolAct(`Adding ${sym} to PRGX + ${p.id}`, () => zapInto(p, sym, v, seen)); } } } },
    el('label', { htmlFor: 'zap-pay' }, 'Pay with'), el('select', { id: 'zap-pay', disabled: pl.busy, on: { change: e => { pl.pay = e.target.value; pl.inOne = ''; pl.quote = null; drawPools(); } } }, payers(p).map(x => el('option', { value: x[0], selected: x[0] === sym }, x[0]))),
    el('label', { htmlFor: 'zap-in' }, 'Amount'), inp, el('p', { className: 'hint' }, `${amount(bal, dec)} ${sym} available`), info, el('div', { className: 'row' }, btn));
}
async function zapInto(p, sym, v, seen) {
  const token = sym === 'PLS' ? '0x' + '0'.repeat(40) : sym === 'PRGX' ? A.PRGX : p.coin;
  if (sym !== 'PLS') await approve(token, P.ZAP, v);
  const now = (await P.pools(state.account)).find(x => x.id === p.id), q = await P.zapQuote(now, sym, v); // price it again right before signing
  if (q.share < less(seen)) throw new Error('The price moved. Check the new numbers and try again');
  return send({ to: P.ZAP, value: sym === 'PLS' ? v : 0n, data: call('zap(address,address,uint256,uint256,uint256)', p.coin, token, sym === 'PLS' ? 0n : v, less(q.share), deadline()) });
}
function drawPools() {
  const box = $('pools-body'), list = pl.list, p = list.find(x => x.id === pl.id), on = !!state.account;
  const cards = el('div', { className: 'pool-tabs', role: 'group', 'aria-label': 'Pools' }, list.map(x => el('button', { type: 'button', className: 'pool-tab', 'aria-pressed': String(x.id === p.id), disabled: pl.busy, on: { click: () => { pl.id = x.id; pl.msg = null; pl.quote = null; pl.inA = pl.inB = pl.inOne = ''; drawPools(); } } },
    el('b', {}, `PRGX + ${x.id}`), el('span', {}, x.usd === null ? `${amount(x.other, x.dec)} ${x.id}` : `${money(x.usd * 2)} in the pool`), x.lp + x.staked > 0n ? el('span', { className: 'have' }, 'You have a share') : null)));
  const share = lp => [p.prgx * lp / p.supply, p.other * lp / p.supply];
  const keep = p.native ? 1500n * E18 : 0n, maxCoin = p.coinBal > keep ? p.coinBal - keep : 0n; // leave PLS for network fees
  let left;
  if (!on) left = el('div', { className: 'panel' }, el('h2', {}, 'Add to this pool'), el('p', {}, `Connect your wallet to add PRGX and ${p.id} together.`), el('button', { className: 'btn', type: 'button', on: { click: openWallets } }, 'Connect wallet'));
  else {
    const a = el('input', { id: 'pool-coin', inputMode: 'decimal', autocomplete: 'off', placeholder: '0', value: pl.inA }), b = el('input', { id: 'pool-prgx', inputMode: 'decimal', autocomplete: 'off', placeholder: '0', value: pl.inB }), info = el('p', { className: 'hint' });
    const tell = () => { const c = parse(pl.inA, p.dec), q = parse(pl.inB, 18); info.textContent = c && q ? `Your share of the pool would be about ${(Number(c) / Number(p.other + c) * 100).toFixed(2)}%.` : 'Fill in one amount and the other follows the pool price.'; };
    a.addEventListener('input', () => { pl.inA = a.value; const v = parse(a.value, p.dec); pl.inB = b.value = v ? exact(v * p.prgx / p.other, 18) : ''; tell(); });
    b.addEventListener('input', () => { pl.inB = b.value; const v = parse(b.value, 18); pl.inA = a.value = v ? exact(v * p.other / p.prgx, p.dec) : ''; tell(); });
    const max = () => { const byPrgx = p.prgxBal * p.other / p.prgx, v = byPrgx < maxCoin ? byPrgx : maxCoin; pl.inA = a.value = exact(v, p.dec); pl.inB = b.value = exact(v * p.prgx / p.other, 18); tell(); };
    tell();
    const go = e => { e.preventDefault(); const c = parse(pl.inA, p.dec), q = parse(pl.inB, 18); const bad = !c || !q ? 'Enter an amount.' : c > maxCoin ? `You have ${amount(maxCoin, p.dec)} ${p.id} to use${p.native ? ' after keeping some for network fees' : ''}.` : q > p.prgxBal ? `You need ${amount(q)} PRGX and have ${amount(p.prgxBal)}.` : ''; if (bad) { pl.msg = [bad, true]; return drawPools(); } poolAct(`Adding to PRGX + ${p.id}`, () => addTo(p, c, q)); };
    const both = el('form', { noValidate: true, on: { submit: go } },
      el('label', { htmlFor: 'pool-coin' }, p.id), a, el('p', { className: 'hint' }, `${amount(p.coinBal, p.dec)} available`), el('label', { htmlFor: 'pool-prgx' }, 'PRGX'), b, el('p', { className: 'hint' }, `${amount(p.prgxBal)} available`), info,
      el('div', { className: 'row' }, el('button', { className: 'btn', type: 'submit', disabled: pl.busy }, 'Add to pool'), el('button', { className: 'btn ghost', type: 'button', disabled: pl.busy, on: { click: max } }, 'Use the most I can')));
    const mode = P.ZAP ? el('div', { className: 'row', role: 'group', 'aria-label': 'How to add' }, [[true, 'Use one coin'], [false, 'Use both coins']].map(([v, t]) => el('button', { type: 'button', className: 'btn ghost pick', 'aria-pressed': String(pl.one === v), disabled: pl.busy, on: { click: () => { pl.one = v; pl.msg = null; drawPools(); } } }, t))) : null;
    left = el('div', { className: 'panel' }, el('h2', {}, 'Add to this pool'), mode, P.ZAP && pl.one ? zapForm(p) : both,
      pl.msg ? el('p', { className: 'hint' + (pl.msg[1] ? ' bad' : ''), role: 'status' }, pl.msg[0]) : null);
  }
  const mine = p.lp + p.staked, [sp, so] = share(mine), live = p.farm && p.finish * 1000 > Date.now() && p.rate > 0n;
  const right = el('div', { className: 'panel' }, el('h2', {}, 'Your share'), !on ? el('p', {}, 'Nothing to show until you connect.') : mine === 0n ? el('p', {}, 'You have no share of this pool yet.') : [
    el('dl', { className: 'sums' }, el('dt', {}, 'Worth right now'), el('dd', {}, `${amount(sp)} PRGX`), el('dt', {}, ''), el('dd', {}, `${amount(so, p.dec)} ${p.id}`), el('dt', {}, 'Share of the pool'), el('dd', {}, (Number(mine) / Number(p.supply) * 100).toFixed(2) + '%')),
    p.lp > 0n ? el('div', { className: 'row' }, [25n, 50n, 100n].map(n => el('button', { className: 'btn ghost', type: 'button', disabled: pl.busy, on: { click: () => poolAct(`Removing ${n}%`, () => removeFrom(p, p.lp * n / 100n)) } }, `Remove ${n}%`))) : null],
    el('h2', {}, 'Rewards'), el('p', {}, 'Every trade in this pool pays a 0.29% fee, and most of it goes to people with a share. It builds up inside your share by itself.'),
    !p.farm ? el('p', { className: 'hint' }, 'There are no extra PRGX rewards for this pool at the moment.') : [
      el('dl', { className: 'sums' }, el('dt', {}, 'Extra PRGX a day, shared by everyone staked'), el('dd', {}, live ? amount(p.rate * 86400n) : 'Finished'), live ? [el('dt', {}, 'Runs until'), el('dd', {}, new Date(p.finish * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))] : [], el('dt', {}, 'You have earned'), el('dd', {}, amount(p.earned) + ' PRGX')),
      on ? el('div', { className: 'row' }, p.lp > 0n && live ? el('button', { className: 'btn', type: 'button', disabled: pl.busy, on: { click: () => poolAct('Staking your share', async () => { await approve(p.pair, p.farm, p.lp); await send({ to: p.farm, data: call('stake(uint256)', p.lp) }); }) } }, 'Stake share for PRGX') : null,
        p.earned > 0n ? el('button', { className: 'btn ghost', type: 'button', disabled: pl.busy, on: { click: () => poolAct('Claiming PRGX', () => send({ to: p.farm, data: call('getReward()') })) } }, 'Claim PRGX') : null,
        p.staked > 0n ? el('button', { className: 'btn ghost', type: 'button', disabled: pl.busy, on: { click: () => poolAct('Unstaking your share', () => send({ to: p.farm, data: call('withdraw(uint256)', p.staked) })) } }, 'Unstake share') : null) : null]);
  box.replaceChildren(el('p', { className: 'note' }, `You can get back less than you put in, and fees or rewards may not make up for it. When people sell PRGX, the pool hands them ${p.id} and leaves you with more PRGX. A few wallets hold most PRGX, and not all of it is locked, so a large sale is possible at any time.`), cards, el('div', { className: 'stake-grid' }, left, right));
}

/* ---------- stats ---------- */
const sv = (tag, at = {}, ...kids) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) n.setAttribute(k, at[k]); n.append(...kids); return n; };
const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const cents = v => v === 0 ? '$0' : '$' + (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toFixed(3));
const niceTop = m => { const p = 10 ** Math.floor(Math.log10(m || 1)); return [1, 1.5, 2, 3, 4, 5, 8, 10].map(x => x * p).find(x => x >= m); };
const table = (head, rows) => el('details', { className: 'data' }, el('summary', {}, 'Show the numbers'), el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, head.map(x => el('th', { scope: 'col' }, x)))), el('tbody', {}, rows.map(r => el('tr', {}, r.map(x => el('td', {}, x))))))));
// One plot for both time charts: kind 'line' or 'columns'. pts: [{x label, v, tip}]
function plot(kind, pts, label) {
  const box = el('div', { className: 'plot' }), tip = el('div', { className: 'tip', hidden: true });
  const paint = () => {
    const W = Math.max(280, box.clientWidth || 600), H = 230, L = 52, R = 10, T = 12, B = 26, top = niceTop(Math.max(...pts.map(p => p.v)) || 1), iw = W - L - R, ih = H - T - B, n = pts.length;
    const X = i => kind === 'line' ? L + (n > 1 ? iw * i / (n - 1) : iw / 2) : L + iw * (i + .5) / n, Y = v => T + ih * (1 - v / top);
    const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': label, tabindex: 0 });
    for (let k = 0; k <= 4; k += 2) { const v = top * k / 4; svg.append(sv('line', { class: k ? 'grid' : 'axis', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), sv('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, cents(v))); }
    const every = Math.max(1, Math.ceil(n / Math.floor(iw / 90)));
    pts.forEach((p, i) => { if (i % every === 0 && X(i) < W - R - 24) svg.append(sv('text', { x: X(i), y: H - 6, 'text-anchor': i ? 'middle' : 'start' }, p.x)); });
    let hot;
    if (kind === 'line') {
      svg.append(sv('path', { class: 'line', d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.v).toFixed(1)}`).join('') }), sv('circle', { class: 'dot', r: 4.5, cx: X(n - 1), cy: Y(pts[n - 1].v) }));
      const cross = sv('line', { class: 'cross', y1: T, y2: T + ih }), d = sv('circle', { class: 'dot', r: 5 }); cross.style.display = d.style.display = 'none'; svg.append(cross, d);
      hot = i => { const s = i < 0 ? 'none' : ''; cross.style.display = d.style.display = s; if (i >= 0) { cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); d.setAttribute('cx', X(i)); d.setAttribute('cy', Y(pts[i].v)); } };
    } else {
      const bw = Math.max(2, Math.min(24, iw / n - 2)), bars = pts.map((p, i) => { const h = Math.max(p.v > 0 ? 1.5 : 0, ih * p.v / top), r = Math.min(4, bw / 2, h), x = X(i) - bw / 2, y = T + ih - h; return sv('path', { class: 'col', d: `M${x} ${T + ih}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + bw - r}Q${x + bw} ${y} ${x + bw} ${y + r}V${T + ih}Z` }); });
      svg.append(...bars); hot = i => bars.forEach((b, k) => b.classList.toggle('dim', i >= 0 && k !== i));
    }
    let at = -1;
    const show = i => { at = i; hot(i); tip.hidden = i < 0; if (i < 0) return; tip.replaceChildren(el('b', {}, pts[i].big), el('span', {}, pts[i].tip)); const x = X(i); tip.style.left = Math.min(Math.max(x, 70), W - 70) + 'px'; tip.style.top = Math.max(Y(pts[i].v) - 12, 46) + 'px'; };
    svg.addEventListener('pointermove', e => { const x = (e.clientX - svg.getBoundingClientRect().left) * W / svg.getBoundingClientRect().width; const i = kind === 'line' ? Math.round((x - L) / iw * (n - 1)) : Math.floor((x - L) / iw * n); show(Math.min(n - 1, Math.max(0, i))); });
    svg.addEventListener('pointerleave', () => show(-1)); svg.addEventListener('blur', () => show(-1));
    svg.addEventListener('keydown', e => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); show(Math.min(n - 1, Math.max(0, (at < 0 ? n : at) + s))); } });
    box.replaceChildren(svg, tip);
  };
  box.paint = paint; return box;
}
function hbars(rows, label) {
  const max = Math.max(...rows.map(r => r.v), 1e-12);
  return el('div', { className: 'hbars', role: 'list', 'aria-label': label }, rows.map(r => { const f = el('i'); f.style.width = Math.max(r.v / max * 100, r.v > 0 ? .6 : 0) + '%'; return el('div', { className: 'hbar', role: 'listitem' }, el('span', {}, r.name), el('span', { className: 'track' }, f), el('b', {}, r.text), el('small', {}, r.sub)); }));
}
let statsNo = 0, plots = [], histDays = 90;
new ResizeObserver(() => plots.forEach(p => p.isConnected && p.paint())).observe($('stats-body'));
const card = (title, sub, ...kids) => el('section', { className: 'panel chart' }, el('div', {}, el('h2', {}, title), sub ? el('p', { className: 'hint' }, sub) : null), ...kids);
function drawHistory(h) {
  const cut = histDays ? h.filter(x => x.t >= h[h.length - 1].t - histDays * 864e5) : h;
  const line = plot('line', cut.map(x => ({ x: day(x.t), v: x.price * 1e6, big: cents(x.price * 1e6), tip: day(x.t) })), 'Price of one million PRGX by day');
  const weeks = new Map(); for (const x of h) { const d = new Date(x.t), m = x.t - ((d.getUTCDay() + 6) % 7) * 864e5; weeks.set(m, (weeks.get(m) || 0) + x.volume); }
  const wk = []; for (let t = Math.min(...weeks.keys()); t <= Math.max(...weeks.keys()); t += 7 * 864e5) wk.push([t, weeks.get(t) || 0]);
  const cols = plot('columns', wk.map(([t, v]) => ({ x: day(t), v, big: cents(v), tip: 'Week of ' + day(t) })), 'Dollars traded each week in the main pool');
  plots = [line, cols];
  const pick = el('div', { className: 'row', role: 'group', 'aria-label': 'Time shown' }, [[30, '30 days'], [90, '90 days'], [0, 'All']].map(([d, t]) => el('button', { type: 'button', className: 'btn ghost pick', 'aria-pressed': String(histDays === d), on: { click: () => { histDays = d; $('hist').replaceChildren(...drawHistory(h)); plots.forEach(p => p.paint()); } } }, t)));
  return [card('Price of 1 million PRGX', 'US dollars, end of each day, in the main PRGX and PLS pool.', pick, line, table(['Day', 'Price of 1M PRGX'], cut.map(x => [day(x.t), cents(x.price * 1e6)]).reverse())),
    card('Traded each week', 'US dollars, main pool only.', cols, table(['Week of', 'Traded'], wk.map(([t, v]) => [day(t), cents(v)]).reverse()))];
}
const sums = rows => el('dl', { className: 'sums' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
async function loadStats() {
  const no = ++statsNo, box = $('stats-body');
  if (!box.childElementCount) box.replaceChildren(el('p', {}, 'Reading the numbers…'));
  const [s, hold, hist] = await Promise.all([P.stats().catch(e => ({ err: plain(e) })), P.holders(), P.history().catch(e => ({ err: plain(e) }))]);
  if (no !== statsNo) return;
  if (s.err) { box.replaceChildren(el('p', { className: 'hint bad' }, s.err), el('button', { className: 'btn ghost', type: 'button', on: { click: loadStats } }, 'Try again')); return; }
  const n = v => Number(v) / 1e18, pct = v => { const x = n(v) / n(s.supply) * 100; return x > 0 && x < .1 ? 'under 0.1%' : x.toFixed(1) + '%'; }, main = s.pools.find(p => p.id === 'PLS'), price = s.usd && main ? main.pls * s.usd / n(main.prgx) * 1e6 : null, total = s.usd ? s.pools.reduce((a, p) => a + p.usd, 0) : null;
  const tile = (k, v, d) => el('div', { className: 'tile' }, el('dt', {}, k), el('dd', {}, v), d ? el('small', {}, d) : null);
  const where = [['In trading pools', s.inPools], ['Treasury', s.treasury], ['Locked until 31 March 2027', s.reserve], ['Staking contract', s.staking], ['Everyone’s wallets', s.wallets]].map(([name, v]) => ({ name, v: n(v), text: amount(v), sub: pct(v) })).sort((a, b) => b.v - a.v);
  const pools = [...s.pools].sort((a, b) => b.pls - a.pls).map(p => ({ name: 'PRGX + ' + p.id, v: p.pls, text: p.usd === null ? amount(BigInt(Math.round(p.pls)) * E18) + ' PLS' : money(p.usd), sub: amount(p.prgx) + ' PRGX' }));
  box.replaceChildren(el('dl', { className: 'tiles' }, tile('Price of 1M PRGX', price === null ? 'No price' : cents(price)), tile('In all pools', total === null ? 'No price' : money(total), 'Both coins together'), tile('PRGX burned', s.burned > 0n ? amount(s.burned) : 'None yet', s.burned > 0n ? 'Gone for good' : 'Clearing out junk burns PRGX'), tile('Wallets holding PRGX', hold === null ? 'Unknown' : hold.toLocaleString('en'))),
    el('div', { id: 'hist', className: 'charts' }, hist.err ? card('Price of 1 million PRGX', '', el('p', {}, hist.err + '. Everything else on this page is live.'), el('button', { className: 'btn ghost', type: 'button', on: { click: loadStats } }, 'Try again')) : drawHistory(hist)),
    el('div', { className: 'charts' }, card('Where all the PRGX is', `${amount(s.supply)} exist. No more can be made.`, hbars(where, 'Where all the PRGX is')), card('Size of each pool', 'What both coins in the pool are worth today.', hbars(pools, 'Size of each pool'))),
    el('div', { className: 'charts' },
      card('Treasury', `Moving anything out needs ${s.extra.required} of ${s.extra.signers} signatures.`, sums([['PRGX held', amount(s.treasury)], ['Share of all PRGX', pct(s.treasury)], ['At today’s pool price', price === null ? 'No price' : money(price * n(s.treasury) / 1e6)], ['PRVX held', amount(s.extra.prvx)], ['Sent out so far', s.extra.actions ? 'See its transactions' : 'Nothing']]), el('p', { className: 'hint' }, 'The pools are far too small to sell this much PRGX at that price.'), out(`${SCAN}/address/${A.TREASURY}`, 'See the treasury on the explorer')),
      card('Staking', s.stake.now ? 'The current contract, and what is still in the old one.' : 'What is in the staking contract.', sums(s.stake.now
        ? [['PRGX staked', amount(s.stake.now.staked)], ['Share of all PRGX', pct(s.stake.now.staked)], ['Rewards paid each day', s.stake.now.rate ? amount(s.stake.now.rate * 86400n) + ' PRGX' : 'None right now'], ['Still staked in the old contract', amount(s.stake.old)], ['Left there to pay rewards', amount(s.stake.left)]]
        : [['PRGX staked', amount(s.stake.old)], ['Share of all PRGX', pct(s.stake.old)], ['Left to pay rewards', amount(s.stake.left) + ' PRGX'], ['Rewards each day', s.stake.oldRate ? amount(s.stake.oldRate * 86400n) + ' PRGX' : 'Stopped']]), out(`${SCAN}/address/${P.STAKE || A.STAKING}`, 'See the staking contract on the explorer'))));
  if (hist.err) plots = []; plots.forEach(p => p.paint());
}

/* ---------- proof ---------- */
const LOCKS = [['Main PRGX/WPLS liquidity', '0xEA001C2F1B701b84C3108604741DC126DE0ed937', '5 April 2028'], ['PRGX/ProveX liquidity, team share', '0x4d08E750B7cBF62419e48ceF6e3bC3B78Dc5c7e2', '6 April 2028'], ['PRGX/USDC liquidity', '0x546e95a8B08813BebC665146d92B617DB02A97F8', '6 April 2028'], ['PRGX/WETH liquidity', '0x608aD4fC5067F23dca05ebf01943471EbEDC2f79', '6 April 2028'], ['PRGX/WBTC liquidity', '0x98Fb3106f836Ba5c0F1a8fA4B9Aea61e4893975f', '6 April 2028'], ['99M PRGX reserve', '0x122b1272ce5b9a7d78Ed6Cb5aC2a7F86A8143F76', '31 March 2027']];
async function loadProof() {
  const box = $('proof-body'); box.replaceChildren(el('p', {}, 'Reading contracts…'));
  let j; try { j = state.proj = await P.project(state.account); } catch (e) { box.replaceChildren(el('p', { className: 'hint bad' }, plain(e)), el('button', { className: 'btn ghost', type: 'button', on: { click: loadProof } }, 'Try again')); return; }
  const gone = a => a && BigInt(a) <= 1n, START = 10n ** 27n;
  const usd = j.plsUsd ? ` (about ${money(Number(j.poolPls) / 1e18 * j.plsUsd)})` : '';
  const who = gone(j.stakeOwner) ? ['Nobody. Ownership was given up'] : same(j.stakeOwner, A.TREASURY) ? [`The treasury, which needs ${j.required} of ${j.signers} signatures`] : [`One wallet, ${short(j.stakeOwner)}. It can change rewards, pause staking and withdraw PRGX from the contract, including staked PRGX`, true];
  const rows = [
    ['PRGX supply', [`${amount(j.supply)} PRGX. No new PRGX can be created`], A.PRGX],
    ['PRGX burned', [j.supply < START ? `${amount(START - j.supply)} PRGX destroyed for good` : 'None yet. Be the first from the Sort page'], A.PRGX],
    ['Who controls the PRGX token', [!j.tokenOwner ? 'Could not be read just now' : gone(j.tokenOwner) ? 'Nobody. Ownership was given up' : `One wallet, ${short(j.tokenOwner)}`], A.PRGX],
    ...(j.farm ? [['Staking', ['PRGX rewards are paid in up front. The owner can add rewards, but cannot take stakes or pause unstaking'], P.STAKE]] : []),
    ...(who[1] ? [] : [[j.farm ? 'Who controls the old staking' : 'Who controls staking', who, A.STAKING]]), // while one wallet controls it, the Stake page says so next to the form
    ['Treasury', [`${amount(j.treasury)} PRGX. Moving it needs ${j.required} of ${j.signers} signatures`], A.TREASURY],
    ['Main pool', [`${amount(j.poolPrgx)} PRGX and ${amount(j.poolPls)} PLS${usd}. A pool this size moves on small trades`], A.POOL],
    ...LOCKS.map(([n, a, d]) => [n, [`Locked until ${d}`], a]),
    ['Selling fee', ['None. You pay the exchange’s own swap fee and the network fee'], null],
  ];
  box.replaceChildren(el('table', { className: 'proof' }, el('tbody', {}, rows.map(([k, [v, watch], a]) => el('tr', {}, el('th', { scope: 'row' }, k), el('td', { className: watch ? 'watch' : '' }, v + '.'), el('td', {}, a ? out(`${SCAN}/address/${a}`, short(a)) : ''))))));
}

/* ---------- live chart ---------- */
// GeckoTerminal's own chart, in a frame. Only pools it prices in PRGX (its USDC pool page charts USDC). Daily view: PRGX trades too rarely to fill a shorter one.
const GECKO = ['PLS', 'PCOCK', 'PRVX', 'WETH'].map(id => ({ id, pair: P.POOLS.find(p => p.id === id).pair }));
let geckoAt = 'PLS';
function drawGecko(box) {
  const g = GECKO.find(x => x.id === geckoAt), page = `https://www.geckoterminal.com/pulsechain/pools/${g.pair}`;
  if (box.dataset.pool === g.id) return; // already showing, so don't load it again
  box.dataset.pool = g.id;
  const frame = el('iframe', { title: `PRGX and ${g.id} price chart from GeckoTerminal`, src: `${page}?embed=1&info=0&swaps=0&grayscale=0&light_chart=0&chart_type=price&resolution=1d`, loading: 'lazy', referrerPolicy: 'no-referrer', allowFullscreen: true });
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox'); // it can draw and open links, but not move this page elsewhere
  box.replaceChildren(el('div', { className: 'gecko-top' }, el('h2', {}, 'PRGX live chart'), el('div', { className: 'row', role: 'group', 'aria-label': 'Pool shown in the chart' }, GECKO.map(x => el('button', { type: 'button', className: 'gecko-pick', 'aria-pressed': String(x.id === g.id), on: { click: () => { geckoAt = x.id; drawGecko(box); } } }, x.id)))),
    frame, el('p', {}, out(page, 'Open on GeckoTerminal')));
}

/* ---------- pages ---------- */
const current = () => { const h = location.hash.slice(1); return h === 'proof' ? 'stats' : ['swap', 'stake', 'pools', 'stats'].includes(h) ? h : 'sort'; }; // #proof: the page's old address
function route() {
  const p = current();
  document.querySelectorAll('[data-page]').forEach(s => { s.hidden = s.dataset.page !== p; });
  document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === p ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (p === 'swap' || p === 'stats') drawGecko($('gecko-' + p));
  if (p === 'swap') loadSwap(); if (p === 'stake') loadStake(); if (p === 'pools') loadPools(); if (p === 'stats') { loadStats(); loadProof(); }
}
window.addEventListener('hashchange', route);
$('tx-close').addEventListener('click', () => $('tx').close());
$('connect').addEventListener('click', () => state.account ? openWallet() : openWallets());
$('look').addEventListener('submit', e => { e.preventDefault(); const v = $('addr').value.trim(), ok = isAddr(v); $('look-msg').classList.toggle('bad', !ok); $('look-msg').textContent = ok ? 'Checking is read-only. Nothing is approved or sold until you sign it.' : 'A wallet address is 0x followed by 40 letters and numbers.'; if (ok) startScan(v.toLowerCase()); });
$('limit').addEventListener('change', e => { state.limit = +e.target.value; if (state.scan && !(state.run && !state.run.done)) { tick(); draw(); } });
$('add').addEventListener('submit', async e => {
  e.preventDefault(); const v = $('add-addr').value.trim().toLowerCase(), m = $('add-msg'), tell = (t, bad) => { m.textContent = t; m.classList.toggle('bad', !!bad); };
  if (!isAddr(v)) return tell('A contract address is 0x followed by 40 letters and numbers.', true);
  if (state.scan.tokens.some(t => t.address === v)) return tell('That token is already sorted.');
  tell('Checking…');
  try { const t = await P.scanOne(state.scan.owner, v); if (!t) return tell('This wallet holds none of that token.', true); if (bucketDead(t)) await P.moveTest(state.scan.owner, [t]); state.scan.tokens.push(t); state.bin = bucket(t)[0]; draw(); tell(`${t.symbol} added to ${BINS[state.bin].name}.`); } catch (x) { tell(plain(x), true); }
});
window.addEventListener('beforeunload', e => { if (state.run && !state.run.done) e.preventDefault(); });
draw(); route(); P.project().then(j => { state.proj = state.proj || j; }).catch(() => {});
window.PXApp = { state, startScan, draw, connect };
})();
