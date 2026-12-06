// Tests for the opt-in `verify --onchain` path (Gap G4). The RPC endpoint is a local
// HTTP server that answers eth_call from the in-process EVM, so nothing leaves the
// machine. The default verify path must not contact any RPC endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createEVM } from '@ethereumjs/evm';
import { Account, bytesToHex, createAddressFromString, hexToBytes } from '@ethereumjs/util';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js';
import { compileContract } from '../scripts/compile-contract.mjs';
import { hashDocument } from '../src/document-hash.mjs';
import {
  GET_RECORD_SELECTOR,
  decodeGetRecordResult,
  encodeGetRecordCall,
  fetchOnchainRecord,
} from '../src/onchain-record.mjs';

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../scripts/verify-document.mjs', import.meta.url));
const DEPLOYER = createAddressFromString('0x1000000000000000000000000000000000000001');
const ALICE = createAddressFromString('0x2000000000000000000000000000000000000002');
const GAS_LIMIT = 5_000_000n;
const BLOCK = {
  header: {
    number: 1n,
    coinbase: createAddressFromString(`0x${'00'.repeat(20)}`),
    timestamp: 1_767_225_600n,
    difficulty: 0n,
    prevRandao: new Uint8Array(32),
    gasLimit: 30_000_000n,
    baseFeePerGas: 0n,
    getBlobGasPrice: () => undefined,
  },
};

async function startChain() {
  const { bytecode } = await compileContract({ writeArtifact: false });
  const evm = await createEVM();
  for (const address of [DEPLOYER, ALICE]) await evm.stateManager.putAccount(address, new Account());
  const deployed = await evm.runCall({ caller: DEPLOYER, data: hexToBytes(/** @type {`0x${string}`} */ (bytecode)), gasLimit: GAS_LIMIT, block: BLOCK });
  const contract = deployed.createdAddress;
  assert.ok(contract);
  /** @type {Array<{ method: string }>} */
  const requests = [];
  const server = createServer(async (req, res) => {
    /** @type {string} */
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    requests.push(message);
    let reply;
    if (message.method === 'eth_call' && message.params[0].to.toLowerCase() === contract.toString()) {
      const result = await evm.runCall({
        to: contract, caller: ALICE, data: hexToBytes(/** @type {`0x${string}`} */ (message.params[0].data)), gasLimit: GAS_LIMIT, block: BLOCK,
      });
      reply = { jsonrpc: '2.0', id: message.id, result: bytesToHex(result.execResult.returnValue) };
    } else {
      reply = { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'unsupported in test' } };
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(reply));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    evm, contract: contract.toString(), requests, rpcUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done(undefined))),
  };
}

/** @param {string} hash */
function notarizeData(hash) {
  const sel = bytesToHex(keccak256(new TextEncoder().encode('notarize(bytes32)')).slice(0, 4));
  return hexToBytes(/** @type {`0x${string}`} */ (`${sel}${hash.slice(2)}`));
}

/** @param {string} text */
async function tempDocument(text) {
  const dir = await mkdtemp(join(tmpdir(), 'provenchain-onchain-'));
  const path = join(dir, 'sample.txt');
  await writeFile(path, text);
  return { path, hash: hashDocument(Buffer.from(text)) };
}

/** @param {string[]} args @param {Record<string, string>} [env] */
async function verify(args, env = {}) {
  try {
    const { stdout, stderr } = await run(process.execPath, [SCRIPT, ...args], { env: { ...process.env, ...env } });
    return { code: 0, stdout, stderr };
  } catch (caught) {
    const error = /** @type {{ code: number, stdout: string, stderr: string }} */ (caught);
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test('the getRecord selector matches the contract ABI', () => {
  const expected = bytesToHex(keccak256(new TextEncoder().encode('getRecord(bytes32)')).slice(0, 4));
  assert.equal(GET_RECORD_SELECTOR, expected);
  assert.equal(encodeGetRecordCall(`0x${'ab'.repeat(32)}`), `${expected}${'ab'.repeat(32)}`);
});

test('decodes a getRecord return value and rejects a short one', () => {
  const submitter = `${'00'.repeat(12)}${'20'.repeat(1)}${'00'.repeat(18)}02`;
  const raw = `0x${submitter}${(1767225600).toString(16).padStart(64, '0')}${'0'.repeat(63)}1`;
  assert.deepEqual(decodeGetRecordResult(raw), {
    notarized: true, submitter: `0x20${'00'.repeat(18)}02`, timestamp: 1767225600,
  });
  assert.throws(() => decodeGetRecordResult('0x'), /getRecord/);
  const notarizedWithoutTime = `0x${submitter}${'0'.repeat(64)}${'0'.repeat(63)}1`;
  assert.throws(() => decodeGetRecordResult(notarizedWithoutTime), /inconsistent/);
});

test('verify --onchain reports a notarized digest', async () => {
  const chain = await startChain();
  try {
    const doc = await tempDocument('onchain-sample-v1');
    const tx = await chain.evm.runCall({ to: createAddressFromString(chain.contract), caller: ALICE, data: notarizeData(doc.hash), gasLimit: GAS_LIMIT, block: BLOCK });
    assert.equal(tx.execResult.exceptionError, undefined);
    const out = await verify([doc.path, doc.hash, '--onchain', '--rpc-url', chain.rpcUrl, '--contract', chain.contract]);
    assert.equal(out.code, 0, out.stderr);
    const report = JSON.parse(out.stdout);
    assert.equal(report.matches, true);
    assert.equal(report.onchain.notarized, true);
    assert.equal(report.onchain.submitter, ALICE.toString());
    assert.equal(report.onchain.timestamp, 1767225600);
    assert.equal(report.onchain.contract, chain.contract);
    assert.equal(JSON.stringify(report).includes(chain.rpcUrl), false, 'the RPC URL may hold an API key and is not printed');
    assert.match(out.stderr, /sends the document digest to the RPC provider/);
  } finally {
    await chain.close();
  }
});

test('verify --onchain exits 1 when the digest was never notarized', async () => {
  const chain = await startChain();
  try {
    const doc = await tempDocument('never-notarized');
    const out = await verify([doc.path, doc.hash, '--onchain'], { PROVENCHAIN_RPC_URL: chain.rpcUrl, PROVENCHAIN_CONTRACT: chain.contract });
    assert.equal(out.code, 1);
    const report = JSON.parse(out.stdout);
    assert.equal(report.matches, true);
    assert.equal(report.onchain.notarized, false);
  } finally {
    await chain.close();
  }
});

test('the default verify never contacts an RPC endpoint', async () => {
  const chain = await startChain();
  try {
    const doc = await tempDocument('local-only');
    const out = await verify([doc.path, doc.hash], { PROVENCHAIN_RPC_URL: chain.rpcUrl, PROVENCHAIN_CONTRACT: chain.contract });
    assert.equal(out.code, 0, out.stderr);
    const report = JSON.parse(out.stdout);
    assert.equal(report.matches, true);
    assert.equal('onchain' in report, false);
    assert.equal(chain.requests.length, 0);
  } finally {
    await chain.close();
  }
});

test('verify --onchain refuses to run without an RPC URL or contract address', async () => {
  const doc = await tempDocument('missing-config');
  const out = await verify([doc.path, doc.hash, '--onchain'], { PROVENCHAIN_RPC_URL: '', PROVENCHAIN_CONTRACT: '' });
  assert.equal(out.code, 2);
  assert.match(out.stderr, /--rpc-url/);
});

test('verify --onchain rejects a malformed contract address', async () => {
  const doc = await tempDocument('bad-contract');
  const out = await verify([doc.path, doc.hash, '--onchain', '--rpc-url', 'http://127.0.0.1:9', '--contract', '0x1234']);
  assert.equal(out.code, 2);
  assert.match(out.stderr, /contract/);
});

test('fetchOnchainRecord reports a JSON-RPC error by code without the provider text', async () => {
  const fakeFetch = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'bad key https://rpc.invalid/?key=leak' } }));
  await assert.rejects(
    fetchOnchainRecord({ rpcUrl: 'http://rpc.invalid', contract: `0x${'11'.repeat(20)}`, digest: `0x${'ab'.repeat(32)}`, fetchImpl: fakeFetch }),
    (error) => error instanceof Error && /code -32000/.test(error.message) && !error.message.includes('leak'),
  );
});

test('a file whose name starts with a dash still verifies in the two-argument form', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenchain-dash-'));
  await writeFile(join(dir, '-draft.txt'), 'dash');
  try {
    const { stdout } = await run(process.execPath, [SCRIPT, '-draft.txt', hashDocument(Buffer.from('dash'))], { cwd: dir });
    assert.equal(JSON.parse(stdout).matches, true);
  } catch (error) {
    assert.fail(String(error));
  }
});

test('verify --onchain does not contact the RPC when the local digest mismatches', async () => {
  const chain = await startChain();
  try {
    const doc = await tempDocument('mismatch-local');
    const other = hashDocument(Buffer.from('another file'));
    const out = await verify([doc.path, other, '--onchain', '--rpc-url', chain.rpcUrl, '--contract', chain.contract]);
    assert.equal(out.code, 1);
    const report = JSON.parse(out.stdout);
    assert.equal(report.matches, false);
    assert.deepEqual(report.onchain, { skipped: 'local digest does not match' });
    assert.equal(chain.requests.length, 0);
  } finally {
    await chain.close();
  }
});

test('an explicitly empty --rpc-url is a usage error, not a fallback to the environment', async () => {
  const doc = await tempDocument('empty-override');
  const out = await verify([doc.path, doc.hash, '--onchain', '--rpc-url', '', '--contract', `0x${'11'.repeat(20)}`],
    { PROVENCHAIN_RPC_URL: 'http://127.0.0.1:9' });
  assert.equal(out.code, 2);
  assert.match(out.stderr, /must not be empty/);
});

test('an RPC URL with credentials is refused without echoing it', async () => {
  const doc = await tempDocument('creds');
  const out = await verify([doc.path, doc.hash, '--onchain'],
    { PROVENCHAIN_RPC_URL: 'https://user:s3cret@rpc.invalid/', PROVENCHAIN_CONTRACT: `0x${'11'.repeat(20)}` });
  assert.equal(out.code, 2);
  assert.match(out.stderr, /username or password/);
  assert.equal(out.stderr.includes('s3cret'), false);
});

test('an RPC redirect is refused and the target never receives the digest', async () => {
  /** @type {string[]} */
  const seen = [];
  const target = createServer((req, res) => { seen.push(req.url ?? ''); res.end('{}'); });
  await new Promise((done) => target.listen(0, '127.0.0.1', () => done(undefined)));
  const { port: targetPort } = /** @type {import('node:net').AddressInfo} */ (target.address());
  const redirector = createServer((_req, res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${targetPort}/?key=secret-key` });
    res.end();
  });
  await new Promise((done) => redirector.listen(0, '127.0.0.1', () => done(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (redirector.address());
  try {
    const doc = await tempDocument('redirect');
    const out = await verify([doc.path, doc.hash, '--onchain', '--rpc-url', `http://127.0.0.1:${port}/?key=secret-key`, '--contract', `0x${'11'.repeat(20)}`]);
    assert.equal(out.code, 1);
    assert.match(out.stderr, /redirects are refused/);
    assert.equal(out.stderr.includes('secret-key'), false);
    assert.equal(seen.length, 0);
  } finally {
    await new Promise((done) => redirector.close(() => done(undefined)));
    await new Promise((done) => target.close(() => done(undefined)));
  }
});
