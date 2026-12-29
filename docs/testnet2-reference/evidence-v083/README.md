# Authentic Sirius Testnet 2 Evidence Pack (`evidence-v083/`)

> **Scope:** Additive, read-only public Sirius Testnet 2 captures answering the remaining authentic evidence requests from `v0.8.1`–`v0.8.3`. The original 58-file `../testnet2-fixtures/MANIFEST.json` is left **100% untouched**. Zero private keys, credentials, access tokens, or Mainnet transactions are included.

## Contents

1. **`block-9718271-full-aggregates/`**
   - All **9 missing full outer `AggregateComplete` (`16705`)** transactions referenced by the existing 4-page block `9718271` capture (`174AED5D...` through `E88B91DA...`), raw byte-for-byte with SHA-256 checksums (`capture-index.json`).
   - *Honest provenance note:* Single-source (`https://api-2.testnet2.xpxsirius.io`) because `https://api-1.testnet2.xpxsirius.io` was halted at height `9,609,284` at capture time (`2026-12-29T16:58Z`).

2. **`empty-search-block-9730367/`**
   - Authentic empty confirmed-transaction search page (`GET /transactions/confirmed?height=9730367&embedded=true&pageSize=100&pageNumber=1&order=asc`) matching existing empty block header `9730367`.
   - Raw server payload: `{"data":[],"pagination":{"totalEntries":0,"pageNumber":1,"pageSize":100,"totalPages":0}}` (note `totalPages: 0`).

3. **`two-node-chunk-9601526-9601528/`** & **`two-node-chunk-9609160-9609168/`**
   - **100% authentic, zero-simulation TWO-NODE captures** (`api-1.testnet2.xpxsirius.io` `F06923CC...` + `api-2.testnet2.xpxsirius.io` `68135725...`) in `OFFLINE_CAPTURE_CHUNK` v1 format (`manifest.json` + exact SHA-256 checksums).
   - Both chunks lie below `api-1`'s height (`9,609,284`), so both distinct Testnet 2 nodes independently serve byte-for-byte matching blocks, real `16989` trades (both standalone and embedded inside full `16705` aggregates), and authentic empty blocks with real empty confirmed-search pages.
   - Independently verified via `node collector-ops/check-captures.mjs --chunk ...` -> **`OFFLINE_CHUNK_RECONCILED`**, `unusedEntries: [0, 0]`.

4. **`live-book-bracket-snapshot/`**
   - **100% authentic live overlapping before/after order book bracket** (`OFFLINE_BOOK_BRACKET` v1, `book-manifest.json`) captured simultaneously from both `api-1.testnet2.xpxsirius.io` and `api-2.testnet2.xpxsirius.io` with real wall-clock timestamps on every read.
   - *Honest real-world discrepancy preserved:* `api-2` was live at tip (`~9,745,960`) with an unchanged tight before/after bracket, while `api-1` was genuinely halted at `9,609,284` (`136,670+` blocks behind). Per `CAPTURE_FORMAT.txt`, this discrepancy is preserved untouched rather than simulated, so `node collector-ops/check-captures.mjs --book` **correctly fails closed** (`OFFLINE_BOOK_UNAVAILABLE`) until ProximaX brings `api-1` back to tip (or a second synced Testnet 2 node is available).

## Remaining Item (Chronological 24-Hour Sequence)
- A full chronological 24-hour Testnet 2 sequence spans ~`5,760` blocks (~`23,000+` requests across two nodes and tens of MBs of JSON). To avoid stressing ProximaX's public Testnet 2 nodes or bloating Git history unnecessarily, we kept this Git commit lightweight (`< 500 KB`) and can capture a rate-paced off-Git / release-attached 24h archive from historical heights `<= 9,609,284` (where both `api-1` and `api-2` agree!) if Astra confirms they want it.
