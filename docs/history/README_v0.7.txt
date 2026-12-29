SIRIUS DEX MARKET DATA OPTION B v0.7 — Developer handoff
29 December 2026 | OFFLINE FIXTURE ONLY | Not a production release

PURPOSE
Independent read-only market-data service for CoinMarketCap, packaged as
cmc-api-worker/ so the frozen Sirius DEX remains unchanged. No deployment,
live node requests, ThinkPad calls, blockchain transactions or repository
writes were performed. Do not publish synthetic data to any market tracker.

WHAT IS NEW
1. SDK response-envelope adapter (sdk-fixture-source.mjs). SDK v0.10.9
   BlockHttp.getBlockTransactionsWithPagination maps response.body.data
   and pagination.totalEntries/pageNumber/pageSize/totalPages. The new
   adapter models that response shape, using a bounded page-number
   candidate query with embedded=false. It requires a consistent declared
   total, every expected page, unique canonical identities, complete
   root/embedded counts and unchanged before/after block headers.
   Exact deployed REST query semantics, root index convention and count
   convention still require actual fixture evidence. It accepts .invalid
   synthetic source origins only; no default fetch or automatic live access.
   Earlier cursor-based adapter is retained for comparison, not automatic
   fallback. Incomplete pages never establish coverage.
2. Shared decoder now recognizes Aggregate Complete and Bonded V1/V2
   (0x4141, 0x4241, 0x4341, 0x4441). Uses confirmed block context, checks
   root and embedded metadata, rejects missing children, and refuses to
   treat root-only counts as proof of aggregate completeness. Only
   EXCHANGE_OFFER (0x425D/16989) in verified blocks yields trade candidates.
   Order creation, cancellation, ordinary transfers, pending aggregates
   and hash locks are not trades. Existing DEX code treats cost as XPX
   atomics and mosaicAmount as traded quote asset atomics for XPX-based
   pairs; the copied example alone is not proof of executed economics.
   Actual fill/receipt and partial-fill validation remain required.
3. sdk-evidence.mjs: strict fixture mosaic metadata matching the three
   pinned IDs and expected six decimals; exact uint64 supply, no default
   decimals, duplicate/foreign IDs rejected. Supply is not circulating
   supply, bridge reserve or total volume. This helper is independent of
   the collector and does not attest Mainnet state.
4. sdk-evidence.mjs: pure WebSocket wake planner. New-block height is only
   a hint to verify REST tip and resume from the durable checkpoint; it
   never proves inclusion, finality or authorizes cursor advancement.
   Debounced wake and bounded catch-up; no WebSocket connection or new
   polling timer has been implemented. Address-specific confirmations
   cannot establish global trade coverage.
5. Existing SQLite indexer and fixture signed Worker remain intact.
   New SDK-shaped adapter tested through dual-source indexer and durable
   SQLite reopen, including failed refresh invalidation. BNB/USDT direct
   market not published: routed market attribution still needs policy
   and independently validated actual execution samples.

RUN OFFLINE (Node >=22.13; tested 24.24.0, no npm dependencies)
  cd cmc-api-worker
  npm test
  node demo-sqlite.mjs --demo NEW-DIRECTORY

Test results: 108/108 passing (91 previous + 17 new).
See test-results.txt for raw output. New tests include multi-page coverage,
changed pagination, missing rows, duplicate roots, wrong page ordinals,
page budgets, empty blocks, aggregate types, root-only evidence refusal,
dual-source snapshot parity, real-origin refusal, asset metadata, wake
hints, trade-only calculations and durable SQLite recovery.

SOURCE BASIS (public source inspection, not live query validation)
All six SDK wiki pages supplied by the user informed the design:
Exchange transactions example; Get Transactions info; Get BlockChain info;
Get Mosaic info; Websocket; Aggregate complex example.
SDK pinned version v0.10.9:
https://github.com/proximax-storage/tsjs-xpx-chain-sdk/tree/v0.10.9
Source files reviewed:
src/infrastructure/BlockHttp.ts
src/infrastructure/TransactionHttp.ts
src/infrastructure/TransactionQueryParams.ts
src/infrastructure/MosaicHttp.ts
src/infrastructure/Listener.ts
src/model/transaction/TransactionType.ts
src/model/transaction/AggregateTransaction.ts
src/model/mosaic/MosaicPropertyType.ts
src/infrastructure/transaction/CreateTransactionFromDTO.ts
The SDK wrapper confirms envelope fields and query parameter support;
it does not establish how the deployed node implements every combination.
Frozen DEX RC-16.7 (ed7102402174a46883578aae990122a117d0ab0a):
https://github.com/igorgoc/sirius-clob-backend/blob/ed7102402174a46883578aae990122a117d0ab0a/dashboard/native_l1_exchange.js
The DEX is a source reference only; no changes made.

NEXT: DEVELOPER EVIDENCE REQUEST
Please supply sanitized raw response JSON captures obtained by the operator
from an authorized Testnet 2 environment, with network and capture context:
- Genesis, chain height, a block header with transaction counts, all raw
  transaction pages for one multi-page block, and a known empty block.
- Confirmed XPX/wUSDT and XPX/wBNB fills (including a partial fill); complete
  atomic BNB/wUSDT aggregate, inner ordering, associated receipts, and
  corresponding block headers/status. Include add/remove no-fill examples.
- Current order-book responses for each direct pair and evidence of how to
  reconstruct a confirmed historical order book at an exact block/hash.
- Asset metadata for all three assets, config-at-height and finality
  documentation, explicit root vs embedded transaction count semantics.
Do not include secrets, auth tokens, private keys or production access
credentials. Redactions must preserve the fields needed to correlate
public transaction/height and asset identities; otherwise mark as unusable.

PRODUCTION GATES (NOT COMPLETE)
- Validate actual REST responses and execution economics; never treat
  sparse searches, notifications or guessed receipt fields as coverage.
- Production collector integration: two genuinely independent fresh
  sources, durable high-water and finality, bounded backfill, gap handling,
  validated book reconstruction, SQLite retention/recovery and load test.
- Separately authorize independent hosting, cache publisher and
  authentication, stale/revoked snapshot handling and Cloudflare validation.
- Confirm CMC current schema, listing eligibility and exchange ingestion.
- Explicit Testnet integration approval followed by separate Mainnet
  publishing authorization. BNB/USDT remains unpublished until validated.
  Keep all production keys and frozen DEX runtime outside this package.

Do not deploy the bundled wrangler.toml. It is intentionally fixture-only,
has no real KV namespace or publication key, and disables public workers
and preview URLs. See README_v0.6.txt for previous design and limitations.

Verdict: functional offline reference; NOT a production-ready CMC feed.
