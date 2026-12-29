SIRIUS DEX MARKET DATA - OPTION B v0.3
Independent indexer + candidate REST reader + cache publication interface
Developer handoff | 28 December 2026

STATUS
49/49 offline synthetic tests passed (32 v0.2 tests, 17 REST and cache tests).
No live requests, deployments, signing, or changes to DEX repositories.
The REST adapter is a candidate based on public Catapult REST source and
the pinned DEX parser. Actual Sirius Testnet 2 node DTOs, completeness
semantics, finality and historical orderbook data still require developer
confirmation. All public-facing output remains TESTNET2-FIXTURE; the
reference indexer refuses Mainnet. This is not a production-ready listing API.

START HERE
Node.js 20+ (tested on Node 24.24.0). No npm dependencies.
  npm test
  node demo.mjs --demo demo-state
  node export-cache.mjs demo-state/snapshot.json new-cache-envelope.json
  node serve-cache.mjs --demo demo-state
The demo HTTP viewer binds 127.0.0.1:8932 only. The snapshot expires after
120 seconds from its finalized as-of block. The cache envelope is local;
nothing is uploaded. Use fresh demo-state directory for repeat demos.
No live node connection is possible without explicitly supplying a transport.

ARCHITECTURE
  Dedicated independent Sirius nodes (future approved Testnet)
        | GET-only candidate REST reader
        | complete normalized block views / actual finalized book provider
        v
  Two-source reconciliation / exact fill indexing / checkpoint / reorg
        | atomic validated immutable snapshot
        v
  Offline integrity envelope -> authorized publisher (future)
        |
  Cloudflare read-only cache binding (Worker interface implemented)
        |
  CoinMarketCap, CoinGecko, other consumers (not yet integrated)

This deployment architecture intentionally has NO reference to the private
ThinkPad DEX, trading API, signer containers, bridge or wallet. Public read
requests never trigger a source RPC. A cache miss or stale state returns 503.
The independent collector and storage must be hosted separately to achieve
zero additional ThinkPad request load.

NEW IN v0.3
rest-source.mjs: read-only HTTPS-origin adapter with explicit supplied
transport; bounded request count, pages, response sizes, wall-clock timeout
and no redirects. Verifies /block/1 generation hash, block/network identity,
height, timestamp, count, strictly advancing pagination cursor, root and
embedded identities, canonical positions and a second block-header read
after paging. No transaction submission routes.

snapshot-envelope.mjs: schema/fixture validation, integrity checksum,
expiry and pair/market metadata checks. The SHA-256 envelope protects
against accidental corruption; it does NOT authenticate the producer.

export-cache.mjs: creates a new local envelope file from a fresh finalized
fixture snapshot. Explicitly does not upload data.

worker.mjs: Cloudflare-compatible read-only fetch handler. Reads ONLY the
MARKET_SNAPSHOT_TESTNET binding and key market-data:v0.3:testnet2:fixture.
No external fetch, writer, or Mainnet path. Cache TTL/expiry checked, returns
503 on missing, stale, invalid or corrupt envelope. Binding is a placeholder
and is not provisioned. Responses are no-store for fixture safety; production
edge caching should use a bounded TTL not exceeding the snapshot expiry.

test-rest-worker.mjs: full synthetic dual-REST -> index -> cache path,
invalid/missing identities, incomplete and repeated pages, block change
mid-page, timeout, response size, source budget, missing book provider,
corrupt/stale/missing cache and write-method refusal.

REST CONTRACT AND OPEN VALIDATION ITEMS
Candidate Catapult REST source:
https://github.com/proximax-storage/catapult-rest/blob/master/rest/src/routes/blockRoutes.js
Fetched route blob SHA: 0a40aaa33d1d2e71e739e70cadc0cd2416075fef.
The retrieved route defines GET /block/:height and
GET /block/:height/transactions using id and pageSize paging.
The corresponding database implementation queries height, sorts root
transactions, excludes dependent documents from root pages, attaches the
aggregate children:
https://github.com/proximax-storage/catapult-rest/blob/master/rest/src/db/CatapultDb.js
The upstream default branch may differ from the deployed Sirius REST build.
Do not assume source compatibility until verified against the actual Testnet.

Pinned DEX mapping:
https://github.com/igorgoc/sirius-clob-backend/blob/2aa88179fa0a2793ded0809a26ddd22d48b21e43/dashboard/native_l1_exchange.js#L2399-L2446
Confirmed exchange transaction type 16989 maps cost to XPX atomic amount,
mosaicAmount to quote atomic amount, and types 0/1 to taker sell/buy.
The v0.3 adapter requires exact meta.height/hash/id/index, signed network
version, block hash/parent/timestamp and numTransactions. Aggregate types
16705 and 16961 require exact parent hash/id, contiguous canonical embedded
indices and complete count evidence. Root-only aggregate counts are refused
until independently validated embedded-count evidence is available.
Check all these assertions against captured authorized Testnet JSON fixtures.
If deployed schema differs, update the normalizer and test it; never loosen
completeness checks just to obtain a result. Validate timestamp epochMs and
actual asset divisibility, root and child count semantics and page-size
rules. The true chain inclusion/transaction Merkle proof is NOT implemented.
Comparison of two normalized REST views is not a cryptographic proof of
canonical completeness or independence.

Testnet pins from pinned RC-16.3 SDK (reference only; validate with developer):
 Network byte 168
 Generation hash 56D112C98F7A7E34D1AEDC4BD01BC06CA2276DD546A93E36690B785E82439CA9
 XPX 13BFC518E40549D7
 USDT 4430AEFEF7E15D0C
 BNB 3CC1D3CE7447B6F9
These are not configured in the demo; all demo IDs are fake.

REQUIRED BEFORE REAL TESTNET INTEGRATION
 1. Capture small, authorized, offline-storable Testnet block/transaction
    responses including no-fill block, direct executed offer, complete
    aggregate with multiple embedded offers, and reorg/finality examples.
    Confirm deployed REST schema and time/height/count semantics with the
    chain developer. Test exact binary/SDK decoding. No external probes
    from this package.
 2. Add approved read-only transport integration on an independent host.
    Constructor requires fetchFn; none is provided by default. Validate
    independent provider ownership and freshness, not just hostnames.
    Use bounded cycles and source-specific quotas; test actual request
    rate/backfill budget before launch.
 3. Implement a verified historical-height orderbook provider. The v0.3
    adapter intentionally has no default bookReader. The existing DEX
    /depth includes optimistic state, and /trades is recent-result limited.
    Neither should be used as evidence of complete 24h confirmed history.
    Reconstruct confirmed orderbook events/expirations or use independently
    validated canonical height-pinned node evidence. Missing book => no
    full snapshot publication. The 2-hop BNB_USDT synthetic pair remains
    excluded to avoid double counting before policy approval.
 4. Replace demonstration JSON state with SQLite or PostgreSQL, incremental
    indexing, bounded retention, indexed trade windows, backups, and
    reliable publication pointers. v0.2 store keeps at most 20,000 blocks
    and reloads them; it is not large-history production-grade.
 5. Add authenticated producer (private scoped credentials only) and atomic
    versioned snapshots in Cloudflare KV or equivalent. Integrity checksum
    alone is insufficient authentication. Never expose a producer endpoint,
    live origin fallback or private DEX access to the Internet. Separate
    Testnet and Mainnet bindings and identity, strict revocation/expiry.
 6. Confirm CMC exact sample endpoint schema and listing route. CMC exchange
    criteria include public orderbooks and markets, accurate volume, spot
    market type and a minimum 60 days in operation. DEXScan integration for
    native Sirius is not confirmed. No synthetic data submitted to CMC.
 7. Perform new release audit, authorized limited Testnet integration, then
    separate explicit Mainnet/public publishing approval. No impact on
    ongoing private solo Mainnet bridge launch.

See DEVELOPER_GUIDE_v0.2.txt for prior component detail; where it describes
REST and cache layers as future work, this v0.3 README supersedes it.
These layers now have offline implementations, not live verification.

Source: https://support.coinmarketcap.com/hc/en-us/articles/360043659351-Listings-Criteria/
Source: https://github.com/igorgoc/sirius-clob-backend/blob/2aa88179fa0a2793ded0809a26ddd22d48b21e43/docs/API_AND_SDK_GUIDE.md

TEST RESULT
49 tests, 49 pass, 0 fail. Actual HTTP wrapper not live-tested, handler and
transport mocks exercised. No real chain data or listing claims. No costs or
production performance measured.
