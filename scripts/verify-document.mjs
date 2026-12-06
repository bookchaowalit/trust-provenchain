#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { verifyDocumentHash } from '../src/document-hash.mjs';
import { fetchOnchainRecord, normalizeContractAddress, normalizeRpcUrl } from '../src/onchain-record.mjs';

const USAGE = [
  'Usage: npm run verify -- <path-to-document> <0x-sha256-hash>',
  '       npm run verify -- <path-to-document> <0x-sha256-hash> --onchain --rpc-url <url> --contract <0x-address>',
  '',
  '--onchain also reads getRecord(digest) from the NotaryRegistry contract.',
  'It sends the document digest (not the document) to the RPC provider:',
  'use it with test files only until the owner approves an RPC for customer files.',
  '--rpc-url and --contract default to PROVENCHAIN_RPC_URL and PROVENCHAIN_CONTRACT.',
  'Prefer PROVENCHAIN_RPC_URL for a URL that holds an API key: npm prints its command line.',
].join('\n');

/** @param {string} message */
function usageError(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exitCode = 2;
}

const argv = process.argv.slice(2);
let parsed;
try {
  // The original two-argument form never parses options, so a file named like '-draft.txt'
  // still verifies locally. With options, put such a path after '--'.
  parsed = argv.length === 2 && !argv.some((arg) => arg.startsWith('--'))
    ? { positionals: argv, values: { onchain: false, 'rpc-url': undefined, contract: undefined } }
    : parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      onchain: { type: 'boolean', default: false },
      'rpc-url': { type: 'string' },
      contract: { type: 'string' },
    },
  });
} catch (error) {
  usageError(error instanceof Error ? error.message : String(error));
}

if (parsed) {
  const [inputPath, expectedHash, ...extra] = parsed.positionals;
  const { onchain } = parsed.values;
  // Fall back to the environment only when the option is absent: an explicit empty value
  // (e.g. an unset variable in a wrapper) must not silently pick another endpoint.
  const rpcOption = parsed.values['rpc-url'];
  const contractOption = parsed.values.contract;
  const rpcUrl = rpcOption ?? process.env.PROVENCHAIN_RPC_URL ?? '';
  const contract = contractOption ?? process.env.PROVENCHAIN_CONTRACT ?? '';

  if (!inputPath || !expectedHash || extra.length > 0) {
    usageError('Expected a document path and a hash.');
  } else if (!onchain && (rpcOption !== undefined || contractOption !== undefined)) {
    usageError('--rpc-url and --contract only apply with --onchain.');
  } else if (onchain && (rpcOption === '' || contractOption === '')) {
    usageError('--rpc-url and --contract must not be empty.');
  } else if (onchain && (!rpcUrl || !contract)) {
    usageError('--onchain needs --rpc-url and --contract (or PROVENCHAIN_RPC_URL and PROVENCHAIN_CONTRACT).');
  } else {
    let config;
    if (onchain) {
      try {
        config = { rpcUrl: normalizeRpcUrl(rpcUrl), contract: normalizeContractAddress(contract) };
      } catch (error) {
        usageError(error instanceof Error ? error.message : String(error));
      }
    }
    if (!onchain || config) {
      try {
        const absolutePath = resolve(inputPath);
        const bytes = await readFile(absolutePath);
        const matches = verifyDocumentHash(bytes, expectedHash);
        /** @type {Record<string, unknown>} */
        const report = {
          algorithm: 'SHA-256',
          expected_hash: expectedHash.toLowerCase(),
          matches,
          source_path: absolutePath,
          contents_persisted: false,
        };
        let ok = matches;
        if (config && !matches) {
          // The local check already failed: do not send this file's digest anywhere.
          report.onchain = { skipped: 'local digest does not match' };
        } else if (config) {
          console.error('Note: --onchain sends the document digest to the RPC provider. Use test files only.');
          const digest = expectedHash.toLowerCase(); // equals the file digest: matches is true
          const record = await fetchOnchainRecord({ ...config, digest });
          report.onchain = { contract: config.contract, digest, ...record };
          ok = ok && record.notarized;
        }
        console.log(JSON.stringify(report, null, 2));
        if (!ok) process.exitCode = 1;
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    }
  }
}
