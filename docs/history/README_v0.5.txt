SIRIUS DEX MARKET DATA OPTION B v0.5 — Developer handoff
28 December 2026 | OFFLINE FIXTURE ONLY | Not a production release

GOAL: independent read-only market-data service. No changes to the frozen
DEX, bridge, wallet, SuperContract, operators, or ThinkPad. No real RPCs,
transaction signing, live probes, deployment or publication performed.

NEW IN v0.5
- sqlite-indexer.mjs: dependency-free Node built-in SQLite storage prototype.
  Uses WAL, synchronous FULL, foreign keys, transactional block/roots/fill
  insertion and deletion, unique identities, indexed timestamps and pair
  ordering. Atomic batch rollback and atomic checkpoint/snapshot commit;
  previous snapshot invalidated before a refresh. Explicit single-writer
  lock; after a crash, inspect the database and verify no writer exists before
  removing the lock. Read-only snapshot access checks expiry and checksum.
- Stores block identities and normalized block digests, not original raw
  transaction data. Full historical block/fill/root tables remain on disk;
  no automatic pruning or backup implementation yet. Only the exact 24h
  timestamp window plus up to 200 latest trades per pair are read for a
  snapshot. Current 99,600 window-row bound fails closed rather than truncates.
  No performance/load measurements. SQLite is local single-host storage;
  no network filesystems or multi-host writers supported in this reference.
- config-evidence.mjs: offline contract for two-source historical config
  observations with requested height, effective height and block/genesis
  identities. Rejects invalid fields/disagreement; bounded cache keyed by
  exact block identity. NEVER infers validity at unobserved future heights.
  This is deliberately independent of the actual REST adapter until the
  deployed /config/{height} schema and historical semantics are confirmed.
  No live config route added. The prototype configuration fixture uses
  illustrative fields; not a claim about actual Sirius network settings.
- 15 new local tests, 76 total passed on Node 24.24.0. SQLite tests cover
  clean restart, reference equivalence, reorg rollback, partially failed
  cycle, stale snapshot invalidation, duplicate roots, insufficient history,
  exact rolling window boundary, last price for a quiet market, and refusal
  of mismatched config / Mainnet / overlapping writers. Config tests cover
  identity, strict values, contradictory data, and bounded cache.

RUN LOCALLY (no dependencies; Node 22.13+; tested Node 24.24.0)
  npm test
  node demo-sqlite.mjs --demo NEW-DIRECTORY
The demo requires a new directory and uses only synthetic Testnet 2 archives.
Existing v0.3/v0.4 JSON demo and Worker fixture interface unchanged. v0.5
SQLite snapshot uses the same wire schema and envelope contract; publisher
and actual Cloudflare deployment not implemented. Original snapshot envelope
integrity is not producer authentication. All public-facing output is labeled
TESTNET2-FIXTURE. No real trading data may be published from this prototype.

SOURCE BASIS
User-provided Sirius Cheat Sheet documentation states REST uint64 as
[lower, higher], ~15 second average block interval, and historical network
configuration at /config/{block_height}; effective height can predate the
requested height. These are documentation claims, not live verification.
https://bcdocs.xpxsirius.io/docs/cheatsheet/
The user-provided doc text and v0.4 source references remain in README_v0.4.txt.
Current deployed REST schema, block finality semantics, independent source
ownership, and historical book data are not yet established. The prior
candidate REST adapter remains unchanged; do not make real requests.

STILL NEEDED (when documentation is available)
1. Exact /config/{height} JSON captures at two heights, one before and one
   after a known configuration change, including response effective height
   and actual config field names/encoding. Public source files only.
2. Confirmed block and transaction REST response examples (standalone,
   aggregate 2-hop, no-fill) with full page/count schema, timestamps, finality
   and receipt semantics; actual historical height-pinned book evidence from
   independent nodes. See README_v0.4.txt for exact capture requirements.
3. Pin approved Mainnet mosaic IDs, genesis, decimals; establish finality,
   route attribution, data completeness, exchange ownership policy and CMC
   exact API contract. Do not count unproven routed/SDA or AMM execution.
4. Production database retention (including pre-window latest trade and reorg
   horizon), storage integrity/backup/restore, authenticated snapshot producer,
   schema migration, bounded RPC budgets, source timeouts, monitoring, and
   independent host approval. Public consumer requests must read cache only.
5. Separate authorized Testnet integration, independent review, explicit
   Mainnet/public publishing approval. No changes to audited DEX required.

LIMITATIONS
SQLite is an incremental reference implementation, not a fully hardened
production database. Verified checkpoints compare normalized digests, not
cryptographic chain inclusion proofs; historical database corruption is not
fully audited. Crash tests exercise transactional exceptions and reopen, not
an OS power-loss fault injector. No real node, production-scale load or live
CoinMarketCap ingestion testing. Historical config evidence is not integrated
into validation of actual chain transactions. Full on-disk retention remains
intentional until pruning/rollback policy is specified. Existing BNB_USDT
synthetic market remains unpublished to avoid incorrect attribution.

Release status: OFFLINE DEVELOPMENT ONLY, not a production GO.
Older README files retain relevant detail, latest instructions prevail.
