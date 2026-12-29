SIRIUS DEX MARKET DATA OPTION B v0.7.1
29 December 2026 | Debugged offline reference | NOT FOR PUBLICATION

This is a self-review and corrective successor to v0.7. No change was made
to audited Sirius DEX releases, wallets, bridge, signers or ThinkPad.
All network-shaped tests use synthetic fixtures. CMC cannot yet ingest real
Mainnet data from this package; do not deploy it.

RUN (Node >=22.13, tested 24.24.0, no npm dependencies)
  cd cmc-api-worker
  npm test
  node demo-cmc-reader.mjs
  node demo-sqlite.mjs --demo NEW-DIRECTORY

New: 117/117 tests passed (108 prior + 9 audit regression groups).
The local reader demonstration returns eight HTTP 200 responses using
a temporary in-memory application signing identity and synthetic cache.
See cmc-reader-demo-output.json for example bodies and headers, labeled
synthetic. No sockets or real public endpoints were opened.

WHAT CHANGED
- Strict public snapshot validator: consistent summary/trades/depth,
  positive exact prices, canonical unique trade IDs and timestamp ordering,
  volume reconciliation for fully represented 24-hour windows; lower-bound
  checks for a capped 200-row preview. Does NOT prove execution or full
  historical coverage from the preview alone.
- Direct snapshot builder validates uint64 quantities, coverage start,
  maximum TTL and exclusive expiry. Reference indexer refuses duplicate
  transaction roots across retained blocks; SQLite had a unique root index.
- Shared snapshot validation is used on SQLite cache readback.
- Reader bounds route/query handling before accessing cache; exposes
  explicit as-of, window-start and expiry headers. No implicit Mainnet
  mode; no public publishing.
- Signed cache namespace and signature domain are now version v0.7.1.
  Old fixture envelopes are deliberately not interchangeable.
- Read-only local demo for /health, /pairs, /summary, /ticker, /orderbook
  and /trades. Numeric decimals serialized as strings; no claim that CMC
  has accepted this exact schema or endpoint naming.

Read AUDIT_v0.7.1.txt for findings, evidence and production gates.
README_v0.7.txt and README_v0.6.txt preserve prior source and architecture details.

PRODUCTION STATUS: NO-GO for real CMC publishing.
Remain separate from the DEX launch. Real source evidence, book/finality
integration, independently hosted collector, revocable authenticated cache
publication, operational validation, and CMC integration approval are needed.
Do not use the intentionally incomplete fixture wrangler.toml to deploy.
