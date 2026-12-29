# Sirius Native L1 Exchange (`catapult.plugins.exchange`) — Trade & Market-Data Decoding Guide

> **Purpose:** Authoritative technical reference for the standalone CoinMarketCap Market Data API (`igorgoc/sirius-cmc-api`, independent blockchain indexer + Cloudflare Worker).  
> **Scope Isolation:** Read-only reference derived from the audited frozen DEX backend (`igorgoc/sirius-clob-backend` tag **`rc-16.7`**, commit `ed7102402174a46883578aae990122a117d0ab0a`), ProximaX protocol C++ source (`proximax-storage/cpp-xpx-chain`), and live sanitized public **Sirius Testnet 2** REST payloads (`testnet2-fixtures/`). Zero private keys, credentials, or Mainnet transactions are included.

---

## 1. Network Constants (Testnet 2 vs. Live Sirius Mainnet)

| Parameter | Sirius Testnet 2 (Fixtures) | Sirius Mainnet (Production) |
|---|---|---|
| Network Type Byte (`(version >>> 24) & 0xFF`) | `168` (`0xA8`) | `184` (`0xB8`) |
| Genesis Generation Hash (`/block/1` `meta.generationHash`) | `56D112C98F7A7E34D1AEDC4BD01BC06CA2276DD546A93E36690B785E82439CA9` | `10540AD3A1BF46B1A05D8B1CF0252BC9FB2E0B53CFD748262B0CE341CEAFEB6B` |
| Nemesis Epoch Offset (`NEMESIS_EPOCH_MS`) | `1459468800000` (`2016-04-01T00:00:00.000Z`) | `1459468800000` (`2016-04-01T00:00:00.000Z`) |
| Native `XPX` Mosaic ID (6 decimals) | `13BFC518E40549D7` | `402B2F579FAEBC59` |
| `USDT` / `wUSDT` Mosaic ID (6 decimals) | `4430AEFEF7E15D0C` | `1F860AF8E86E6BB0` |
| `BNB` / `wBNB` Mosaic ID (6 decimals) | `3CC1D3CE7447B6F9` | `29359BDADDA3F2FD` |
| Public HTTPS REST Nodes | `https://api-2.testnet2.xpxsirius.io`, `https://api-1.testnet2.xpxsirius.io` | `https://arcturus.xpxsirius.io`, `https://betelgeuse.xpxsirius.io`, `https://aldebaran.xpxsirius.io` |

> **Important Mainnet Mosaic ID Note:** Production Mainnet uses the live permanent wrapped bridge mosaics deployed at Mainnet block `14,493,809` (`wUSDT = 1F860AF8E86E6BB0`, `wBNB = 29359BDADDA3F2FD`), configured via `SIRIUS_USDT_MOSAIC_ID` / `SIRIUS_BNB_MOSAIC_ID`. Do **not** use the legacy placeholder defaults in `testnet2_config.js` (`7525381A...` / `1E5C5FAD...`).

---

## 2. Node Health & Network Identity Validation Quirks

Observed empirically across both Testnet 2 (`blocks/node_info.json`) and Mainnet (`arcturus.xpxsirius.io`):

1. **`/node/info` `networkIdentifier` is `223` (`0xDF`) on BOTH Testnet 2 and Mainnet.**
   - Use `/node/info` strictly to confirm **underlying Catapult daemon liveness** (HTTP `200` + valid 64-hex `publicKey`). A dead Catapult daemon (e.g., `aldebaran.xpxsirius.io` when MongoDB REST stays up while Catapult is stopped) returns HTTP `503` / `ServiceUnavailable` on `/node/info` even while `/chain/height` still returns a stale cached height.
2. **Verify network identity via `/block/1` and `/block/{height}` (not `/node/info`):**
   - `/block/1`: `meta.generationHash` MUST match the canonical 64-hex generation hash for the target network.
   - `/block/{height}`: `((block.version >>> 0) >>> 24) & 0xFF` MUST equal `184` (Mainnet) or `168` (Testnet 2), `u64(block.height) === height`, and `NEMESIS_EPOCH_MS + Number(u64(block.timestamp))` MUST be recent (wall-clock freshness guard).

---

## 3. Binary & JSON Primitive Decoding Rules

### 3.1 Unsigned 64-Bit Little-Endian Tuples (`[low, high]`)
Catapult REST represents 64-bit unsigned integers (`mosaicId`, `height`, `timestamp`, `amount`, `mosaicAmount`, `cost`, `initialAmount`, `initialCost`, `deadline`, `maxFee`) as `[low_u32, high_u32]` arrays.

- **Critical JavaScript Pitfall (Bit-31 Sign Extension & >32-Bit Values):**
  - Real values exceed `2^32 - 1` routinely (e.g. `initialCost: [2467466624, 106]` = `457,734,000,000` atomic XPX; `cost: [1668403623, 1]` = `5,963,370,919` atomic XPX) and `low` values routinely set bit 31 (e.g. Testnet 2 USDT `mosaicId: [4158741772, 1144041214]` -> `0x4430AEFEF7E15D0C`).
  - Always coerce both halves as unsigned 32-bit before `BigInt` shifting:
    ```js
    function u64DtoToBigInt(v) {
      if (typeof v === 'bigint') return v;
      if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.trunc(v));
      if (typeof v === 'string' && /^\d+$/.test(v)) return BigInt(v);
      if (Array.isArray(v) && v.length === 2) {
        return (BigInt(v[1] >>> 0) << 32n) + BigInt(v[0] >>> 0);
      }
      return 0n;
    }
    function u64DtoToHex(v) {
      return u64DtoToBigInt(v).toString(16).toUpperCase().padStart(16, '0');
    }
    ```
  - **Source reference:** `dashboard/native_l1_exchange.js:128-142` (`rc-16.7`).

### 3.2 Polymorphic `residualCost` Schema Across Endpoints
- In `GET /exchange/buy/{mosaicId}` (`orderbook/exchange_buy_usdt_asks.json`), `residualCost` is serialized as a **decimal string** (e.g. `"319629081"`).
- In `GET /account/{accountId}/exchange` (`orderbook/account_exchange_maker_partial_fills.json`), `residualCost` is serialized as a **`[low, high]` tuple** (`[319629081, 0]`).
- `GET /exchange/sell/{mosaicId}` offers do **not** have a `residualCost` field.
- Always parse `residualCost` through `u64DtoToBigInt(...)`.

### 3.3 Block Timestamps
- `block.timestamp` in `/block/{height}` is **milliseconds since Nemesis epoch** (`2016-04-01T00:00:00.000Z`).
- Exact UTC Unix timestamp (ms):
  ```js
  const unixMs = 1459468800000 + Number(u64DtoToBigInt(block.timestamp));
  ```
- Example (`blocks/block_9730366_two_hop_trade.json`): `timestamp` is immutable per confirmed block height and should be cached by `height` (never fabricated from `Date.now()`).
- **Source reference:** `dashboard/native_l1_exchange.js:76, 2002-2030`.

---

## 4. Catapult Exchange V1 Protocol Mechanics & Exact Trade Proof

### 4.1 Transaction Type Codes
| Constant | Decimal | Hex | Role |
|---|---|---|---|
| `ADD_EXCHANGE_OFFER` | `16733` | `0x415D` (v4) | Maker posts a resting limit offer (locks Quote mosaic or XPX in protocol escrow). |
| `EXCHANGE_OFFER` | `16989` | `0x425D` (v2) | Taker matches 1..255 resting maker offers atomically — **THE ONLY TRANSACTION TYPE THAT EXECUTES TRADES**. |
| `REMOVE_EXCHANGE_OFFER` | `17245` | `0x435D` (v2) | Maker cancels resting offer and reclaims remaining escrowed asset (note: uses field `offerType`, not `type`!). |
| `AGGREGATE_COMPLETE` | `16705` | `0x4141` (v3) | Atomic bundle of sequential inner transactions (used for 2-hop `BNB/USDT` swaps, atomic replace `[17245, 16733]`, hybrid sweep+rest `[16989, 16733]`, optional router fee `16724`). |
| `TRANSFER` | `16724` | `0x4154` | Standard transfer (optional transparent UI router fee leg `SiriusDEX:L1_*_FEE:...` when enabled; **not** a trade). |

**Source reference:** `dashboard/native_l1_exchange.js:30-36`.

### 4.2 Offer Type Orientation (Critical — Maker Perspective vs. DEX Pair Perspective!)
Every native L1 offer on Sirius Exchange V1 trades a **Quote Mosaic** (`USDT` or `BNB`) against native **`XPX`** (the chain currency mosaic):

| Catapult `offer.type` | Protocol Name | What Maker Does | Order Book Side (`XPX/Quote`) | What Taker Does in `16989` | Taker Trade Side (`XPX/Quote`) |
|---|---|---|---|---|---|
| `0` | `SELL_OFFER` | Maker locks Quote mosaic, receives XPX | **BID** on `XPX/Quote` (`/exchange/sell/{quoteMosaic}`) | Taker pays `cost` (XPX), receives `mosaicAmount` (Quote) | **`SELL`** XPX |
| `1` | `BUY_OFFER` | Maker locks XPX (`initialCost`), receives Quote | **ASK** on `XPX/Quote` (`/exchange/buy/{quoteMosaic}`) | Taker pays `mosaicAmount` (Quote), receives `cost` (XPX) | **`BUY`** XPX |

**Warning on REST `price` field in `/exchange/sell` & `/exchange/buy`:**  
Catapult REST returns `"price": initialCost / initialAmount`, which is **XPX per 1 Quote** (e.g., `6211.18 XPX/USDT`). DEX / CoinMarketCap `XPX/USDT` and `XPX/BNB` markets quote **Quote per 1 XPX** (`initialAmount / initialCost`, adjusted for decimals — both XPX, USDT, and BNB have 6 decimals, so `priceQuotePerXpx = quoteAtomic / baseAtomic`).

### 4.3 Why Confirmed `type = 16989` `offers[]` Are 100% Exact Executed Trades (and Why `/block/{h}/receipts` Contains ZERO Exchange Receipts)

Verified directly from **ProximaX `catapult-server` C++ consensus code (`proximax-storage/cpp-xpx-chain`)** AND confirmed against 5 live Testnet 2 blocks (`receipts/block_*_receipts_*.json`):

1. **Exact Price Equality Enforced at Consensus (`plugins/txes/exchange/src/validators/ExchangeValidator.cpp`):**
   - `ExchangeValidator` rejects any `ExchangeOffer` (`16989`) unless **every** matched offer leg satisfies ALL of:
     - `pMatchedOffer->Owner != notification.Signer` (protocol-level self-trade prevention: `Failure_Exchange_Buying_Own_Units_Is_Not_Allowed`).
     - `(Owner, MosaicId)` is unique within the `16989` transaction (`Failure_Exchange_Duplicated_Offer_In_Request`).
     - Resting offer exists and `offer.Deadline > currentHeight`.
     - `offer.Amount >= pMatchedOffer->Mosaic.Amount` (`Failure_Exchange_Not_Enough_Units_In_Offer`).
     - **EXACT COST EQUALITY:** `offer.cost(pMatchedOffer->Mosaic.Amount) == pMatchedOffer->Cost` (`Failure_Exchange_Invalid_Price`), where (`plugins/txes/exchange/src/state/ExchangeEntry.cpp`):
       - `SellOffer::cost(m) = std::ceil(double(InitialCost) * double(m) / double(InitialAmount))`
       - `BuyOffer::cost(m)  = std::floor(double(InitialCost) * double(m) / double(InitialAmount))`
2. **Exact Settlement Transfers (`plugins/txes/exchange/src/plugins/ExchangeTransactionPlugin.cpp`):**
   - For `OfferType::Sell` (`0`): transfers exact `pOffer->Cost` (XPX) from taker → maker, and credits exact `pOffer->Mosaic.Amount` (Quote) to taker.
   - For `OfferType::Buy` (`1`): transfers exact `pOffer->Mosaic.Amount` (Quote) from taker → maker, and credits exact `pOffer->Cost` (XPX) to taker.
   - If any leg (or any inner tx in an `AggregateComplete`) fails validation or balance checks, the entire transaction fails atomically and **never** appears in `/transactions/confirmed`.
3. **Zero Exchange Receipts in Exchange V1 (`plugins/txes/exchange/src/observers/`):**
   - Across `ExchangeObserver.cpp`, `OfferObserver.cpp`, `RemoveOfferObserver.cpp`, and `CleanupOffersObserver.cpp`, `catapult.plugins.exchange` makes **zero** receipt calls (`StatementBuilder().addReceipt` is never invoked).
   - Note: `OfferExchangeReceipt` (`ReceiptType = 45674`) in `tsjs-xpx-chain-sdk` belongs exclusively to the separate **SDA Exchange (V2)** plugin, which is **not** active on Sirius Mainnet or Testnet 2.
   - All 5 live Testnet 2 exchange blocks in `receipts/` contain **only** block-level `type: 8515` (`Harvest_Fee`) at `source: { primaryId: 0, secondaryId: 0 }`.
4. **Conclusion for Indexer:**
   - For any confirmed `type = 16989` transaction (standalone or embedded inside `16705`), each entry `o` in `transaction.offers[]` is the **authoritative, consensus-settled executed fill**:
     - `baseAtomic  = u64DtoToBigInt(o.cost)` (XPX in 6-decimal atomic units)
     - `quoteAtomic = u64DtoToBigInt(o.mosaicAmount)` (USDT or BNB in 6-decimal atomic units)
     - `baseAmount  = Number(baseAtomic) / 1e6`
     - `quoteAmount = Number(quoteAtomic) / 1e6`
     - `price       = quoteAmount / baseAmount` (Quote per 1 XPX)
     - `takerSide   = Number(o.type) === 1 ? 'BUY' : 'SELL'` (with respect to `XPX/Quote`)
   - **Source reference:** `dashboard/native_l1_exchange.js:2424-2472` (`rc-16.7`).

---

## 5. Worked Empirical Proof — Multi-Step Partial Fill Reconciliation (Zero Atomic-Unit Drift)

Traced end-to-end across `lifecycle/partial_fill_01..04*.json` and `orderbook/account_exchange_maker_partial_fills.json` for Maker `F2BE7B9A2157...` (`USDT` `BUY_OFFER`, Catapult `type = 1`, Ask on `XPX/USDT`):

| Step | Fixture File | Height | Event | `mosaicAmount` (USDT atomic) | `cost` (XPX atomic) | Remaining `amount` | Remaining `residualCost` |
|---|---|---|---|---:|---:|---:|---:|
| 1 | `lifecycle/partial_fill_01_add_usdt_buy_offer.json` | 9,722,873 | `AddExchangeOffer` (`16733`) | `6,372,333` (`initialAmount`) | `6,303,000,000` (`initialCost`) | `6,372,333` | `6,303,000,000` |
| 2 | `lifecycle/partial_fill_02_fill1_standalone.json` | 9,729,042 | Standalone `16989` (Fill #1) | `-10,110` | `-10,000,000` | `6,362,223` | `6,293,000,000` |
| 3 | `lifecycle/partial_fill_03_fill2_standalone.json` | 9,730,363 | Standalone `16989` (Fill #2) | `-10,110` | `-10,000,000` | `6,352,113` | `6,283,000,000` |
| 4 | `lifecycle/partial_fill_04_fill3_inside_2hop_aggregate.json` | 9,730,365 | 2-Hop Aggregate `16705` -> inner `16989` (Fill #3) | `-6,028,968` | `-5,963,370,919` | `323,145` | `319,629,081` |
| **Live** | `orderbook/exchange_buy_usdt_asks.json` | live | `/exchange/buy/4430AEFEF7E15D0C` | — | — | **`323,145`** | **`"319629081"`** |

- Formula check on Fill #3: `Math.floor(6303000000 * 6028968 / 6372333) = Math.floor(5963370919.881306) = 5,963,370,919` (**0 atomic-unit difference**).
- Reconciliation: `6,372,333 - (10,110 + 10,110 + 6,028,968) = 323,145` and `6,303,000,000 - (10,000,000 + 10,000,000 + 5,963,370,919) = 319,629,081` (**exact match**).

---

## 6. Atomic Two-Hop `BNB/USDT` Recognition & Anti-Double-Counting Specification

### 6.1 On-Chain Structure of a 2-Hop `BNB/USDT` Swap
Sirius DEX executes `BNB/USDT` atomically in 1 signature and 1 block using an `AggregateComplete` (`type = 16705`) containing two sequential `ExchangeOffer` (`type = 16989`) inner transactions (plus an optional 3rd `Transfer` `16724` inner transaction for the transparent UI router fee):

1. **`BUY BNB` with `USDT` (`USDT -> XPX -> BNB`)** — Fixture: `two-hop/bnb_usdt_buy_bnb_aggregate_full.json` (`D42AF25F...`, height `9730365`):
   - Inner `index: 0` (`16989`): **Hop 1 (`USDT -> XPX`)** — `mosaicId = USDT`, `offer.type = 1` (`BUY_OFFER`, taker pays `6,028,968` atomic USDT = `6.028968 USDT`, receives `5,963,370,919` atomic XPX).
   - Inner `index: 1` (`16989`): **Hop 2 (`XPX -> BNB`)** — `mosaicId = BNB`, `offer.type = 0` (`SELL_OFFER`, taker pays `5,963,369,964` atomic XPX across 3 makers, receives `268 + 270 + 269 = 807` atomic BNB = `0.000807 BNB`).
   - Bridge XPX invariant: `hop1XpxReceived (5,963,370,919) >= hop2XpxSpent (5,963,369,964)` (surplus `955` atomic XPX rounding dust retained by taker).
   - Resulting `BNB/USDT` execution: `side = BUY`, `baseAmount = 0.000807 BNB`, `quoteAmount = 6.028968 USDT`, `price = 6.028968 / 0.000807 = 7,470.8401487 USDT/BNB` (Testnet 2 rate).

2. **`SELL BNB` for `USDT` (`BNB -> XPX -> USDT`)** — Fixture: `two-hop/bnb_usdt_sell_bnb_aggregate_full.json` (`818944E9...`, height `9730366`):
   - Inner `index: 0` (`16989`): **Hop 1 (`BNB -> XPX`)** — `mosaicId = BNB`, `offer.type = 1` (`BUY_OFFER`, taker pays `244 + 65 + 31 + 39 + 45 = 424` atomic BNB = `0.000424 BNB` across 5 makers, receives `2,883,575,581` atomic XPX).
   - Inner `index: 1` (`16989`): **Hop 2 (`XPX -> USDT`)** — `mosaicId = USDT`, `offer.type = 0` (`SELL_OFFER`, taker pays `2,883,571,429` atomic XPX, receives `464,255` atomic USDT = `0.464255 USDT`).
   - Bridge XPX invariant: `hop1XpxReceived (2,883,575,581) >= hop2XpxSpent (2,883,571,429)` (surplus `4,152` atomic XPX dust).
   - Resulting `BNB/USDT` execution: `side = SELL`, `baseAmount = 0.000424 BNB`, `quoteAmount = 0.464255 USDT`, `price = 0.464255 / 0.000424 = 1,094.9410377 USDT/BNB` (Testnet 2 rate).

### 6.2 Deterministic 2-Hop Classification Rules (Preventing False Positives & Volume Double-Counting)
When an indexer encounters an embedded `16989` transaction (`meta.aggregateHash` is present):

1. **Always fetch or group the COMPLETE outer aggregate** (never group across a partial paginated page slice — see Section 7!).
   - Fetch `GET /transactions/confirmed/{aggregateHash}` (or process complete block ranges `fromHeight=H&toHeight=H` before classifying aggregates).
2. **Verify strict atomic 2-hop signature** across the outer aggregate's `transaction.transactions[]`:
   - Contains `16989` inner transactions signed by the **same** `signer` containing BOTH `USDT` and `BNB` quote mosaics.
   - All legs on the Hop-1 mosaic have `offer.type === 1` (`BUY_OFFER`, acquiring XPX) and precede (`index`) all legs on the Hop-2 mosaic having `offer.type === 0` (`SELL_OFFER`, spending XPX).
   - `sum(hop1.cost) >= sum(hop2.cost)` (XPX bridge invariant holds; any surplus covers optional `16724` UI fee transfer + sub-unit rounding dust).
   - Ignore any non-`16989` inner legs (such as `16724` UI router fee transfer, `16733` AddExchangeOffer, or `17245` RemoveExchangeOffer) when summing executed volumes.
3. **Anti-Double-Counting Volume Rule for CoinMarketCap:**
   - **Record ONE synthetic `BNB/USDT` trade** (`base = totalBnbAtomic`, `quote = totalUsdtAtomic`, `price = totalUsdt / totalBnb`, `side = BUY` if Hop 1 is USDT else `SELL`).
   - **Exclude those same embedded `16989` legs from `XPX/USDT` and `XPX/BNB` 24h reported volumes** so a single `$100` `BNB/USDT` swap is reported as **`$100`** total exchange volume (1x), **never** `$300` (3x across `XPX/USDT` + `XPX/BNB` + `BNB/USDT`).
   - *(Note on DEX UI comparison: The frozen DEX backend `dashboard/native_l1_exchange.js:2303-2372` lists raw L1 fills in each direct pair's recent-trades tab while also reconstructing `BNB/USDT` history for the 2-hop chart. The independent CoinMarketCap API MUST enforce strict 1x volume deduplication across all reported tickers.)*

### 6.3 Other Aggregate Patterns Seen On-Chain (NOT 2-Hop!)
Fixtures in `aggregates/` document all other legitimate exchange `AggregateComplete` patterns so the indexer handles them cleanly:
- **Atomic Replace (`[17245, 16733]`):** `aggregates/atomic_replace_remove_plus_add.json` — `0` trades (cancel + new resting offer).
- **Hybrid Sweep + Resting Remainder (`[16989, 16733]`):** `aggregates/hybrid_sweep_6makers_plus_resting_add.json` — Index **only** the `16989` legs as direct `XPX/USDT` trades; ignore the `16733` resting remainder.
- **Atomic Replace + Crossing Sweep + Resting Offer (`[17245, 16989, 16733]`):** `aggregates/atomic_replace_crossing_sweep_plus_add.json` — Index **only** the `16989` legs as direct `XPX/BNB` trades; ignore `17245` and `16733`.

---

## 7. REST Pagination & Embedded Metadata Gotchas

Verified from `two-hop/embedded_16989_heights_9730365_9730366.json` and `pagination/confirmed_16989_embedded_page1..2.json`:

1. **Standalone vs. Embedded `meta` Shape:**
   - **Standalone `16989`** has `meta.hash`, `meta.merkleComponentHash`, `meta.height`, `meta.index`, `meta.id` (NO `aggregateHash`).
   - **Embedded `16989`** (inside `16705`) has `meta.aggregateHash`, `meta.uniqueAggregateHash`, `meta.aggregateId`, `meta.height`, `meta.index` (inner index `0, 1, ...`), `meta.id` (**NO `meta.hash`!**).
   - Stable deterministic trade ID per fill leg:
     - Standalone: `${meta.hash}_${offerIdx}`
     - Embedded: `${meta.aggregateHash}_${meta.index}_${offerIdx}` (using `meta.index` prevents ID collisions when two inner `16989` txs share `meta.aggregateHash`!).
2. **Page-Boundary Split Hazard:**
   - When querying `/transactions/confirmed?type[]=16989&embedded=true&pageSize=N&pageNumber=P`, two inner `16989` transactions belonging to the same `meta.aggregateHash` can straddle Page `P` and Page `P+1`.
   - **Safe Indexer Rule:** Index forward by finalized height windows (`fromHeight=lastHeight+1&toHeight=finalizedTip&order=asc`, iterating all `totalPages` for that window before committing), **and/or** resolve every unique `meta.aggregateHash` via `GET /transactions/confirmed/{aggregateHash}` before classifying 2-hop vs. direct trades.
3. **Finality Buffer:**
   - Only advance the irreversible indexer cursor up to `verifiedTipHeight - CONFIRMATION_DEPTH` (Mainnet `CONFIRMATION_DEPTH = 2`, matching `dashboard/testnet2_config.js:49`, or higher per CMC API finality policy).
4. **Always Bound Queries with `fromHeight` & Note Minimum `pageSize=10` Clamp:**
   - Unbounded `/transactions/confirmed?type[]=16989&embedded=true` scans can time out on busy Mainnet nodes (`dashboard/native_l1_exchange.js:2385-2412`). Always pass explicit `fromHeight` (and `toHeight` when backfilling).
   - Sirius Catapult REST silently clamps `pageSize < 10` up to `10` (`10..100` supported). Always read `pagination.pageSize`, `pagination.totalPages`, and `pagination.totalEntries` from the server response rather than assuming the requested `pageSize`.
   - Complete multi-page single-block capture verified in `pagination/block_9718271_embedded_multipage_page1..4.json` (`33` entries across `4` pages at `pageSize=10`).

5. **On-Chain Asset Metadata & Network Config Endpoints:**
   - `GET /mosaic/{mosaicIdHex}` returns `mosaic.properties[]` where `id: 0` = flags (`3` = supplyMutable + transferable), `id: 1` = divisibility (`[6, 0]` = 6 decimals), `id: 2` = duration (`[0, 0]` = permanent/non-expiring). Verified read-only captures for all 3 Testnet 2 mosaics and all 3 live Mainnet mosaics (`XPX`, `wUSDT`, `wBNB`) are included in `testnet2-fixtures/metadata/`.
   - `GET /config/{height}` (`metadata/testnet2_config_at_height_9730365.json`) returns the active chain configuration at that height (`blockGenerationTargetTime = 15s`, `maxRollbackBlocks = 360`, `maxOfferDuration = 57600`).

---

## 8. Order Book & Synthetic `BNB/USDT` Depth Construction

- **Direct pairs (`XPX/USDT`, `XPX/BNB`):**
  - Fetch `GET /exchange/sell/{quoteMosaicId}` (Bids on `XPX/Quote`) and `GET /exchange/buy/{quoteMosaicId}` (Asks on `XPX/Quote`), plus current `height` from `/chain/height`.
  - Filter out expired offers (`u64(deadline) <= currentHeight`) and zero-remaining offers (`u64(amount) <= 0n`).
  - Remaining XPX depth per offer:
    - Bid (`SELL_OFFER`, `type=0`): `ceil(initialCost * amount / initialAmount)`
    - Ask (`BUY_OFFER`, `type=1`): `min(floor(initialCost * amount / initialAmount), residualCost)`
  - Price in Quote per 1 XPX: `(Number(initialAmount) / 1e6) / (Number(initialCost) / 1e6)`
  - Sort Bids descending by price; sort Asks ascending by price.
  - **Source reference:** `dashboard/native_l1_exchange.js:272-377`.
- **Synthetic `BNB/USDT` Order Book (optional if CMC exposes `BNB/USDT` orderbook):**
  - Derived by walking `XPX/USDT` and `XPX/BNB` books in XPX-matched slices:
    - Synthetic Asks (`BUY BNB` with `USDT`): cross `xpx_usdt.asks` × `xpx_bnb.bids` at `price = usdtPerXpx / bnbPerXpx`.
    - Synthetic Bids (`SELL BNB` for `USDT`): cross `xpx_bnb.asks` × `xpx_usdt.bids` at `price = usdtPerXpx / bnbPerXpx`.
  - **Source reference:** `dashboard/native_l1_exchange.js:785-866`.

---

## 9. Frozen DEX Source-Code Line Reference (`igorgoc/sirius-clob-backend` @ `rc-16.7`)

Commit: `ed7102402174a46883578aae990122a117d0ab0a` (Tag: `rc-16.7`)

| Topic | File & Line Range |
|---|---|
| Exchange offer types & tx type constants (`16733`, `16989`, `17245`, `16705`) | `dashboard/native_l1_exchange.js:25-36` |
| Pair configs & Nemesis epoch (`1459468800 * 1000`) | `dashboard/native_l1_exchange.js:75-115` |
| `u64DtoToBigInt` / `u64DtoToHex` (`[low, high]` little-endian decoding) | `dashboard/native_l1_exchange.js:128-142` |
| Exact Catapult C++ `computeSellOfferCost` (`ceil`) & `computeBuyOfferCost` (`floor`) | `dashboard/native_l1_exchange.js:161-177` |
| Resting offer normalization (`normalizeRawL1Offer`) & depth ladder aggregation | `dashboard/native_l1_exchange.js:272-377` |
| Synthetic 2-hop `BNB/USDT` depth builder (`buildSynthetic2HopDepth`) | `dashboard/native_l1_exchange.js:785-866` |
| Atomic 2-hop `BNB/USDT` router & XPX bridge invariant (`compute2HopSweepPlan`) | `dashboard/native_l1_exchange.js:876-1230` |
| Confirmed 2-hop trade reconstruction (`getL1RecentTrades` 2-hop branch) | `dashboard/native_l1_exchange.js:2303-2372` |
| Bounded verified confirmed `16989` trade parser (`getL1RecentTrades` direct branch) | `dashboard/native_l1_exchange.js:2385-2472` |
| Verified Sirius node freshness (`selectBestSiriusNode` — `/block/1` + `/block/{h}` + `/node/info`) | `dashboard/testnet2_client.js` |
