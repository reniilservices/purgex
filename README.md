# PurgeX

Checks a PulseChain wallet, tests which tokens can really be sold, and swaps the clutter for PLS, PRGX or another coin.

- `site/` is the whole website. Plain HTML, CSS and JavaScript, no build step. Netlify publishes this folder.
  Price history on the Stats page comes from GeckoTerminal; everything else is read from PulseChain.
  The Swap page trades 13 trusted coins at the best price across PulseX V1, PulseX V2, 9mm V2 and 9inch V2, with no added fee.
- `contracts/PurgeXZap.sol` joins a PRGX pool with one token.
- `contracts/PurgeXRewards.sol` pays PRGX to people who stake a pool share.

- `contracts/PurgeXFees.sol` runs swaps and junk sales through the exchanges and keeps 0.3% or 1%. Fees can only become PRGX: half is burned, half goes to the rewards wallet.
- `site/deploy/` is the owner's setup page, at purgex.xyz/deploy: closes the old staking contract, deploys the new contracts, and runs treasury actions. It is not linked from the site, and the contracts accept only their owners' wallets.

**The contracts are not audited and not deployed.**

## After deploying a contract

The settings are in `site/engine.js`, and the setup page writes them out for you:

- `ZAP`: address of the `PurgeXZap`. While it and a pool's `farm` are `null`, the site looks for contracts that the owner's wallet deployed, checks their code against `PRINT`, and uses them.
- `farm` on each entry in `POOLS`: address of that pool's `PurgeXRewards`. While it is `null`, no extra rewards are shown.

To publish the source on the explorer, choose "Standard JSON input" with solc 0.8.24 and upload the file from `contracts/verify/`.

After changing a contract, run `npm run build:setup` to refresh the code the setup page deploys.

## Tests

    npm install
    npm test

Never commit private keys or seed phrases.
