# Sirius CMC API v0.7.2 — standalone offline reference

**Developer Option A: separate GitHub repository, `sirius-cmc-api`.** Retains the independent chain indexer design, formerly architecture Option B. No changes to the frozen Sirius DEX, wallet, bridge or ThinkPad.

## Start here

Use Node.js >=22.13 (verified 24.24.0). Run from this repository root:

```sh
npm run verify:offline -- verification-first
```

Choose a new results directory each time. Expected **121/121 tests, 8/8 simulated reader responses, SQLite integrity ok**. No third-party npm dependencies or live credentials required. See `verification-first/verification-summary.json` and associated logs. To run tests alone: `npm test`.

The test workflow uses injected synthetic sources; the offline guard rejects global fetch. It is not an OS-level network sandbox. All data are synthetic, NOT real Testnet or Mainnet market statistics. No active Wrangler config is included. Do not deploy the fixture example, or publish synthetic data.

## Documents

- [Architecture and repository decision](docs/ARCHITECTURE_AND_REPOSITORY_DECISION.txt)
- [Installation and integration guide](docs/INSTALLATION_GUIDE.txt)
- [Testing instructions](docs/TESTING_INSTRUCTIONS.txt)
- [Audit and release verification](docs/AUDIT_AND_RELEASE_VERIFICATION.txt)
- [Release notes](CHANGELOG.md)

`docs/history/` contains unchanged archival v0.2–v0.7.1 documentation only. Do not follow its obsolete installation or deployment paths. The current fixture wire version remains v0.7.1 by design; the package version is v0.7.2.

## Status

Offline development only. Production source adapter, data evidence, authentic publication, separate Cloudflare deployment and CMC acceptance are pending. No new GitHub repository has been created or pushed by this package handoff. No external security certification is claimed.
