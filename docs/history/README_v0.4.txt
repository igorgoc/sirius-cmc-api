SIRIUS DEX MARKET DATA OPTION B v0.4 — Developer handoff
28 December 2026 | OFFLINE FIXTURE ONLY | Not a production release

GOAL: independent read-only market-data service, no change to audited DEX,
bridge, wallet, SuperContract, signers, or ThinkPad. No live RPC, transaction,
server probe, deployment, or public publishing was performed in this work.

NEW IN v0.4
- book-evidence.mjs: strict, deterministic reconciliation of two synthetic
  historical order-book captures. Derives the XPX book direction from the
  pinned RC-16.4 native offer DTO mapping (sell = XPX bid; buy = XPX ask).
- Validates both pair and side coverage, chain identity, height and block
  hash, owner, uint64 quantities, expiry, residual cost, duplicate identities,
  exact decimal conversion and distinct source hostnames. Compares normalized
  per-owner offers before aggregating, not only total price levels.
- Refuses ambiguous cost rounding: the pinned backend documents C++ binary64
  rounding; exact integer and binary64 results must agree in the fixture.
  This is a conservative prototype restriction, not a consensus implementation.
  Residual cost below calculated depth is rejected rather than fabricated.
- Explicit type classification: order add 16733, execution candidate 16989,
  order remove 17245, SDA placement 16746, SDA removal 17002. SDA placement
  is not considered executed volume. AMM and SDA are not published.
- 12 new tests, 61 total passed. Includes end-to-end fixture book -> existing
  indexer (same trade volume), complete empty books, malformed or contradictory
  snapshots, missing sides, wrong chain, wrong height, duplicate and expired
  offers, ambiguous arithmetic, and optimistic data rejection.

RUN LOCALLY (no dependencies, Node >=20)
  npm test
  node demo.mjs --demo demo-state
Existing demo and cache payload schemas remain v0.3 compatible. No real data
is fetched. This package is not intended for deployment and does not provide
any default live transport. The historical capture metadata is deliberately
synthetic-only; it is not cryptographic proof of historical state. A real
height-pinned source contract is still a blocker. A current /exchange endpoint
response alone cannot be relabeled as a finalized historical snapshot.

SOURCE BASIS
Developer docs supplied by project owner in conversation:
https://bcdocs.xpxsirius.io/docs/built-in-features/exchange-market/
Exchange Market, Decentralized Exchange Market, Liquidity Provider.
The documentation text was user supplied; original website was unavailable
through the retrieval tool. Its current network applicability is not verified.
https://github.com/proximax-storage/go-xpx-chain-sdk/wiki
https://github.com/igorgoc/sirius-clob-backend/blob/2aa88179fa0a2793ded0809a26ddd22d48b21e43/dashboard/native_l1_exchange.js#L166-L199
Same file lines 318–373, 2130–2204; blob SHA
1ae7452457ff1ec478ac90d2ed7c983672c6bf8d.
The backend source was read at the exact commit above, not modified.

STILL NEEDED FROM DEVELOPER (static files only; no secrets or production access)
1. A small offline Testnet 2 capture pack with exact raw JSON for /block/1,
   /chain/height, block headers, all /block/{height}/transactions pages
   (including explicit terminal page, actual count semantics), and confirmed
   transaction lookup for standalone executed offer, partial fill, complete
   aggregate 2-hop, no-fill block, add/remove and expiration cases.
   Include public network identity, DTO/schema/REST build version, epoch,
   mosaic IDs and divisibility. Public identifiers only; never keys or tokens.
2. A documented method to obtain a complete offer state pinned to a canonical
   finalized block. Raw /exchange/sell/{mosaicId} and /exchange/buy/{mosaicId}
   samples from both independent sources, including owner, amount,
   initialAmount, initialCost, deadline and residualCost where supplied.
   Include evidence on whether state is height-pinned, pagination, permanence,
   partial-fill rounding and expiry semantics. Current-height samples alone
   are useful for DTO validation but insufficient for finalized publication.
3. An approved public volume policy for atomic 2-hop routes, including whether
   the two native execution legs count in their actual markets and whether a
   synthetic BNB/USDT display is separately labeled/excluded from exchange
   aggregate volume. Do not infer a 2-hop trade from mere co-occurrence.
4. Public canonical Mainnet asset IDs and network pins when developer approves
   the separate market-data integration; verified finality and independent
   data source ownership. No Mainnet changes required now.
5. CoinMarketCap target schema/listing process approval; durable storage and
   authenticated snapshot publication; actual Testnet validation on a separate
   host. Public requests must only read cached market snapshots.

RELEASE STATUS: development progress only. v0.4 remains fixture-only.
No claim of CoinMarketCap acceptance or complete production integration.
The previous README_v0.3.txt and DEVELOPER_GUIDE_v0.2.txt retain architectural
context and earlier open items. Latest instructions in this README prevail.
