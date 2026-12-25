# PurgeX

Checks a PulseChain wallet, tests which tokens can really be sold, and swaps the clutter for PLS, PRGX or another coin.

- `site/` is the whole website. Plain HTML, CSS and JavaScript, no build step. Netlify publishes this folder.
  Price history on the Stats page comes from GeckoTerminal; everything else is read from PulseChain.
- `contracts/PurgeXZap.sol` joins a PRGX pool with one token.
- `contracts/PurgeXRewards.sol` pays PRGX to people who stake a pool share, or PRGX itself.

- `setup/` is a separate page for the owner: closes the old staking contract, deploys the new contracts, and runs treasury actions. It is **not** part of the public site. Put it on its own address.

**The contracts are not audited and not deployed.**

## After deploying a contract

The settings are in `site/engine.js`, and the setup page writes them out for you:

- `ZAP`: address of `PurgeXZap`. While it is `null`, "Use one coin" is hidden.
- `STAKE`: address of the `PurgeXRewards` that takes PRGX. While it is `null`, the Stake page uses the original contract.
- `farm` on each entry in `POOLS`: address of that pool's `PurgeXRewards`. While it is `null`, no extra rewards are shown.

To publish the source on the explorer, choose "Standard JSON input" with solc 0.8.24 and upload the file from `contracts/verify/`.

After changing a contract or `site/engine.js`, run `npm run build:setup` to refresh `setup/`.

## Tests

    npm install
    npm test

Never commit private keys or seed phrases.
