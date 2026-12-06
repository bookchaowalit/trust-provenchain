// Read-only lookup of a NotaryRegistry record over JSON-RPC (`eth_call` to
// `getRecord(bytes32)`). Used only by the opt-in `verify --onchain` path: the call
// sends the document digest to whoever runs the RPC endpoint, never the document.
import { normalizeDocumentHash } from './document-hash.mjs';

/** keccak256("getRecord(bytes32)")[0:4]; tests/onchain-verify.test.mjs checks it. */
export const GET_RECORD_SELECTOR = '0x213681cd';

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeContractAddress(value) {
  if (typeof value !== 'string' || !ADDRESS_PATTERN.test(value)) {
    throw new Error('contract address must be a 0x-prefixed 20-byte hex address');
  }
  return value.toLowerCase();
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeRpcUrl(value) {
  if (typeof value !== 'string' || value === '') throw new Error('RPC URL is required');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('RPC URL must be an http(s) URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('RPC URL must be an http(s) URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('RPC URL must not contain a username or password');
  }
  return url.toString();
}

/**
 * @param {string} digest 0x-prefixed SHA-256 digest
 * @returns {string} calldata for getRecord(bytes32)
 */
export function encodeGetRecordCall(digest) {
  return `${GET_RECORD_SELECTOR}${normalizeDocumentHash(digest).slice(2)}`;
}

/**
 * @param {unknown} raw ABI-encoded (address submitter, uint64 timestamp, bool notarized)
 * @returns {{ notarized: boolean, submitter: string, timestamp: number }}
 */
export function decodeGetRecordResult(raw) {
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]{192}$/.test(raw)) {
    throw new Error('getRecord returned an unexpected value; is the address a NotaryRegistry contract?');
  }
  const hex = raw.slice(2).toLowerCase();
  /** @param {number} index */
  const word = (index) => hex.slice(index * 64, (index + 1) * 64);
  const flag = BigInt(`0x${word(2)}`);
  if (flag > 1n) throw new Error('getRecord returned an invalid notarized flag');
  const timestamp = BigInt(`0x${word(1)}`);
  // NotaryRegistry derives notarized from timestamp != 0; anything else is not a valid record.
  if ((flag === 1n) !== (timestamp !== 0n) || timestamp > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('getRecord returned an inconsistent record; is the address a NotaryRegistry contract?');
  }
  return {
    notarized: flag === 1n,
    submitter: `0x${word(0).slice(24)}`,
    timestamp: Number(timestamp),
  };
}

/**
 * @param {{ rpcUrl: string, contract: string, digest: string, fetchImpl?: typeof fetch, timeoutMs?: number }} options
 */
export async function fetchOnchainRecord({ rpcUrl, contract, digest, fetchImpl = fetch, timeoutMs = 15_000 }) {
  const to = normalizeContractAddress(contract);
  const url = normalizeRpcUrl(rpcUrl);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to, data: encodeGetRecordCall(digest) }, 'latest'],
      }),
      // A redirect would resend the digest to a provider the caller did not choose.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // fetch errors can quote the URL, which may carry an API key: report the kind only.
    const kind = error instanceof Error ? error.name : 'Error';
    throw new Error(`RPC request failed (${kind}); redirects are refused, so configure the final endpoint`);
  }
  if (!response.ok) throw new Error(`RPC request failed with HTTP ${response.status}`);
  // Never print the response body or the provider's message: it can echo the keyed URL.
  let reply;
  try {
    reply = await response.json();
  } catch {
    throw new Error('RPC returned a response that is not JSON');
  }
  if (reply?.error) {
    const code = Number.isInteger(reply.error.code) ? reply.error.code : 'unknown';
    throw new Error(`RPC returned an error (JSON-RPC code ${code})`);
  }
  return decodeGetRecordResult(reply?.result);
}
