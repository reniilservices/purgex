# PurgeX

Checks a PulseChain wallet, tests which tokens can really be sold, and swaps the clutter for PLS, PRGX or another coin.

- `site/` is the whole website. Plain HTML, CSS and JavaScript, no build step. Netlify publishes this folder.
- `contracts/PurgeXZap.sol` joins a PRGX pool with one token.
- `contracts/PurgeXRewards.sol` pays PRGX to people who stake a pool share, or PRGX itself.

**The contracts are not audited and not deployed.**

## After deploying a contract

Both settings are in `site/engine.js`:

- `ZAP`: address of `PurgeXZap`. While it is `null`, "Use one coin" is hidden.
- `farm` on each entry in `POOLS`: address of that pool's `PurgeXRewards`. While it is `null`, no extra rewards are shown.

Compile with Solidity 0.8.24, optimizer on, EVM version `paris`.

## Tests

    npm install
    npm test

Never commit private keys or seed phrases.
