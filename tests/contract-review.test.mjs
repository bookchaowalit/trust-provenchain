// Gate for docs/CONTRACT-REVIEW.md: the compiled NotaryRegistry must still be the code a
// person reviewed. The ABI, the compiler and the runtime code (CBOR metadata stripped, so
// comments do not count) are compared with the review record; any change fails here until
// the contract is reviewed again and the record updated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js';
import { compileContract } from '../scripts/compile-contract.mjs';

const REVIEWED_ABI = [
  { type: 'error', name: 'AlreadyNotarized', inputs: ['bytes32 documentHash'] },
  { type: 'error', name: 'EmptyDocumentHash', inputs: [] },
  { type: 'event', name: 'DocumentNotarized', inputs: ['bytes32 indexed documentHash', 'address indexed submitter', 'uint64 timestamp'] },
  { type: 'function', name: 'getRecord', stateMutability: 'view', inputs: ['bytes32 documentHash'], outputs: ['address submitter', 'uint64 timestamp', 'bool notarized'] },
  { type: 'function', name: 'notarize', stateMutability: 'nonpayable', inputs: ['bytes32 documentHash'], outputs: [] },
];

/** Opcodes the reviewed code must never contain: external calls, contract creation, self-destruct, tx.origin. */
const FORBIDDEN = new Map([
  [0x32, 'ORIGIN'], [0xf0, 'CREATE'], [0xf1, 'CALL'], [0xf2, 'CALLCODE'],
  [0xf4, 'DELEGATECALL'], [0xf5, 'CREATE2'], [0xfa, 'STATICCALL'], [0xff, 'SELFDESTRUCT'],
]);

/** @param {{ indexed?: boolean, type?: string, name?: string }} param */
function describeParam(param) {
  return [param.type, param.indexed ? 'indexed' : '', param.name].filter(Boolean).join(' ');
}

/** @param {import('../scripts/compile-contract.mjs').ContractArtifact['abi']} abi */
function normalise(abi) {
  return abi
    .map((item) => {
      const entry = /** @type {Record<string, unknown>} */ ({ type: item.type, name: item.name });
      if (item.stateMutability) entry.stateMutability = item.stateMutability;
      entry.inputs = (item.inputs ?? []).map((p) => describeParam(/** @type {any} */ (p)));
      if (item.type === 'function') entry.outputs = (item.outputs ?? []).map((p) => describeParam(/** @type {any} */ (p)));
      return entry;
    })
    .sort((a, b) => `${a.type}:${a.name}`.localeCompare(`${b.type}:${b.name}`));
}

/** Runtime code without the trailing CBOR metadata (its length is in the last two bytes). @param {string} hex */
function executableCode(hex) {
  const code = Buffer.from(hex.slice(2), 'hex');
  const metadataLength = code.readUInt16BE(code.length - 2);
  return code.subarray(0, code.length - metadataLength - 2);
}

/** Opcode counts, skipping PUSH1..PUSH32 immediates. @param {Uint8Array} code */
function opcodes(code) {
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (let i = 0; i < code.length; i += 1) {
    const op = code[i];
    counts.set(op, (counts.get(op) ?? 0) + 1);
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f;
  }
  return counts;
}

/** @param {string} label */
async function reviewed(label) {
  const record = await readFile(new URL('../docs/CONTRACT-REVIEW.md', import.meta.url), 'utf8');
  const match = record.match(new RegExp(`^- ${label}: \`([^\`]+)\``, 'm'));
  assert.ok(match, `docs/CONTRACT-REVIEW.md has no "${label}" line`);
  return match[1];
}

const artifact = await compileContract({ writeArtifact: false });

test('the compiler reports no warnings', () => {
  assert.deepEqual(artifact.warnings, []);
});

test('the ABI is exactly the reviewed surface (no constructor, fallback, receive or payable function)', () => {
  assert.deepEqual(normalise(artifact.abi), REVIEWED_ABI);
});

test('the runtime code makes no external call, creates nothing, cannot self-destruct and writes one storage slot', () => {
  const counts = opcodes(executableCode(artifact.deployedBytecode));
  const found = [...FORBIDDEN].filter(([op]) => counts.has(op)).map(([, name]) => name);
  assert.deepEqual(found, []);
  assert.equal(counts.get(0x55), 1, 'one SSTORE: submitter and timestamp share a slot');
  assert.equal(counts.get(0xa3), 1, 'one LOG3: DocumentNotarized');
  assert.equal([0xa0, 0xa1, 0xa2, 0xa4].filter((op) => counts.has(op)).length, 0, 'no other LOG opcode');
});

test('compiler and runtime code match docs/CONTRACT-REVIEW.md', async () => {
  assert.equal(artifact.compiler, await reviewed('Compiler'));
  const hash = `0x${Buffer.from(keccak256(executableCode(artifact.deployedBytecode))).toString('hex')}`;
  assert.equal(hash, await reviewed('Runtime code keccak256'),
    'the contract changed since its review: review it again and update docs/CONTRACT-REVIEW.md');
});
