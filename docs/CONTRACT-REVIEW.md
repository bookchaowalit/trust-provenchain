# NotaryRegistry review record

Pre-testnet review of `contracts/NotaryRegistry.sol` (G8 in
`docs/diagrams/01-business-process.md`, "Required before testnet" in
`docs/TEST-STRATEGY.md`). `tests/contract-review.test.mjs` compiles the contract
and fails if the compiler or the executable runtime code differs from the lines
below, so a changed contract cannot reach testnet without a new review.

## Reviewed build

- Compiler: `0.8.30+commit.73712a01.Emscripten.clang`
- Settings: `optimizer enabled, runs 200` (`scripts/compile-contract.mjs`)
- Runtime code keccak256: `0x5c4cb659a05e67c8672ac734d96ec2ef61045e6385f786a3345559e9b2d41bc5`
- Runtime size: 536 bytes, of which 53 are CBOR metadata (excluded from the hash, so
  comments and file paths do not change it)
- Reviewed: 2026-12-07 by claude; owner sign-off is part of the testnet gate (G3)

## What was checked

| Check | Result | How |
|---|---|---|
| ABI against source | Matches: `notarize(bytes32)` nonpayable, `getRecord(bytes32)` view, errors `EmptyDocumentHash()` and `AlreadyNotarized(bytes32)`, event `DocumentNotarized(bytes32 indexed, address indexed, uint64)`; no constructor, fallback, receive or payable function | `tests/contract-review.test.mjs` (exact ABI) |
| Opcodes against source | No `CALL`, `STATICCALL`, `DELEGATECALL`, `CALLCODE`, `CREATE`, `CREATE2`, `SELFDESTRUCT` or `ORIGIN`; exactly one `SSTORE` (submitter and timestamp packed in one slot) and one `LOG3` (the event) | `tests/contract-review.test.mjs` (opcode scan of the runtime code) |
| Compiler warnings | None | `tests/contract-review.test.mjs` |
| Static analysis | Slither 0.11.6, 102 detectors: no open finding (triage below) | CI job `slither`, `slither.config.json` |
| Behaviour on arbitrary input | Every non-zero `bytes32` in the sample (34 edge values + 200 seeded values) is stored once with its submitter and timestamp; duplicates revert with `AlreadyNotarized(hash)`; one-bit neighbours stay unrecorded; unknown selectors, empty calldata and short `notarize` arguments revert | `tests/notary-registry-property.test.mjs` |

## Slither triage

| Detector | Finding | Decision |
|---|---|---|
| `solc-version` | `pragma ^0.8.20` allowed compilers with known bugs | Fixed: `pragma solidity 0.8.30;`, the compiler the build pins. A solc bump now fails the compile until the pragma, this record and the review are updated |
| `timestamp` (2) | `records[h].timestamp != 0` in `notarize` and `getRecord` | Accepted, suppressed inline with `slither-disable-next-line timestamp`: the stored timestamp is an existence flag, never compared with the clock, so validator timestamp drift cannot change the outcome |

## Known limits (accepted)

- A record is "notarized" when its stored timestamp is non-zero. A block with
  timestamp 0, or one past 2^64 - 1 seconds that truncates to 0, would store a
  record that reads as not notarized and could be written again. No public EVM
  chain produces such a block; the property tests cover timestamps 1 to 2^64 - 1.
- The first submitter wins for ever: anyone who sees a hash can notarize it first
  (front-running). The record proves the hash existed at that block, not who
  authored the document. Pilot material must say so before testnet users (G6).

## Not covered here

The testnet deployment itself, explorer source verification and publication of
artifacts are G3 / G9 and stay behind the owner's network, wallet, RPC and gas
approval (G2).
