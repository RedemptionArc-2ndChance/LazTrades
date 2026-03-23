/**
 * laztrades_governance.mjs — Community Vote Reader → Strategy Selector
 *
 * Reads the active community-voted strategy from Supabase.
 * The community decides. Lazarus executes. Democracy on-chain.
 *
 * Supabase schema expected:
 *   table: laztrades_votes
 *     id            uuid
 *     strategy      text  -- CONSERVATIVE | MODERATE | AGGRESSIVE | HOLD
 *     votes         integer
 *     is_active     boolean
 *     created_at    timestamp
 *     expires_at    timestamp
 *     allocation_usdc float (optional)
 */

import { createClient } from '@supabase/supabase-js';

// ── Config ─────────────────────────────────────────────────────────────────

const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SUPABASE_KEY = process.env.SUPABASE_KEY ?? '';
const VOTES_TABLE = process.env.VOTES_TABLE ?? 'laztrades_votes';

const VALID_STRATEGIES = ['CONSERVATIVE', 'MODERATE', 'AGGRESSIVE', 'HOLD'];

// Allocation defaults per strategy (USDC)
const STRATEGY_DEFAULTS = {
  CONSERVATIVE: { allocationUSDC: 500,  description: 'Tight LP range, low risk, stable yield' },
  MODERATE:     { allocationUSDC: 1000, description: 'Moderate range, balanced risk/reward' },
  AGGRESSIVE:   { allocationUSDC: 2000, description: 'Wide range, higher risk, max fees' },
  HOLD:         { allocationUSDC: 0,    description: 'Exit positions, accumulate USDC' },
};

// ── Supabase Client ─────────────────────────────────────────────────────────

let _supabase = null;
function getSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error('SUPABASE_URL and SUPABASE_KEY must be set');
  }
  if (!_supabase) {
    _supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
  }
  return _supabase;
}

// ── Strategy Reader ─────────────────────────────────────────────────────────

/**
 * Read the currently active community-voted strategy.
 * Returns the strategy with the most votes among active, non-expired entries.
 *
 * @returns {object|null} strategy object or null if none active
 */
export async function getActiveStrategy() {
  try {
    const sb = getSupabase();
    const now = new Date().toISOString();

    const { data, error } = await sb
      .from(VOTES_TABLE)
      .select('*')
      .eq('is_active', true)
      .or(`expires_at.is.null,expires_at.gt.${now}`)
      .order('votes', { ascending: false })
      .limit(1)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        // No rows — no active strategy
        console.log('[Governance] No active strategy in Supabase');
        return null;
      }
      throw new Error(`Supabase query failed: ${error.message}`);
    }

    const strategyName = data.strategy?.toUpperCase();
    if (!VALID_STRATEGIES.includes(strategyName)) {
      console.warn(`[Governance] Unknown strategy in DB: ${data.strategy} — defaulting to HOLD`);
      return buildStrategy('HOLD', data);
    }

    console.log(`[Governance] Active strategy: ${strategyName} (${data.votes} votes)`);
    return buildStrategy(strategyName, data);

  } catch (err) {
    console.error('[Governance] Error reading strategy:', err.message);

    // Fallback: HOLD (safe default when governance is unavailable)
    console.warn('[Governance] Falling back to HOLD strategy');
    return buildStrategy('HOLD', { votes: 0, id: null });
  }
}

/**
 * Build a normalized strategy object.
 */
function buildStrategy(name, row) {
  const defaults = STRATEGY_DEFAULTS[name];
  return {
    name,
    votes: row.votes ?? 0,
    allocationUSDC: row.allocation_usdc ?? defaults.allocationUSDC,
    description: defaults.description,
    id: row.id ?? null,
    expiresAt: row.expires_at ?? null,
  };
}

/**
 * Log an execution result back to Supabase for transparency.
 *
 * @param {object} log - Execution log entry
 */
export async function logExecution(log) {
  try {
    const sb = getSupabase();
    const { error } = await sb.from('laztrades_executions').insert({
      strategy: log.strategy,
      mode: log.mode,
      tx_hash: log.txHash ?? null,
      kalshi_signal: log.kalshiSignal ?? null,
      result: log.result ?? null,
      error: log.error ?? null,
      executed_at: new Date().toISOString(),
    });

    if (error) {
      console.warn('[Governance] Could not log execution to Supabase:', error.message);
    }
  } catch (err) {
    console.warn('[Governance] logExecution failed:', err.message);
  }
}

/**
 * Submit a new community vote (used by the voting UI or governance bot).
 *
 * @param {string} strategy - Strategy name
 * @param {number} votes - Vote weight
 * @param {string|null} expiresAt - ISO timestamp or null
 */
export async function submitVote(strategy, votes = 1, expiresAt = null) {
  const name = strategy.toUpperCase();
  if (!VALID_STRATEGIES.includes(name)) {
    throw new Error(`Invalid strategy: ${strategy}. Must be one of: ${VALID_STRATEGIES.join(', ')}`);
  }

  const sb = getSupabase();

  // Deactivate all existing votes
  await sb.from(VOTES_TABLE).update({ is_active: false }).eq('is_active', true);

  // Insert new vote
  const { data, error } = await sb.from(VOTES_TABLE).insert({
    strategy: name,
    votes,
    is_active: true,
    expires_at: expiresAt,
    created_at: new Date().toISOString(),
  }).select().single();

  if (error) throw new Error(`Failed to submit vote: ${error.message}`);

  console.log(`[Governance] Vote submitted: ${name} (${votes} votes)`);
  return data;
}
