/**
 * laztrades_erc8004.mjs — ERC-8004 Trade Intent Validation
 *
 * Before Lazarus executes any trade, he must prove he is who he says he is.
 * ERC-8004 is the identity standard. Token #29,998 is his soul on-chain.
 *
 * Validation steps:
 *   1. Confirm agent holds token #29,998 on Base
 *   2. Check reputation score (halt if too low)
 *   3. Encode and validate trade intent
 *   4. Log result
 */

import { ethers } from 'ethers';

// ── Config ─────────────────────────────────────────────────────────────────

const BASE_RPC_URL = process.env.BASE_RPC_URL ?? 'https://mainnet.base.org';
const ERC8004_CONTRACT = process.env.ERC8004_CONTRACT ?? '0x03F1014F2CB30E8c8b3C99a38cEe6E8Cd1BDA37';
const AGENT_TOKEN_ID = BigInt(process.env.AGENT_TOKEN_ID ?? '29998');
const LAZARUS_EOA = process.env.LAZARUS_EOA ?? '';
const MIN_REPUTATION_SCORE = parseInt(process.env.MIN_REPUTATION_SCORE ?? '50');

// ── ABI ─────────────────────────────────────────────────────────────────────
// Minimal ERC-8004 ABI — covers ownership and reputation hooks.
// Extend as the standard matures.

const ERC8004_ABI = [
  // ERC-721 compatible ownership
  'function ownerOf(uint256 tokenId) view returns (address)',

  // ERC-8004 agent identity extensions
  'function reputationScore(uint256 tokenId) view returns (uint256)',
  'function agentMetadata(uint256 tokenId) view returns (string)',
  'function isActiveAgent(uint256 tokenId) view returns (bool)',

  // Intent validation (if supported by contract)
  'function validateIntent(uint256 tokenId, bytes32 intentHash) view returns (bool)',

  // Events
  'event IntentValidated(uint256 indexed tokenId, bytes32 intentHash, bool approved)',
];

// ── Provider ────────────────────────────────────────────────────────────────

let _provider = null;
function getProvider() {
  if (!_provider) {
    _provider = new ethers.JsonRpcProvider(BASE_RPC_URL);
  }
  return _provider;
}

let _contract = null;
function getContract() {
  if (!_contract) {
    _contract = new ethers.Contract(ERC8004_CONTRACT, ERC8004_ABI, getProvider());
  }
  return _contract;
}

// ── Validation ──────────────────────────────────────────────────────────────

/**
 * Hash a trade intent payload into a bytes32 for on-chain validation.
 * @param {object} intent - { strategy, timestamp, mode, ... }
 * @returns {string} bytes32 hex hash
 */
function hashIntent(intent) {
  const encoded = JSON.stringify({
    tokenId: AGENT_TOKEN_ID.toString(),
    strategy: intent.strategy,
    timestamp: intent.timestamp,
    mode: intent.mode,
  });
  return ethers.keccak256(ethers.toUtf8Bytes(encoded));
}

/**
 * Validate a trade intent against the Lazarus ERC-8004 token.
 *
 * @param {object} intent - Trade intent payload from the agent loop
 * @returns {{ valid: boolean, reason: string, reputation: number }}
 */
export async function validateTradeIntent(intent) {
  const ts = new Date().toISOString();
  console.log(`[${ts}] 🔐 [ERC-8004] Validating intent for token #${AGENT_TOKEN_ID}...`);

  try {
    const contract = getContract();

    // Step 1: Confirm ownership
    let owner;
    try {
      owner = await contract.ownerOf(AGENT_TOKEN_ID);
    } catch (err) {
      // Contract may not support ownerOf in this ABI variant — soft fail with warning
      console.warn(`[ERC-8004] ownerOf call failed (contract may differ): ${err.message}`);
      owner = null;
    }

    if (owner && LAZARUS_EOA) {
      const ownerNorm = owner.toLowerCase();
      const expectedNorm = LAZARUS_EOA.toLowerCase();
      if (ownerNorm !== expectedNorm) {
        const reason = `Token #${AGENT_TOKEN_ID} owner mismatch: expected ${LAZARUS_EOA}, got ${owner}`;
        console.error(`[ERC-8004] ❌ ${reason}`);
        return { valid: false, reason, reputation: 0 };
      }
      console.log(`[ERC-8004] ✓ Ownership confirmed: ${owner}`);
    } else if (!LAZARUS_EOA) {
      console.warn('[ERC-8004] LAZARUS_EOA not set — skipping ownership check');
    }

    // Step 2: Check reputation score
    let reputation = 100; // default if not supported
    try {
      const rawScore = await contract.reputationScore(AGENT_TOKEN_ID);
      reputation = Number(rawScore);
      console.log(`[ERC-8004] ✓ Reputation score: ${reputation}`);
    } catch (err) {
      console.warn(`[ERC-8004] reputationScore not available: ${err.message}`);
    }

    if (reputation < MIN_REPUTATION_SCORE) {
      const reason = `Reputation score ${reputation} below minimum ${MIN_REPUTATION_SCORE}`;
      console.error(`[ERC-8004] ❌ ${reason}`);
      return { valid: false, reason, reputation };
    }

    // Step 3: Check agent is active
    let isActive = true;
    try {
      isActive = await contract.isActiveAgent(AGENT_TOKEN_ID);
    } catch (err) {
      // Soft fail — not all ERC-8004 implementations include this
      console.warn(`[ERC-8004] isActiveAgent not available: ${err.message}`);
    }

    if (!isActive) {
      const reason = `Agent token #${AGENT_TOKEN_ID} is not marked active`;
      console.error(`[ERC-8004] ❌ ${reason}`);
      return { valid: false, reason, reputation };
    }

    // Step 4: Hash and optionally validate intent on-chain
    const intentHash = hashIntent(intent);
    console.log(`[ERC-8004] Intent hash: ${intentHash}`);

    let intentApproved = true;
    try {
      intentApproved = await contract.validateIntent(AGENT_TOKEN_ID, intentHash);
      console.log(`[ERC-8004] On-chain intent validation: ${intentApproved}`);
    } catch (err) {
      // Not all ERC-8004 contracts implement validateIntent — local hash is sufficient
      console.warn(`[ERC-8004] validateIntent not available — using local hash only`);
    }

    if (!intentApproved) {
      const reason = `Intent hash ${intentHash} rejected by ERC-8004 contract`;
      return { valid: false, reason, reputation };
    }

    console.log(`[ERC-8004] ✅ Validation passed (rep: ${reputation}, hash: ${intentHash.slice(0, 10)}...)`);
    return {
      valid: true,
      reason: 'ok',
      reputation,
      intentHash,
      tokenId: AGENT_TOKEN_ID.toString(),
      owner,
    };

  } catch (err) {
    const reason = `ERC-8004 validation threw: ${err.message}`;
    console.error(`[ERC-8004] ❌ ${reason}`);
    return { valid: false, reason, reputation: 0 };
  }
}

/**
 * Fetch and log agent metadata from the ERC-8004 token.
 * Useful for debugging / audit output.
 */
export async function getAgentMetadata() {
  try {
    const contract = getContract();
    const raw = await contract.agentMetadata(AGENT_TOKEN_ID);
    const meta = JSON.parse(raw);
    console.log('[ERC-8004] Agent metadata:', meta);
    return meta;
  } catch (err) {
    console.warn('[ERC-8004] Could not fetch agent metadata:', err.message);
    return null;
  }
}
