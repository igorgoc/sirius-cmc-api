# Release notes

## 0.7.2 — standalone repository handoff

- Developer Option A selected: independent `sirius-cmc-api` GitHub repository; retain the earlier independent-indexer design.
- All existing 117 tests and market-data implementation retained unchanged.
- Private package identity, root-level layout, dependency-free one-command offline verification, four repository boundary tests (121 total), and a test-only GitHub Actions workflow.
- Default fetch blocked during offline validation; no active Wrangler deployment configuration. Example signed reader config intentionally unusable until separately reviewed.
- Current fixture signing domain/cache key remains v0.7.1. No format migration.
- Updated installation, testing, architecture and audit documents. Historical docs retained separately.
- No live data, deployments, CI runs on GitHub, repository creation, code change to the DEX, or production approval.

See docs/ for current instructions. v0.7.1 remains a historical reference.
