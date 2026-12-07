// Behaviour tests for NotaryRegistry.sol: the compiled bytecode is deployed into an
// in-process EVM (@ethereumjs/evm, no network, no RPC, no private key) and called the
// way a wallet would. Covers the "Required before testnet" Solidity cases in
// docs/TEST-STRATEGY.md: zero hash, first registration, duplicate registration,
// event fields and read-back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Account, bytesToHex, hexToBytes } from '@ethereumjs/util';
import { hashDocument } from '../src/document-hash.mjs';
import {
  ALICE,
  BLOCK_TIME,
  BOB,
  GAS_LIMIT,
  blockAt,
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

const DOCUMENT_HASH = /** @type {Hex} */ (hashDocument(Buffer.from('invoice-example-v1', 'utf8')));

test('an unknown hash reads back as not notarized', async () => {
  const { evm, address } = await deployRegistry();
  assert.deepEqual(await getRecord(evm, address, DOCUMENT_HASH), {
    submitter: `0x${'00'.repeat(20)}`,
    timestamp: 0n,
    notarized: false,
  });
});

test('first registration stores submitter and block timestamp and emits DocumentNotarized', async () => {
  const { evm, address } = await deployRegistry();
  const result = await notarize(evm, address, ALICE, DOCUMENT_HASH);
  assert.equal(result.execResult.exceptionError, undefined);

  assert.deepEqual(await getRecord(evm, address, DOCUMENT_HASH), {
    submitter: ALICE.toString(),
    timestamp: BLOCK_TIME,
    notarized: true,
  });

  const logs = result.execResult.logs ?? [];
  assert.equal(logs.length, 1);
  const [emitter, topics, data] = logs[0];
  assert.equal(bytesToHex(emitter), address.toString());
  assert.deepEqual(topics.map((t) => bytesToHex(t)), [
    topic('DocumentNotarized(bytes32,address,uint64)'),
    DOCUMENT_HASH,
    `0x${'00'.repeat(12)}${ALICE.toString().slice(2)}`,
  ]);
  assert.equal(toBigInt(data), BLOCK_TIME);
});

test('a duplicate registration reverts with AlreadyNotarized and keeps the first record', async () => {
  const { evm, address } = await deployRegistry();
  await notarize(evm, address, ALICE, DOCUMENT_HASH);

  const duplicate = await notarize(evm, address, BOB, DOCUMENT_HASH, BLOCK_TIME + 60n);
  assert.deepEqual(
    bytesToHex(revertData(duplicate)),
    bytesToHex(concat(selector('AlreadyNotarized(bytes32)'), hexToBytes(DOCUMENT_HASH))),
  );
  assert.equal((duplicate.execResult.logs ?? []).length, 0);

  const record = await getRecord(evm, address, DOCUMENT_HASH);
  assert.equal(record.submitter, ALICE.toString());
  assert.equal(record.timestamp, BLOCK_TIME);
});

test('the zero hash is rejected with EmptyDocumentHash', async () => {
  const { evm, address } = await deployRegistry();
  const zero = /** @type {Hex} */ (`0x${'00'.repeat(32)}`);
  const result = await notarize(evm, address, ALICE, zero);
  assert.equal(bytesToHex(revertData(result)), bytesToHex(selector('EmptyDocumentHash()')));
  assert.equal((await getRecord(evm, address, zero)).notarized, false);
});

test('different hashes are recorded independently', async () => {
  const { evm, address } = await deployRegistry();
  const other = /** @type {Hex} */ (hashDocument(Buffer.from('invoice-example-v2', 'utf8')));
  await notarize(evm, address, ALICE, DOCUMENT_HASH);
  const second = await notarize(evm, address, BOB, other, BLOCK_TIME + 1n);
  assert.equal(second.execResult.exceptionError, undefined);

  assert.equal((await getRecord(evm, address, DOCUMENT_HASH)).submitter, ALICE.toString());
  const otherRecord = await getRecord(evm, address, other);
  assert.equal(otherRecord.submitter, BOB.toString());
  assert.equal(otherRecord.timestamp, BLOCK_TIME + 1n);
});

test('the registry rejects ether sent with a call (no payable surface)', async () => {
  const { evm, address } = await deployRegistry();
  await evm.stateManager.putAccount(ALICE, new Account(0n, 10n ** 18n));
  const result = await evm.runCall({
    to: address,
    caller: ALICE,
    value: 1n,
    data: concat(selector('notarize(bytes32)'), hexToBytes(DOCUMENT_HASH)),
    gasLimit: GAS_LIMIT,
    block: blockAt(BLOCK_TIME),
  });
  assert.ok(result.execResult.exceptionError, 'a payable call must revert');
  assert.equal((await getRecord(evm, address, DOCUMENT_HASH)).notarized, false);
});
