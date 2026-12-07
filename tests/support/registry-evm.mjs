// Shared in-process EVM helpers for the NotaryRegistry tests: the compiled bytecode is
// deployed into @ethereumjs/evm (no network, no RPC, no private key) and called the way a
// wallet would. Not a test file itself (node --test only runs *.test.mjs here).
import assert from 'node:assert/strict';
import { createEVM } from '@ethereumjs/evm';
import { Account, bytesToHex, createAddressFromString, hexToBytes } from '@ethereumjs/util';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js';
import { compileContract } from '../../scripts/compile-contract.mjs';

/** @typedef {import('@ethereumjs/util').Address} Address */
/** @typedef {import('@ethereumjs/evm').EVM} EVM */
/** @typedef {import('@ethereumjs/evm').EVMResult} EVMResult */
/** @typedef {`0x${string}`} Hex */

export const DEPLOYER = createAddressFromString('0x1000000000000000000000000000000000000001');
export const ALICE = createAddressFromString('0x2000000000000000000000000000000000000002');
export const BOB = createAddressFromString('0x3000000000000000000000000000000000000003');
export const BLOCK_TIME = 1_767_225_600n; // 2026-01-01T00:00:00Z
export const GAS_LIMIT = 5_000_000n;

/** @param {string} signature */
export function selector(signature) {
  return keccak256(new TextEncoder().encode(signature)).slice(0, 4);
}

/** @param {string} signature */
export function topic(signature) {
  return bytesToHex(keccak256(new TextEncoder().encode(signature)));
}

/** @param {...Uint8Array} parts */
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** @param {Uint8Array} bytes @param {number} index */
export function word(bytes, index) {
  return bytes.slice(index * 32, (index + 1) * 32);
}

/** @param {Uint8Array} bytes */
export function toBigInt(bytes) {
  return BigInt(bytesToHex(bytes));
}

/** @param {bigint} timestamp */
export function blockAt(timestamp) {
  return {
    header: {
      number: 1n,
      coinbase: createAddressFromString(`0x${'00'.repeat(20)}`),
      timestamp,
      difficulty: 0n,
      prevRandao: new Uint8Array(32),
      gasLimit: 30_000_000n,
      baseFeePerGas: 0n,
      getBlobGasPrice: () => undefined,
    },
  };
}

export async function deployRegistry() {
  const { bytecode } = await compileContract({ writeArtifact: false });
  const evm = await createEVM();
  for (const address of [DEPLOYER, ALICE, BOB]) {
    await evm.stateManager.putAccount(address, new Account());
  }
  const result = await evm.runCall({
    caller: DEPLOYER,
    data: hexToBytes(/** @type {Hex} */ (bytecode)),
    gasLimit: GAS_LIMIT,
    block: blockAt(BLOCK_TIME),
  });
  assert.equal(result.execResult.exceptionError, undefined, 'deployment must not revert');
  const address = result.createdAddress;
  assert.ok(address, 'deployment must return a contract address');
  return { evm, address };
}

/**
 * @param {EVM} evm @param {Address} to @param {Address} caller
 * @param {Uint8Array} data @param {bigint} [timestamp]
 */
export function call(evm, to, caller, data, timestamp = BLOCK_TIME) {
  return evm.runCall({ to, caller, data, gasLimit: GAS_LIMIT, block: blockAt(timestamp) });
}

/** @param {EVM} evm @param {Address} to @param {Address} caller @param {Hex} documentHash @param {bigint} [timestamp] */
export function notarize(evm, to, caller, documentHash, timestamp) {
  return call(evm, to, caller, concat(selector('notarize(bytes32)'), hexToBytes(documentHash)), timestamp);
}

/** @param {EVM} evm @param {Address} to @param {Hex} documentHash */
export async function getRecord(evm, to, documentHash) {
  const result = await call(evm, to, BOB, concat(selector('getRecord(bytes32)'), hexToBytes(documentHash)));
  assert.equal(result.execResult.exceptionError, undefined, 'getRecord must not revert');
  const out = result.execResult.returnValue;
  return {
    submitter: bytesToHex(word(out, 0).slice(12)),
    timestamp: toBigInt(word(out, 1)),
    notarized: toBigInt(word(out, 2)) === 1n,
  };
}

/** @param {EVMResult} result */
export function revertData(result) {
  assert.ok(result.execResult.exceptionError, 'call was expected to revert');
  return result.execResult.returnValue;
}
