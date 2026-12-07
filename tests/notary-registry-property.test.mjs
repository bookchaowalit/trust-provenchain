// Property tests for NotaryRegistry.sol (docs/TEST-STRATEGY.md "Required before testnet":
// arbitrary non-zero bytes32). Inputs come from a seeded SHA-256 stream, so every run checks
// the same cases and a failure names the seed and index that reproduce it. Change
// FUZZ_SEED or raise FUZZ_RUNS (default 200) to explore further.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256 } from '@noble/hashes/sha2.js';
import { Account, bytesToHex, createAddressFromString, hexToBytes } from '@ethereumjs/util';
import {
  ALICE,
  BLOCK_TIME,
  call,
  concat,
  deployRegistry,
  getRecord,
  notarize,
  revertData,
  selector,
  toBigInt,
  topic,
} from './support/registry-evm.mjs';

/** @typedef {`0x${string}`} Hex */

const SEED = process.env.FUZZ_SEED ?? 'provenchain-g8';
const RUNS = Number(process.env.FUZZ_RUNS ?? 200);
const UINT64_MAX = 2n ** 64n - 1n;
const ZERO = /** @type {Hex} */ (`0x${'00'.repeat(32)}`);

/** Deterministic 32 bytes for (label, index). @param {string} label @param {number} index */
function stream(label, index) {
  return sha256(new TextEncoder().encode(`${SEED}:${label}:${index}`));
}

/** @param {string} label @param {number} index */
function where(label, index) {
  return `seed=${SEED} ${label}#${index}`;
}

/** Edge values: lowest, highest, top bit only, and a single 0x01 byte in each position. */
function edgeHashes() {
  /** @type {Hex[]} */
  const hashes = [/** @type {Hex} */ (`0x${'ff'.repeat(32)}`), /** @type {Hex} */ (`0x80${'00'.repeat(31)}`)];
  for (let position = 0; position < 32; position += 1) {
    const bytes = new Uint8Array(32);
    bytes[position] = 1;
    hashes.push(/** @type {Hex} */ (bytesToHex(bytes)));
  }
  return hashes;
}

/** Non-zero hashes: the edge values, then RUNS values from the stream. */
function sampleHashes() {
  const hashes = edgeHashes();
  for (let index = 0; index < RUNS; index += 1) {
    const hash = /** @type {Hex} */ (bytesToHex(stream('hash', index)));
    if (hash !== ZERO) hashes.push(hash);
  }
  return hashes;
}

/** A block timestamp in [1, 2^64 - 1]. @param {number} index */
function timestampFor(index) {
  const value = toBigInt(stream('time', index).slice(0, 8));
  return value === 0n ? 1n : value;
}

test('every non-zero bytes32 is recorded once with its submitter and timestamp', async () => {
  const { evm, address } = await deployRegistry();
  const hashes = sampleHashes();
  /** @type {{ hash: Hex, submitter: string, timestamp: bigint }[]} */
  const recorded = [];

  for (const [index, hash] of hashes.entries()) {
    const at = where('hash', index);
    const caller = createAddressFromString(bytesToHex(stream('caller', index).slice(12)));
    await evm.stateManager.putAccount(caller, new Account());
    const timestamp = timestampFor(index);

    assert.equal((await getRecord(evm, address, hash)).notarized, false, `${at}: unknown before notarize`);

    const first = await notarize(evm, address, caller, hash, timestamp);
    assert.equal(first.execResult.exceptionError, undefined, `${at}: first notarize must succeed`);
    const logs = first.execResult.logs ?? [];
    assert.equal(logs.length, 1, `${at}: one event`);
    const [, topics, data] = logs[0];
    assert.deepEqual(topics.map((t) => bytesToHex(t)), [
      topic('DocumentNotarized(bytes32,address,uint64)'),
      hash,
      `0x${'00'.repeat(12)}${caller.toString().slice(2)}`,
    ], `${at}: event topics`);
    assert.equal(toBigInt(data), timestamp, `${at}: event timestamp`);
    assert.deepEqual(await getRecord(evm, address, hash),
      { submitter: caller.toString(), timestamp, notarized: true }, `${at}: read-back`);

    const later = timestamp === UINT64_MAX ? timestamp : timestamp + 1n;
    const duplicate = await notarize(evm, address, ALICE, hash, later);
    assert.equal(
      bytesToHex(revertData(duplicate)),
      bytesToHex(concat(selector('AlreadyNotarized(bytes32)'), hexToBytes(hash))),
      `${at}: duplicate reverts with AlreadyNotarized(hash)`,
    );
    assert.equal((duplicate.execResult.logs ?? []).length, 0, `${at}: no event on duplicate`);
    recorded.push({ hash, submitter: caller.toString(), timestamp });
  }

  for (const { hash, submitter, timestamp } of recorded) {
    assert.deepEqual(await getRecord(evm, address, hash), { submitter, timestamp, notarized: true },
      `seed=${SEED} ${hash}: later writes left this record unchanged`);
  }
});

test('a hash one bit away from a notarized hash is not notarized', async () => {
  const { evm, address } = await deployRegistry();
  const bases = sampleHashes().slice(0, 64);
  for (const hash of bases) {
    const result = await notarize(evm, address, ALICE, hash);
    assert.equal(result.execResult.exceptionError, undefined);
  }
  const notarized = new Set(bases);
  for (const [index, hash] of bases.entries()) {
    const bit = stream('bit', index)[0];
    const flipped = hexToBytes(hash);
    flipped[bit >> 3] ^= 0x80 >> (bit & 7);
    const neighbour = /** @type {Hex} */ (bytesToHex(flipped));
    if (neighbour === ZERO || notarized.has(neighbour)) continue;
    assert.equal((await getRecord(evm, address, neighbour)).notarized, false,
      `${where('bit', index)}: bit ${bit} of ${hash}`);
  }
});

test('calls outside the ABI revert and change nothing', async () => {
  const { evm, address } = await deployRegistry();
  const known = new Set([selector('notarize(bytes32)'), selector('getRecord(bytes32)')].map((s) => bytesToHex(s)));
  const probe = /** @type {Hex} */ (bytesToHex(stream('probe', 0)));

  const empty = await call(evm, address, ALICE, new Uint8Array(0));
  assert.ok(empty.execResult.exceptionError, 'empty calldata reverts (no receive / fallback)');

  for (let index = 0; index < RUNS; index += 1) {
    const unknown = stream('selector', index).slice(0, 4);
    if (known.has(bytesToHex(unknown))) continue;
    const result = await call(evm, address, ALICE, concat(unknown, stream('args', index)));
    assert.ok(result.execResult.exceptionError, `${where('selector', index)}: unknown selector reverts`);
    assert.equal((result.execResult.logs ?? []).length, 0);
  }

  for (let length = 0; length < 32; length += 1) {
    const short = concat(selector('notarize(bytes32)'), hexToBytes(probe).slice(0, length));
    const result = await call(evm, address, ALICE, short);
    assert.ok(result.execResult.exceptionError, `notarize with ${length} argument bytes reverts`);
  }

  assert.equal((await getRecord(evm, address, probe)).notarized, false, 'no stray record was written');
  const ok = await notarize(evm, address, ALICE, probe, BLOCK_TIME);
  assert.equal(ok.execResult.exceptionError, undefined, 'the registry still accepts a normal call');
});
