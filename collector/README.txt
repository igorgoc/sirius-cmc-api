SIRIUS CMC API | READ-ONLY COLLECTOR CANDIDATE v0.8.0
29 December 2026 | Developer handoff | No deployment

TARGET
igorgoc/sirius-cmc-api, independently verified capture commit
a76f0dde28f39e0c430d9186d13101b9978a2e42 (v0.7.2 + captures).
Add the collector/ folder only. No replacement of the existing
market-data API, no production DEX changes, no GitHub write performed here.
The version identifies the additive collector, not a tagged remote release.

WHAT IS IMPLEMENTED
- Strict Catapult REST DTO, uint64, mosaic and network parsing.
- Bounded read-only GET transport with explicit injection, HTTPS origin
  validation, redirect refusal, timeouts, byte/page/request limits.
- Genesis and asset metadata pins; node public-key and hostname separation,
  tip timestamp freshness and durable high-water.
- Two-source exact-height confirmed pages, all pages, root/child identities,
  full outer aggregate lookup and reconciliation, header recheck.
- Two-source corroboration of block payload and contiguous confirmation
  headers, bounded rollback and restart-safe SQLite checkpoint.
- Root/fill uniqueness and exact BigInt trade amounts, separate two-hop
  candidate ledger (no synthetic route volume added to direct legs).
- Local 24-hour diagnostic statistics only after contiguous coverage.
  Incomplete history or degraded source yields no metrics. No public API,
  live publication, wallet keys, trading calls or SuperContract execution.
- Optional one-shot CLI with deliberate operator read-only activation
  gate and inert example configuration; not called against actual nodes.

FILES
collector/source.mjs: read-only REST adapter.
collector/decoder.mjs: strict decoding (based on prior capture decoder).
collector/collector.mjs: SQLite ledger, corroboration and calculations.
collector/run-once.mjs: explicit one-cycle CLI and local inspect mode.
collector/config.example.json: intentionally unusable without operator
approved values. No default live endpoints, no production authorization.
collector/test-collector.mjs: capture and synthetic collector integration.
collector/test-capture-decoder.mjs: prior 12 authentic capture groups.
collector/test-results.txt: local output.

INSTALL AND VERIFY OFFLINE (NODE 24.24.0 OR COMPATIBLE NODE 24)
1. Use a clean checkout of the exact standalone capture commit, with
   docs/testnet2-reference/testnet2-fixtures/ already present.
2. Extract ZIP into the root; ensure collector/ is a new directory.
3. Run:
   node --import ./offline-guard.mjs --test collector/test-capture-decoder.mjs collector/test-collector.mjs
   npm run verify:offline -- verification-collector
   If system temporary directory is unavailable, create a local scratch
   directory and set TMPDIR to its absolute path for the first command.
4. Expected: 31 collector/decoder groups (19 new + 12 prior) pass;
   121 baseline tests pass (152 combined). Original v0.7.2 reader
   responses 8/8 and SQLite integrity were verified in the prior
   pinned review; baseline unit suite rerun here. No dependency install.
5. Review and add collector tests to the separate repo CI. Keep
   collector-local-data/, local config and verification outputs excluded
   from version control. No deploy job. Do not copy secret material.
   The collector ZIP does not duplicate developer's 58 JSON captures.

AUTHENTIC EVIDENCE AND LIMITS
The 9730365/9730366 block and confirmed standalone/full aggregate payloads
are authentic developer-supplied captures. Exact-height all-entry pages
for those blocks were reconstructed in the fixture transport from the
available complete DTOs; two simulated endpoints return those captures.
The 9718271 four-page capture is authentic and all 33 entries are read,
but the 9 full outer aggregates are not available in the fixture set.
The collector correctly refuses that block rather than assume completeness.
The empty-block page response, second source, full-day chain, reorg, and
Mainnet exchange DTO variant are simulations. No live RPC observations,
cryptographic transaction inclusion or protocol finalization proof.
Distinct hostnames and reported node keys do not prove operator independence.
Consensus depth is bounded (2..64 confirmations); policy requiring deeper
finality must be implemented and verified separately. Full outer aggregates
and page structure must be validated on the deployment's actual REST dialect.
The current reader does not interpret actual 24h market metrics or anchored
order books, and no public snapshot is produced by this collector. Direct
native legs are diagnostics; routed candidates remain separate; attribution
must be accepted by CMC before publication. Test data must never be shown
as genuine public market activity.

RESOURCE/OPERATING LIMITS
Single cycle only; no background process or deployment. Default example
uses 5 blocks/cycle and 80 requests/source, adjustable after measurement.
Per-block full verification uses at least 3 reads/source plus aggregates;
approximately 34,560 requests/day across two sources at 15s blocks,
before health, confirmation and aggregate lookups. This deliberately
conservative proof-first design is NOT validated for public RPC quotas.
Use dedicated independently operated providers or optimize with verified
range coverage before scheduling. No requests to the ThinkPad DEX.
SQLite grows with history: size, retention, disk backup/restore and
bounded large-window workloads need review. The one-shot CLI provides no
rate-limited scheduler, alerting or production publisher.

NEXT GATES
- Obtain complete 9718271 aggregate roots or equivalent full-block capture,
  plus second independent capture, empty confirmed-search page and
  chronological 24h coverage sample.
- Approve trusted providers, genesis/network/asset and historical anchor,
  confirmation depth, source quotas and resource budgets.
- Separately authorize Testnet 2 read-only staging; no live calls in
  this review. A human operator may configure and explicitly enable the
  one-shot runner after authorization. Do not enable Mainnet with the
  example config. Collectors retain checkpoints but must not publish
  on any error or degraded chain state.
- Verify rolling volumes against actual market history, anchored order
  books, and CMC venue/route/wrapped asset accounting. Implement
  authenticated cache bridge and separate Worker with production trust,
  expiry and revocation. Test independently before deployment.
- No changes to frozen DEX rc-16.7, wallet rc-15.2, bridge or ThinkPad.

VERDICT: GO for offline integration and developer review.
NO-GO for production collector scheduling or CoinMarketCap publication
until the above gates pass.
