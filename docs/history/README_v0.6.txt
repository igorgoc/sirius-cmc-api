SIRIUS DEX MARKET DATA OPTION B v0.6 — Developer handoff
28 December 2026 | OFFLINE FIXTURE ONLY | Not a production release

Goal: independent read-only CoinMarketCap market-data API. This ZIP contains
one self-contained cmc-api-worker/ directory; it may be reviewed separately
without changing the frozen DEX backend, frontend, bridge, signer software,
SuperContract or ThinkPad. No live RPC, blockchain transaction, deployment,
repository write or public publishing was performed.

NEW IN v0.6
1. mainnet-pins.mjs: immutable public reference metadata from pinned RC-16.5
   and developer handoff. Network byte 184, genesis generation hash
   10540AD3A1BF46B1A05D8B1CF0252BC9FB2E0B53CFD748262B0CE341CEAFEB6B.
   XPX   402B2F579FAEBC59
   wUSDT 1F860AF8E86E6BB0
   wBNB  29359BDADDA3F2FD
   All six decimals, developer-attested, not independently verified on-chain.
   Candidate node origins arcturus, aldebaran and betelgeuse are reference
   metadata only. The new selector REQUIRES .invalid synthetic origins;
   actual endpoints are never contacted by this package's offline tests.
2. freshness-evidence.mjs: strict offline evidence model for network/genesis,
   current tip timestamp, explicit previous high-water height, peer lag,
   distinct hostnames, >=2 agreeing sources, canonical common confirmation
   target and common checkpoint hash/timestamp. No singleton health, stale
   equal-height quorum or silent fallback. The high-water output must be
   committed durably by future authorized collector integration. Absolute
   timestamp freshness and common checkpoint agreement are necessary evidence,
   not a consensus finality certificate or proof of provider independence.
   This model is tested independently; not integrated into a live collector.
3. bounded-trade-query.mjs: pure query planner for the documented
   /transactions/confirmed?type[]=16989&embedded=true&pageSize=50&order=desc
   &fromHeight=... dialect. Requires positive bounded lookback and explicit
   coverage cursor. It flags prior history gaps and never authorizes cursor
   advancement. Sparse or result-limited search is only a candidate hint;
   the existing complete block scan remains the authoritative fixture path.
   Actual search pagination and upper-bound semantics still need evidence.
   No new real REST transport or automatic queries are implemented here.
4. signed-cache.mjs / signed-worker.mjs: authenticated fixture cache prototype
   using WebCrypto Ed25519 signatures with domain-separated fixture scope and
   an explicitly pinned publication public key. Producer signing identity is
   a separate application identity, NOT a blockchain wallet or DEX key.
   The test suite creates ephemeral synthetic signing keys only, no real keys
   are included. Reader rejects wrong key, wrong scope, edited payload, stale
   snapshot, unsigned legacy envelope, non-fixture data and all write methods.
   Reads only a dedicated cache key via the fixture binding; no RPC fallback,
   no external calls or public writer. Production key rotation, anti-replay
   across fresh envelopes, authenticated publishing, KV consistency and
   Cloudflare runtime validation still outstanding. Ed25519 verified locally
   using Node WebCrypto, not a deployed Worker.
5. Dedicated wrangler.toml selects signed-worker.mjs, disables workers.dev
   and preview URLs, contains no real namespace or key and is intentionally
   not deployment-ready. Older worker.mjs / wrangler.example.toml remain as
   v0.5 fixture references, not deployment alternatives. No deployment script.

RUN LOCALLY (Node 22.13+; tested 24.24.0, no npm dependencies)
  cd cmc-api-worker
  npm test
  node demo-sqlite.mjs --demo NEW-DIRECTORY
91/91 passing tests: 76 prior + 15 new fixture reference tests. The SQLite
fixture indexer remains Testnet 2 only. The actual signed Worker likewise
accepts only Testnet 2 fixture snapshots. Real Mainnet IDs are documentation
pins only; no new Mainnet publishing switch. No synthetic data goes to CMC.

SOURCE BASIS
Developer's RC-16.5 handoff and source checked at:
https://github.com/igorgoc/sirius-clob-backend/tree/d9e51b0bb14ce50a65b68ad8e37f7eaa1fe3aeeb
- dashboard/testnet2_config.js:55-57 (network, genesis, XPX)
- cloudflare-watchtower/wrangler.toml:23,28-29 (node candidates, wrapped IDs)
- dashboard/native_l1_exchange.js:2382-2401 (query dialect, bounded lookback)
Developer latency / node synchronization observations were not independently
measured. Use two truly independent synced providers; hostname distinction
alone does not establish operational independence. Do not query ThinkPad.

REMAINING BEFORE PRODUCTION
A. Actual authorized offline raw REST samples: block header, all transaction
   pages, confirmed standalone execution and atomic 2-hop, no-fill block,
   receipts, finality, current and truly height-pinned historical books,
   /config/{height}, pagination and network/asset pin validation. See previous
   README files for exact capture requirements. Never adopt a sparse query as
   proof of full trade history.
B. Wire source evidence and durable high-water to a separately hosted
   collector, validate actual confirmation/finality and genuine source
   independence, no unbounded queries, bounded backfill budgets and cursor
   retention, SQLite retention, backup/restore and scale testing.
C. Approve BNB_USDT routed market classification and volume policy; it is
   not currently published. Distinguish two native legs and synthetic market;
   avoid double counting or inference from transaction co-occurrence alone.
D. Authorize a separate publication identity, private scoped cache writer,
   freshness/revocation/rotation and version ordering, monitor independent
   collector and cloud runtime. No actual producer deployment provided.
E. Confirm CoinMarketCap exact API schema, exchange listing/DEX integration
   requirements, and actual Mainnet ingestion. Acceptance is not guaranteed.
F. Explicit approval for separate Testnet validation, then separate Mainnet
   and public publishing approval, without modifying DEX launch code.

STATUS: offline development only, not production GO or listing approval.
Earlier README_v0.5.txt and README_v0.4.txt preserve previous architectural
context and limitations; this document supersedes older release instructions.
