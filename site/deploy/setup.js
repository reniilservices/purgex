/* PurgeX setup: fixes the old staking contract, deploys the new contracts and runs treasury actions.
   Only the wallets that own each contract can use its buttons; the contracts enforce that, not this page. */
(function () {
'use strict';
const P = window.PX, { A, call, rpc, view, num, words, asAddr, w } = P;
const SCAN = 'https://scan.pulsechain.com', E18 = 10n ** 18n, ZERO = '0x' + '0'.repeat(40);
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const k in props) { if (k === 'on') for (const e in props.on) n.addEventListener(e, props.on[e]); else if (k in n) n[k] = props[k]; else n.setAttribute(k, props[k]); }
  n.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false)); return n;
};
const link = a => el('a', { href: `${SCAN}/address/${a}`, target: '_blank', rel: 'noopener noreferrer' }, a.slice(0, 6) + '…' + a.slice(-4));
const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s), same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const fmt = (v, d = 18) => { const x = Number(v) / 10 ** d; return x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x.toLocaleString('en', { maximumFractionDigits: x < 1 ? 6 : 2 }); };
const parse = (s, d = 18) => { const m = /^(\d+)(?:\.(\d*))?$/.exec(String(s).replace(/,/g, '').trim()); return m ? BigInt(m[1]) * 10n ** BigInt(d) + BigInt((m[2] || '').slice(0, d).padEnd(d, '0') || 0) : null; };

/* ---------- saved on this computer only ---------- */
let saved = { zap: '', stake: '', farms: {}, mine: '' };
try { saved = { ...saved, ...JSON.parse(localStorage.getItem('purgex-setup') || '{}') }; } catch {}
const save = () => { try { localStorage.setItem('purgex-setup', JSON.stringify(saved)); } catch {} };

const st = { me: null, provider: null, old: null, tre: null, chk: {}, busy: false, sure: {}, form: { days: '90', tAct: 'send', tTok: 'PRVX' } };
const TOKENS = { PRGX: [A.PRGX, 18], PRVX: ['0xf6f8db0aba00007681f8faf16a0fda1c9b030b11', 18], 'glân': ['0x7065fbcfbb68d1a64c0a7d1614f4a96f52ea1f46', 18], 'PCOCK claim token': ['0x1fd80e1b42539ca69be414727aae67da4348ef6e', 18] };
const nameOf = a => (Object.entries(TOKENS).find(([, t]) => same(t[0], a)) || [a.slice(0, 8) + '…'])[0];

/* ---------- wallet ---------- */
const wallets = new Map();
addEventListener('eip6963:announceProvider', e => wallets.set(e.detail.info.uuid, e.detail));
dispatchEvent(new Event('eip6963:requestProvider'));
const rejected = e => e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''));
// Quick questions to the wallet. If the extension has lost touch with the page they never come back, so stop waiting and say so.
const ask = (p, method) => Promise.race([p.request({ method }), P.sleep(12000).then(() => { throw new Error('Your wallet is not answering. Reload this page, unlock the wallet and connect again'); })]);
const errText = e => { const m = e && (e.shortMessage || (e.data && (e.data.message || (e.data.originalError && e.data.originalError.message))) || e.message) || (typeof e === 'string' ? e : ''); return e && e.code === -32002 ? 'Your wallet already has a request open. Open the wallet and answer it first' : String(m || (e && e.code ? `The wallet gave error ${e.code}` : '')); };
const plain = e => rejected(e) ? 'Cancelled. Nothing was sent.' : errText(e).replace(/execution reverted:?\s*/i, '').slice(0, 180) || 'The transaction would fail';
// The message bar stays in view at the bottom of the window. While the wallet is asked to sign, it adds a hint after 15 seconds.
let nudge = 0;
function say(t, bad, asking) {
  clearTimeout(nudge); $('msg').hidden = !t; $('msg').textContent = t || '';
  if (asking) nudge = setTimeout(() => { $('msg').textContent = t + ' No wallet window? Click the wallet’s icon in your browser and look for a waiting request. If there is none, reload this page and try again, or use the same account in MetaMask. Nothing is sent until you confirm.'; }, 15000);
  $('msg').classList.toggle('bad', !!bad); }
async function onChain(p) {
  if (BigInt(await ask(p, 'eth_chainId')) === 369n) return;
  await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x171' }] });
  if (BigInt(await ask(p, 'eth_chainId')) !== 369n) throw new Error('Switch your wallet to PulseChain first');
}
const heard = new WeakSet();
function openWallet() {
  $('wt').textContent = 'Your wallet';
  const off = () => { const p = st.provider; st.provider = null; st.me = null; st.sure = {}; if (p) Promise.resolve().then(() => p.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] })).catch(() => {}); say(''); load(); };
  $('wallet-list').replaceChildren(el('p', { className: 'addr' }, st.me),
    el('button', { className: 'wallet', type: 'button', disabled: st.busy, on: { click: () => { off(); openWallets(); } } }, 'Switch wallet'),
    el('button', { className: 'wallet out', type: 'button', disabled: st.busy, on: { click: () => { off(); $('wallets').close(); } } }, 'Disconnect'),
    ...(st.busy ? [el('p', { className: 'hint' }, 'A transaction is still going. You can disconnect once it finishes.')] : []));
  $('wallets').showModal();
}
function openWallets() {
  $('wt').textContent = 'Choose a wallet';
  const list = P.walletList(wallets);
  $('wallet-list').replaceChildren(...(list.length ? list.map(x => el('button', { className: 'wallet', type: 'button', on: { click: () => connect(x.provider) } }, x.name)) : [el('p', {}, 'No wallet found in this browser.')]));
  if (!$('wallets').open) $('wallets').showModal();
}
async function connect(p) {
  try {
    const a = await P.firstAccount(p); await onChain(p);
    if (!heard.has(p) && p.on) { heard.add(p); p.on('accountsChanged', l => { if (st.provider !== p) return; st.me = l[0] ? l[0].toLowerCase() : null; st.sure = {}; load(); }); }
    st.provider = p; st.me = a.toLowerCase(); $('wallets').close(); say(''); await load();
  } catch (e) { $('wallet-list').append(el('p', { className: 'hint bad' }, plain(e))); }
}
async function send(tx, note = '') {
  const p = st.provider; if (!p) throw new Error('Connect your wallet first');
  await onChain(p);
  if (P.accountMoved(await ask(p, 'eth_accounts'), st.me)) throw new Error('The connected account changed. Try again');
  const t = { from: st.me, data: tx.data, value: '0x' + (tx.value || 0n).toString(16) }; if (tx.to) t.to = tx.to;
  const gas = BigInt(await rpc('eth_estimateGas', [t])); // fails here, before signing, if the transaction would fail
  say(note + 'Confirm it in your wallet.', false, true);
  const hash = await p.request({ method: 'eth_sendTransaction', params: [{ ...t, chainId: '0x171', gas: '0x' + (gas * 15n / 10n).toString(16) }] });
  say(note + 'Sent. Waiting for PulseChain to confirm, usually 10 to 30 seconds…');
  for (let i = 0; i < 120; i++) {
    await P.sleep(2500); let r = null; try { r = await rpc('eth_getTransactionReceipt', [hash]); } catch {}
    if (r) { if (BigInt(r.status) !== 1n) throw new Error('The transaction failed on PulseChain'); return r; }
  }
  throw new Error('Not confirmed after 5 minutes. Check your wallet before trying again: ' + hash);
}
const read = async (to, sig, ...a) => num(await view(to, call(sig, ...a)));
async function approve(token, spender, v) { if (await read(token, 'allowance(address,address)', st.me, spender) < v) await send({ to: token, data: call('approve(address,uint256)', spender, v) }); }
async function run(label, fn) {
  if (st.busy) return; st.busy = true; say(label + ': checking it will work…'); draw();
  let end; try { const r = await fn(); end = [typeof r === 'string' ? r : label + ': done.']; } catch (e) { end = [`${label}: ${plain(e)}`, true]; }
  st.busy = false; st.sure = {}; await load(); say(...end);
}

/* ---------- reading ---------- */
async function stakers() {
  const found = new Set(); let q = '', ok = false;
  for (let i = 0; i < 40; i++) {
    let j = null; for (let n = 0; n < 3 && !j; n++) { try { const r = await fetch(`https://api.scan.pulsechain.com/api/v2/addresses/${A.STAKING}/token-transfers?type=ERC-20&filter=to${q}`, { signal: AbortSignal.timeout(15000) }); if (r.ok) j = await r.json(); } catch {} }
    if (!j) break;
    (j.items || []).forEach(x => found.add(x.from.hash.toLowerCase()));
    if (!j.next_page_params) { ok = true; break; }
    q = '&' + new URLSearchParams(j.next_page_params);
  }
  return { list: [...found], ok };
}
const mineList = () => [...new Set([st.me, st.old && st.old.owner, ...(saved.mine.match(/0x[0-9a-fA-F]{40}/g) || [])].filter(Boolean).map(a => a.toLowerCase()))];
async function loadOld() {
  const S = A.STAKING, r = await P.multi(['owner()', 'paused()', 'totalStaked()', 'rewardRate()', 'availableRewardBalance()', 'lastUpdateTime()', 'rewardPerTokenStored()'].map(s => [S, call(s)]));
  if (r.some(x => !x.ok)) throw new Error('The staking contract could not be read');
  const o = { owner: asAddr(r[0].data), paused: num(r[1].data) === 1n, staked: num(r[2].data), rate: num(r[3].data), left: num(r[4].data), last: num(r[5].data), perToken: num(r[6].data) };
  const who = await stakers(), per = 3, d = await P.multi(who.list.flatMap(a => [[S, call('userStaked(address)', a)], [S, call('userRewardPerTokenPaid(address)', a)], [S, call('pendingRewards(address)', a)]]));
  if (d.some(x => !x.ok)) throw new Error('The stakers could not be read');
  o.people = who.list.map((a, i) => { const [s, p, e] = d.slice(i * per, i * per + per).map(x => num(x.data)); return { a, staked: s, owed: P.oldEarned(o, s, p, e) }; }).filter(x => x.staked > 0n || x.owed > 0n);
  o.complete = who.ok && o.people.reduce((t, x) => t + x.staked, 0n) === o.staked; // everyone is accounted for
  st.old = o;
}
async function loadTreasury() {
  const T = A.TREASURY, [c, req, ow] = await P.multi([[T, call('getTransactionCount()')], [T, call('numConfirmationsRequired()')], [T, call('getOwners()')]]);
  if (!c.ok) throw new Error('The treasury could not be read');
  const n = Number(num(c.data)), ids = [...Array(n).keys()].slice(-25), signers = words(ow.data).slice(2).map(x => '0x' + x.slice(24));
  const txs = await P.multi(ids.flatMap(i => [[T, call('getTransaction(uint256)', BigInt(i))], [T, call('isConfirmed(uint256,address)', BigInt(i), st.me || ZERO)]]));
  const bal = await P.multi(Object.values(TOKENS).map(t => [t[0], call('balanceOf(address)', T)]));
  st.tre = { count: n, required: Number(num(req.data)), signers, isSigner: signers.some(s => same(s, st.me)), bal: Object.fromEntries(Object.keys(TOKENS).map((k, i) => [k, bal[i].ok ? num(bal[i].data) : 0n])),
    txs: ids.map((id, i) => { const x = words(txs[i * 2].data), len = Number(BigInt('0x' + x[5])); return { id, to: '0x' + x[0].slice(24), value: BigInt('0x' + x[1]), done: BigInt('0x' + x[3]) === 1n, yes: Number(BigInt('0x' + x[4])), data: '0x' + x.slice(6).join('').slice(0, len * 2), mine: num(txs[i * 2 + 1].data) === 1n }; }).reverse() };
}
// A deployed contract is accepted only if its code is exactly ours and it points at the right tokens.
const poolOf = id => P.POOLS.find(p => p.id === id);
const NAMES = { zap: 'PurgeXZap', fees: 'PurgeXFees' };
async function check(kind, addr) {
  if (!isAddr(addr)) return { ok: false, why: 'Not a contract address' };
  const imm = kind === 'zap' ? [A.PRGX, A.WPLS, P.ROUTERS[1].factory, P.V2] : kind === 'fees' ? [A.PRGX, A.WPLS, P.OWNER, ...P.ROUTERS.map(r => r.router)] : [kind === 'stake' ? A.PRGX : poolOf(kind).pair, A.PRGX];
  const want = CODE[NAMES[kind] || 'PurgeXRewards'].slice(2);
  let have = (await rpc('eth_getCode', [addr, 'latest'])).slice(2);
  if (!have) return { ok: false, why: 'There is no contract at this address' };
  const tail = want.slice(-have.length); let bare = have;
  for (const i of new Set(imm)) bare = bare.replaceAll(w(i), w(0));
  if (bare !== tail) return { ok: false, why: 'This is not the expected contract' };
  if (kind === 'zap') { const g = ['prgx()', 'wpls()', 'factory()', 'router()']; const r = await Promise.all(g.map(s => view(addr, call(s)))); return r.every((x, i) => same(asAddr(x), imm[i])) ? { ok: true } : { ok: false, why: 'It points at the wrong addresses' }; }
  if (kind === 'fees') { const r = await P.multi(['prgx()', 'wpls()', 'rewardsWallet()', 'owner()'].map(s => [addr, call(s)])), a = r.map(x => x.ok && asAddr(x.data)); return same(a[0], A.PRGX) && same(a[1], A.WPLS) && same(a[2], P.OWNER) ? { ok: true, owner: a[3] } : { ok: false, why: 'It points at the wrong addresses' }; }
  const r = await P.multi([[addr, call('stakingToken()')], [addr, call('rewardsToken()')], [addr, call('owner()')], [addr, call('rewardRate()')], [addr, call('periodFinish()')], [addr, call('totalSupply()')]]);
  if (!same(asAddr(r[0].data), imm[0]) || !same(asAddr(r[1].data), imm[1])) return { ok: false, why: 'It points at the wrong tokens' };
  return { ok: true, owner: asAddr(r[2].data), rate: num(r[3].data), finish: Number(num(r[4].data)), staked: num(r[5].data) };
}
let KINDS = ['zap', 'fees'];
const addrFor = k => k === 'zap' ? saved.zap : k === 'fees' ? saved.fees || '' : k === 'stake' ? saved.stake : saved.farms[k] || '';
const setAddr = (k, a) => { if (k === 'zap') saved.zap = a; else if (k === 'fees') saved.fees = a; else if (k === 'stake') saved.stake = a; else saved.farms[k] = a; save(); };
async function load() {
  $('connect').textContent = st.me ? st.me.slice(0, 6) + '…' + st.me.slice(-4) : 'Connect wallet';
  try {
    KINDS = ['zap', 'fees', ...(await P.livePools()).map(p => p.id)];
    const seen = await P.findContracts(true).catch(() => null); // what the site itself finds, so nothing gets deployed twice
    if (seen) { if (seen.zap) saved.zap = seen.zap; if (seen.fees) saved.fees = seen.fees; for (const k in seen.farms) saved.farms[k] = seen.farms[k].at; save(); }
    await Promise.all([loadNew(), loadOld(), loadTreasury(), (async () => { st.bal = st.me ? await read(A.PRGX, 'balanceOf(address)', st.me) : 0n; })(), ...KINDS.map(async k => { st.chk[k] = addrFor(k) ? await check(k, addrFor(k)) : null; })]);
    await loadFees();
  } catch (e) { say(plain(e) + '. Reload the page to try again.', true); }
  draw();
}

/* ---------- drawing ---------- */
const button = (text, fn, off, ghost) => el('button', { className: 'btn' + (ghost ? ' ghost' : ''), type: 'button', disabled: st.busy || !!off, on: { click: fn } }, text);
const task = (title, text, action, extra) => el('div', { className: 'task' }, el('div', {}, el('h3', {}, title), text), action || el('span'), extra || null);
const p = (t, c) => el('p', c ? { className: c } : {}, t);
const sure = (id, text) => el('label', { className: 'sure' }, el('input', { type: 'checkbox', checked: !!st.sure[id], disabled: st.busy, on: { change: e => { st.sure[id] = e.target.checked; draw(); } } }), text);
const input = (key, label, ph, wide) => el('label', {}, label, el('input', { value: st.form[key] || '', placeholder: ph || '', autocomplete: 'off', spellcheck: false, className: wide ? 'wide' : '', disabled: st.busy, on: { input: e => { st.form[key] = e.target.value; } } }));
const step = (n, title, done, ...body) => el('section', { className: 'step' + (done ? ' done' : '') }, el('div', { className: 'num', 'aria-hidden': 'true' }, String(n)), el('div', { className: 'body' }, el('h2', {}, title), ...body));

function oldStep() {
  const o = st.old, own = same(o.owner, st.me), gone = BigInt(o.owner) === 0n, stopped = o.rate === 0n, mine = mineList();
  const ours = o.people.filter(x => mine.includes(x.a)), others = o.people.filter(x => !mine.includes(x.a)), sum = (l, k) => l.reduce((t, x) => t + x[k], 0n);
  const owed = sum(o.people, 'owed'), short = owed > o.left ? owed - o.left + E18 : 0n, me = o.people.find(x => same(x.a, st.me));
  const claim = a => { saved.mine = (saved.mine.trim() + '\n' + a).trim(); save(); st.sure = {}; draw(); };
  const big = [...others].filter(x => x.owed >= E18).sort((x, y) => x.owed < y.owed ? 1 : -1);
  const need = own ? null : p(gone ? 'Nobody controls this contract any more.' : ['Connect the staking owner, ', link(o.owner), ', to use this.']);
  const due = others.filter(x => x.owed >= E18).sort((x, y) => x.owed < y.owed ? -1 : 1); // smallest first
  const blocking = ours.filter(x => x.staked > 0n), settled = stopped && !blocking.length && !short && o.complete && !o.paused, spare = o.left > owed + E18 ? o.left - owed - E18 : 0n, extra = settled && spare > 1000n * E18, ready = settled && !extra;
  return step(1, 'Close down the old staking contract', gone, p('This makes sure everyone else gets what they earned, then removes the power to withdraw their PRGX.'),
    o.complete ? null : p('Not every staker could be identified, so the totals below may be too low. The last two actions stay locked.', 'note'),
    task('Your other wallets', p('Paste any other wallets of yours that staked, so they are not counted as other people. This stays on this computer.'), null, el('div', { className: 'fields' }, el('textarea', { value: saved.mine, 'aria-label': 'Your other wallets', on: { change: e => { saved.mine = e.target.value; save(); draw(); } } }))),
    task('Stop new rewards', stopped ? p('Stopped.', 'ok') : p(`${fmt(o.rate * 86400n)} PRGX a day is being promised and only ${fmt(o.left)} is left to pay it.`), stopped ? null : button('Stop rewards', () => run('Stopping rewards', () => send({ to: A.STAKING, data: call('stopRewards()') })), !own), stopped ? null : need),
    task('Take your own stakes out', !blocking.length ? p('None of the wallets you listed as yours is staked here.', 'ok') : [p('Take out each of your wallets and give up its rewards, so the pool goes to other people:'), el('ul', {}, blocking.map(x => el('li', {}, link(x.a), ` ${fmt(x.staked)} staked, ${fmt(x.owed)} in rewards`))), p(me && me.staked > 0n ? 'You are connected with one of them now.' : 'Switch to one of these wallets to take it out.')],
      me && me.staked > 0n ? button('Unstake and give up rewards', () => run('Unstaking', () => send({ to: A.STAKING, data: call('emergencyWithdraw()') })), !stopped || !st.sure.exit) : null, me && me.staked > 0n ? [!stopped ? p('Stop rewards first.', 'no') : sure('exit', `I give up ${fmt(me.owed)} PRGX of rewards from this wallet`)] : null),
    task('Top up what other people are owed', [p(`${others.length} other wallet${others.length === 1 ? '' : 's'} earned ${fmt(sum(others, 'owed'))} PRGX. The pool has ${fmt(o.left)}.`), short ? p(`${fmt(short)} PRGX short${ours.length ? ', counting your own wallets above' : ''}.`, 'no') : p('Everyone can be paid.', 'ok'),
      short && big.length ? [p('Before you pay anything, check this list. Press “This is mine” on every wallet of yours, then take each one out in the step above. The amount drops as you do.'), el('ul', { className: 'who' }, big.map(x => el('li', {}, link(x.a), ` is owed ${fmt(x.owed)} PRGX `, el('button', { className: 'link', type: 'button', disabled: st.busy, on: { click: () => claim(x.a) } }, 'This is mine'))))] : null],
      short ? button(`Pay in ${fmt(short)} PRGX`, () => run('Topping up', async () => { await approve(A.PRGX, A.STAKING, short); await send({ to: A.STAKING, data: call('depositRewards(uint256)', short) }); }), !st.me || !stopped || !!blocking.length || !o.complete || st.bal < short || !st.sure.top) : null,
      short && (!stopped || blocking.length) ? p('Do the steps above first, or this amount will be wrong.', 'no') : short && st.me && st.bal < short ? p(`This wallet has ${fmt(st.bal)} PRGX.`, 'no') : short && st.me ? sure('top', 'I checked the list. None of these wallets is mine') : null),
    gone ? null : task('Pay everyone’s rewards', !due.length ? p('Nobody else is waiting for rewards of 1 PRGX or more.', 'ok') : [p(`Sends each wallet the rewards it earned, straight from the pool. Your wallet asks you once per person, ${due.length} in all, and you can stop at any point. Their stakes stay where they are, for them to take out.`), el('ul', {}, due.map(x => el('li', {}, link(x.a), ` ${fmt(x.owed)} PRGX`)))],
      due.length ? button(due.length === 1 ? 'Pay 1 wallet' : `Pay ${due.length} wallets`, () => run('Paying rewards', async () => {
        let n = 0, total = 0n;
        for (const x of due) {
          const tag = `Paying ${n + 1} of ${due.length}, ${x.a.slice(0, 6)}…${x.a.slice(-4)}. `; say(tag + 'Checking…');
          const had = await read(A.PRGX, 'balanceOf(address)', x.a);
          try { await send({ to: A.STAKING, data: call('claimRewardFor(address)', x.a) }, tag); } catch (e) { throw new Error(`${n} of ${due.length} paid, then it stopped. ${plain(e)}`); }
          const got = await read(A.PRGX, 'balanceOf(address)', x.a); n++; if (got > had) total += got - had;
        }
        return `Paid ${n} wallet${n === 1 ? '' : 's'}, ${fmt(total)} PRGX in all.`;
      }), !own || !stopped || !!blocking.length || !!short || !o.complete || o.paused || !st.sure.pay) : null,
      due.length ? (!stopped || blocking.length || short || o.paused ? p('Finish the steps above first.', 'no') : own ? sure('pay', 'None of these wallets is mine. I checked the list') : need) : null),
    gone ? null : task('Take back the extra', !settled ? p('Shows here once the steps above are done.') : extra ? p(`${fmt(spare)} PRGX is more than anyone is owed. Take it back first, because it would be locked here for good once you give up control.`, 'no') : p('Nothing extra is left in the pool.', 'ok'),
      extra ? button(`Take back ${fmt(spare)} PRGX`, () => run('Taking back the extra', async () => {
        await loadOld(); const n = st.old, due = n.people.reduce((t, x) => t + x.owed, 0n) + E18; // read it again right before sending
        if (!n.complete || n.rate || n.left < due + spare) throw new Error('The numbers changed. Check the page again');
        await send({ to: A.STAKING, data: call('withdrawRewardToken(uint256)', spare) });
      }), !own) : null, extra ? need : null),
    task('Give up control for good', gone ? p('Done. Nobody can touch the PRGX still staked here.', 'ok') : p('After this nobody can withdraw other people’s PRGX, change rewards or pause it. Stakers can still unstake and claim. It cannot be undone.'), gone ? null : button('Give up control', () => run('Giving up control', () => send({ to: A.STAKING, data: call('renounceOwnership()') })), !own || !ready || !st.sure.renounce), gone ? null : !ready ? p('Finish the steps above first.', 'no') : own ? sure('renounce', 'I understand this is permanent') : need));
}
const LABEL = { zap: ['One-coin pool joining', 'Lets people join a pool with a single coin. It has no owner.'], fees: ['Site fees', 'Keeps 0.3% of swaps and 1% of junk sales. The fees can only become PRGX: half is burned and half goes to the dev wallet for pool rewards. Nobody can change the fees. Deploying it switches the fees on.'] };
// What the fee contract has collected, with a button to turn each coin into PRGX.
async function loadFees() {
  st.fees = null; const a = addrFor('fees'); if (!a || !st.chk.fees || !st.chk.fees.ok) return;
  const r = await P.multi(P.SWAP.map(c => [c.addr, call('balanceOf(address)', a)]));
  st.fees = P.SWAP.map((c, i) => ({ ...c, bal: r[i].ok ? num(r[i].data) : 0n })).filter(c => c.bal > 1n);
}
// Tries a real swap on every exchange without sending anything. Before deployment the code is only lent to the simulation.
async function tryFees(at) {
  const who = '0x4a09000000000000000000000000000000005f1c', v = 20000n * E18, net = v - v * 30n / 10000n, over = { [who]: { balance: '0x' + (v * 2n).toString(16) } }, done = [];
  if (!at) { at = '0x' + 'fee5'.repeat(10); over[at] = { code: await rpc('eth_call', [{ from: st.me, data: CODE.PurgeXFees + feeArgs(st.me).map(w).join('') }, 'latest']) }; }
  const coins = P.SWAP.filter(c => !c.native), q = await P.multi(P.ROUTERS.flatMap(r => coins.map(c => [r.router, call('getAmountsOut(uint256,address[])', net, [A.WPLS, c.addr])])));
  for (const [i, r] of P.ROUTERS.entries()) {
    const got = coins.map((c, k) => { const x = q[i * coins.length + k]; return { c, out: x.ok && x.data.length > 130 ? BigInt('0x' + words(x.data).pop()) : 0n }; }).filter(x => x.out > 1000n);
    if (!got.length) continue; // no pool of ours there right now
    const { c, out } = got[0], back = num(await rpc('eth_call', [{ from: who, to: at, value: '0x' + v.toString(16), data: P.feesCall(r.router, [A.WPLS, c.addr], 0n, 1n, false) }, 'latest', over]));
    if (back * 1000n < out * 999n || back > out) throw new Error(`${r.id} paid out ${fmt(back, c.dec)} ${c.sym} where ${fmt(out, c.dec)} was expected`);
    done.push(r.id);
  }
  if (!done.length) throw new Error('No exchange answered. Try again');
  return done.join(', ');
}
const feeArgs = me => [A.PRGX, A.WPLS, ...P.ROUTERS.map(r => r.router), P.OWNER, me];
function feesBox(own) {
  const a = addrFor('fees'), l = st.fees || [], buy = c => run(c.sym === 'PRGX' ? 'Splitting' : `Buying PRGX with ${c.sym}`, async () => {
    if (c.sym === 'PRGX') { await send({ to: a, data: call('split()') }); return 'Done. Half was burned and half went to the dev wallet.'; }
    await loadFees(); const now = (st.fees || []).find(x => x.sym === c.sym); if (!now) throw new Error('Nothing left to use'); // price it again right before sending
    const q = await P.swapRoute(now.addr, A.PRGX, now.bal); if (!q.out) throw new Error('No price for that right now'); if ((q.impact || 0) > 0.1) throw new Error('That would move the PRGX price more than 10%. Wait for bigger pools');
    await send({ to: a, data: call('buy(address,address[],uint256,uint256,uint256)', q.router, q.path, now.bal, q.out * 97n / 100n, Math.floor(Date.now() / 1000) + 900) });
    return `Bought about ${fmt(q.out)} PRGX. Half was burned and half went to the dev wallet.`;
  });
  return el('div', { className: 'fields' }, !l.length ? p('No fees collected yet.') : l.map(c => button(c.sym === 'PRGX' ? `Split ${fmt(c.bal)} PRGX` : `Use ${fmt(c.bal, c.dec)} ${c.sym}`, () => buy(c), c.sym !== 'PRGX' && !own, true)), l.length ? p('Each button buys PRGX, burns half and sends half to the dev wallet. Then use Add rewards below to pass it on.') : null);
}
function deployRow(k) {
  const a = addrFor(k), c = st.chk[k], [title, text] = LABEL[k] || [`Rewards for the PRGX + ${k} pool`, 'Pays extra PRGX to people who lock in their share of this pool. The connected wallet becomes its owner, which can only add rewards.'], good = c && c.ok;
  const deploy = () => run('Deploying', async () => {
    const args = k === 'zap' ? [A.PRGX, A.WPLS, P.ROUTERS[1].factory, P.V2] : k === 'fees' ? feeArgs(st.me) : [k === 'stake' ? A.PRGX : poolOf(k).pair, A.PRGX, st.me];
    if (k === 'fees') { say('Testing on the real exchanges first. Nothing is sent…'); say('Tested on ' + await tryFees() + '. Deploying…'); }
    const r = await send({ data: CODE[NAMES[k] || 'PurgeXRewards'] + args.map(w).join('') });
    setAddr(k, r.contractAddress.toLowerCase()); const v = await check(k, r.contractAddress); if (!v.ok) throw new Error('Deployed, but the check failed: ' + v.why);
    return `${title} is live at ${r.contractAddress}`;
  });
  const own = good && same(c.owner, st.me), live = good && c.finish * 1000 > Date.now();
  const fund = () => run('Adding rewards', async () => { const v = parse(st.form['amt' + k]), d = +st.form.days; if (!v) throw new Error('Enter how much PRGX to add'); if (!(d >= 7 && d <= 365)) throw new Error('Choose between 7 and 365 days'); if (v > st.bal) throw new Error(`This wallet has ${fmt(st.bal)} PRGX`); await approve(A.PRGX, a, v); await send({ to: a, data: call('fund(uint256,uint256)', v, BigInt(Math.round(d * 86400))) }); st.form['amt' + k] = ''; });
  const trial = () => run('Testing', async () => { const g = await rpc('eth_call', [{ from: st.me, to: a, value: '0x' + (1000n * E18).toString(16), data: call('zap(address,address,uint256,uint256,uint256)', A.WPLS, ZERO, 0n, 1n, Math.floor(Date.now() / 1000) + 900) }, 'latest']); if (!num(g)) throw new Error('It returned nothing'); return 'Test passed. It would add 1,000 PLS to the main pool. Nothing was sent.'; });
  return task(title, [p(text), good ? p([k === 'zap' || k === 'fees' ? 'Live and checked: ' : live ? `Live, paying ${fmt(c.rate * 86400n)} PRGX a day until ${new Date(c.finish * 1000).toLocaleDateString('en-GB')}: ` : 'Live and checked, but not funded yet: ', link(a)], 'ok') : a ? p(['Problem with ', link(a), ': ' + (c ? c.why : 'not checked yet')], 'no') : null],
    good ? k === 'zap' || k === 'fees' ? button('Test without sending', k === 'zap' ? trial : () => run('Testing', async () => `Test passed on ${await tryFees(a)}. Nothing was sent.`), !st.me, true) : null : button('Deploy', deploy, !st.me),
    good && k === 'fees' ? feesBox(own) : good && k !== 'zap' ? own ? el('div', { className: 'fields' }, input('amt' + k, 'PRGX to add', '1000000'), input('days', 'Over how many days'), button('Add rewards', fund)) : p(['Only its owner, ', link(c.owner), ', can add rewards.'])
      : !good ? el('div', { className: 'fields' }, input('adr' + k, 'Already deployed? Paste the address', '0x…', true), button('Check it', () => { const v = (st.form['adr' + k] || '').trim().toLowerCase(); if (!isAddr(v)) return say('That is not a contract address.', true); setAddr(k, v); load(); }, false, true)) : null);
}
function describe(x) {
  const s = x.data.slice(0, 10), v = words('0x' + x.data.slice(10));
  if (s === P.sel('transfer(address,uint256)')) return [`Send ${fmt(BigInt('0x' + v[1]))} ${nameOf(x.to)} to `, link('0x' + v[0].slice(24))];
  if (s === P.sel('burn(uint256)') && same(x.to, A.PRGX)) return `Burn ${fmt(BigInt('0x' + v[0]))} PRGX for good`;
  return ['Another action on ', link(x.to)];
}
function submitData(to, data) { const d = data.slice(2); return P.sel('submitTransaction(address,uint256,bytes)') + w(to) + w(0) + w(96) + w(d.length / 2) + d.padEnd(Math.ceil(d.length / 64) * 64, '0'); }
// The new pool must open at the price PRGX already trades at, or bots take the difference.
const NEW = P.POOLS.find(x => x.id === 'pDAI');
async function loadNew() {
  if (NEW.pair) { st.fresh = null; return; }
  const [q] = await P.bestRoutes([{ from: NEW.coin, to: A.WPLS, amt: 100n * E18 }]);
  const [a, b, c] = await P.multi([[A.PRGX, call('balanceOf(address)', A.POOL)], [A.WPLS, call('balanceOf(address)', A.POOL)], [NEW.coin, call('balanceOf(address)', st.me || ZERO)]]);
  if (!q.out || !a.ok || !b.ok || !c.ok) { st.fresh = { err: true }; return; }
  st.fresh = { per: q.out * num(a.data) / num(b.data) / 100n, bal: num(c.data) }; // PRGX (in wei) that one pDAI is worth
}
function newPool() {
  const f = st.fresh, title = 'Start a PRGX + pDAI pool';
  if (!f) return task(title, p(['The pool is open: ', link(NEW.pair), '. The site shows it by itself.'], 'ok'));
  if (f.err) return task(title, p('The current price could not be read. Reload the page to try again.', 'no'));
  const make = () => run('Creating the pool', async () => {
    const d = parse(st.form.newD); if (!d) throw new Error('Enter how much pDAI to put in');
    await loadNew(); if (!st.fresh || st.fresh.err) throw new Error('The pool or its price changed. Check the page again'); // price it again right before sending
    const g = d * st.fresh.per / E18; if (d > st.fresh.bal) throw new Error(`This wallet has ${fmt(st.fresh.bal)} pDAI`); if (g > st.bal) throw new Error(`That needs ${fmt(g)} PRGX and this wallet has ${fmt(st.bal)}`);
    await approve(A.PRGX, P.V2, g); await approve(NEW.coin, P.V2, d);
    await send({ to: P.V2, data: call('addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)', A.PRGX, NEW.coin, g, d, g * 99n / 100n, d * 99n / 100n, st.me, Math.floor(Date.now() / 1000) + 1200) });
    st.form.newD = ''; return 'The PRGX + pDAI pool is open. Your share is in this wallet and is not locked.';
  });
  const out = el('p', {}), show = () => { const d = parse(st.form.newD || ''); out.textContent = d ? `Goes in with ${fmt(d * f.per / E18)} PRGX.` : `1 pDAI goes in with about ${fmt(f.per)} PRGX.`; };
  const box = input('newD', 'pDAI to put in', '1000'); box.querySelector('input').addEventListener('input', show); show();
  return task(title, [p('Opens the pool on PulseX V2 at today’s PRGX price. Both coins come from the connected wallet, which gets the pool share.'), out, st.me ? p(`This wallet has ${fmt(f.bal)} pDAI and ${fmt(st.bal)} PRGX.`) : null], null,
    el('div', { className: 'fields' }, box, sure('pool', 'I understand anyone can sell PRGX into it and take the pDAI'), button('Create pool', make, !st.me || !st.sure.pool)));
}
function treasuryStep() {
  const t = st.tre, f = st.form, tested = t.txs.some(x => x.done), T = A.TREASURY, off = !t.isSigner;
  const propose = () => run('Proposing', async () => {
    const [tok, dec] = TOKENS[f.tTok], v = f.tAct === 'all' ? t.bal[f.tTok] : parse(f.tAmt, dec); if (!v) throw new Error('Enter an amount'); if (v > t.bal[f.tTok]) throw new Error('The treasury does not hold that much');
    const burn = f.tAct === 'burn'; if (burn && f.tTok !== 'PRGX') throw new Error('Only PRGX can be burned'); if (!burn && !isAddr((f.tTo || '').trim())) throw new Error('Enter the wallet to send to');
    if (!burn && KINDS.some(k => same(addrFor(k), f.tTo.trim()))) throw new Error('Tokens sent straight to a new contract are lost. Send them to your own wallet, then use Add rewards');
    if (!burn && BigInt(f.tTo.trim()) < 65536n) throw new Error('That address is not a wallet');
    if (!tested && f.tTok === 'PRGX') throw new Error('Move a small token such as PRVX first, to prove the signer wallets work');
    const data = burn ? call('burn(uint256)', v) : call('transfer(address,uint256)', f.tTo.trim(), v);
    await view(tok, data, T); // would the treasury be able to do this?
    await send({ to: T, data: submitData(tok, data) }); f.tAmt = ''; return `Proposed, and your approval counted. ${t.required - 1} more needed.`;
  });
  const pick = (key, opts, label) => el('label', {}, label, el('select', { disabled: st.busy, on: { change: e => { f[key] = e.target.value; draw(); } } }, opts.map(([v, n]) => el('option', { value: v, selected: f[key] === v }, n))));
  if (f.tAct === 'burn') f.tTok = 'PRGX';
  return step(3, 'Treasury', false, p(`Each action needs ${t.required} of the ${t.signers.length} signer wallets, then one of them carries it out. Start with PRVX to prove the wallets work.`),
    off ? p(st.me ? 'The connected wallet is not a signer. Switch to one of these:' : 'Connect a signer wallet:', 'no') : p('The connected wallet is a signer.', 'ok'), off ? el('ul', {}, t.signers.map(s => el('li', {}, link(s)))) : null,
    task('Propose an action', p(`PRGX can go straight to the old staking contract to top it up. For a pool rewards contract, send it to its owner’s wallet and use Add rewards. The treasury holds ${Object.entries(t.bal).map(([k, v]) => `${fmt(v)} ${k}`).join(', ')}.`), null, el('div', { className: 'fields' }, pick('tAct', [['send', 'Send an amount'], ['all', 'Send all'], ['burn', 'Burn PRGX']], 'Action'), pick('tTok', Object.keys(TOKENS).map(k => [k, k]), 'Token'), f.tAct === 'all' ? null : input('tAmt', 'Amount', '0'), f.tAct === 'burn' ? null : input('tTo', 'Send to', '0x…', true), button('Propose', propose, off || (f.tAct === 'burn' && !st.sure.burn)), f.tAct === 'burn' ? sure('burn', 'I understand burned PRGX is gone for good') : null)),
    t.txs.length ? t.txs.map(x => task(`Action ${x.id + 1}`, [p(describe(x)), p(x.done ? 'Carried out.' : `${x.yes} of ${t.required} approvals${x.mine ? ', including this wallet' : ''}.`, x.done ? 'ok' : '')], x.done ? null : x.yes >= t.required ? button('Carry it out', () => run('Carrying it out', () => send({ to: T, data: call('executeTransaction(uint256)', BigInt(x.id)) })), off) : button('Approve', () => run('Approving', () => send({ to: T, data: call('confirmTransaction(uint256)', BigInt(x.id)) })), off || x.mine))) : p('No actions yet.'));
}
function lastStep() {
  const q = k => st.chk[k] && st.chk[k].ok ? `'${addrFor(k)}'` : 'null', any = KINDS.some(k => st.chk[k] && st.chk[k].ok);
  const text = `ZAP = ${q('zap')}\nFEES = ${q('fees')}\n` + P.POOLS.map(x => `${x.id} pool farm = ${q(x.id)}`).join('\n');
  return step(4, 'Contracts in use', false, p('Nothing to do here if you deployed with the wallet above. These are the contracts found so far, in case you want to keep a note of them.'), el('pre', {}, text), el('div', { className: 'row' }, button('Copy settings', async () => { try { await navigator.clipboard.writeText(text); say('Copied.'); } catch { say('Select the text and copy it by hand.', true); } }, !any)));
}
function draw() {
  if (!st.old || !st.tre) { $('steps').replaceChildren(el('p', {}, 'Reading the contracts…')); return; }
  $('role').textContent = !st.me ? '' : [same(st.old.owner, st.me) && 'Staking owner', st.tre.isSigner && 'Treasury signer'].filter(Boolean).join(', ') || 'No special role';
  $('steps').replaceChildren(oldStep(),
    step(2, 'Deploy the new contracts', st.chk.zap && st.chk.zap.ok && KINDS.some(k => k !== 'zap' && k !== 'fees' && st.chk[k] && st.chk[k].ok), p(['Deploy with the wallet ', link(P.OWNER), '. The site looks for contracts from that wallet and switches them on by itself, usually within a minute of a page reload.']), st.me && !same(st.me, P.OWNER) ? p('You are connected with a different wallet. Contracts deployed from it will not switch on.', 'no') : null, p('None of these has been audited, so start with small amounts. Rewards you add cannot be taken back.'), KINDS.map(deployRow), newPool()),
    treasuryStep(), lastStep());
}
$('connect').addEventListener('click', () => st.me ? openWallet() : openWallets());
draw(); load();
window.PXSetup = { st, load, saved };
})();
