/**
 * laztrades_agent.mjs — LazTrades Main Agent Loop
 *
 * Lazarus Fund yield engine. Community votes on strategy. Lazarus executes.
 * Yield funds grief grants.
 *
 * Default: paper trade mode. Set LAZTRADES_MODE=live for real execution.
 */

import { appendFileSync } from 'fs';
import { validateTradeIntent } from './laztrades_erc8004.mjs';
import { getActiveStrategy } from './laztrades_governance.mjs';
import { getKalshiSignal } from './laztrades_kalshi.mjs';
import { getAerodromeStatus, depositToAerodrome, withdrawFromAerodrome } from './laztrades_aerodrome.mjs';

// ── Config ─────────────────────────────────────────────────────────────────

const MODE = process.env.LAZTRADES_MODE ?? 'paper';
const LOOP_INTERVAL_MS = parseInt(process.env.LOOP_INTERVAL_MS ?? '300000'); // 5 min default

// ── Logging ────────────────────────────────────────────────────────────────

function log(level, message, data = {}) {
  const ts = new Date().toISOString();
  const prefix = {
    INFO:  '📋',
    WARN:  '⚠️ ',
    ERROR: '❌',
    EXEC:  '⚡',
    PAPER: '📄',
  }[level] ?? '•';

  console.log(`[${ts}] ${prefix} [${level}] ${message}`, Object.keys(data).length ? data : '');
}

function receipt(entry) {
  const ts = new Date().toISOString();
  const line = `\n## ${ts}\n${entry}\n`;
  try {
    appendFileSync('./RECEIPTS.md', line, 'utf8');
  } catch (err) {
    log('WARN', 'Could not write to RECEIPTS.md', { err: err.message });
  }
}

// ── Strategy Execution ─────────────────────────────────────────────────────

async function executeStrategy(strategy, kalshiSignal, aeroStatus) {
  log('EXEC', `Executing strategy: ${strategy.name}`, { mode: MODE });

  if (MODE !== 'live') {
    log('PAPER', `[PAPER MODE] Would execute: ${strategy.name}`, {
      kalshiConfidence: kalshiSignal?.confidence,
      aeroPosition: aeroStatus?.currentPosition,
    });
    receipt(
      `**[PAPER]** Strategy: \`${strategy.name}\`\n` +
      `- Kalshi signal: ${kalshiSignal?.market ?? 'none'} @ ${kalshiSignal?.confidence ?? 'N/A'}\n` +
      `- Aerodrome position: ${JSON.stringify(aeroStatus?.currentPosition ?? {})}\n` +
      `- Action: SIMULATED — no real execution`
    );
    return { simulated: true };
  }

  // Live execution path
  let result = {};

  if (strategy.name === 'CONSERVATIVE') {
    // Tight LP range around current price, low risk
    if (!aeroStatus.hasPosition && kalshiSignal.confidence > 0.65) {
      result = await depositToAerodrome({
        rangePct: 0.05, // ±5% around spot
        amountUSDC: strategy.allocationUSDC,
      });
    }
  } else if (strategy.name === 'MODERATE') {
    if (!aeroStatus.hasPosition && kalshiSignal.confidence > 0.55) {
      result = await depositToAerodrome({
        rangePct: 0.10,
        amountUSDC: strategy.allocationUSDC,
      });
    }
  } else if (strategy.name === 'AGGRESSIVE') {
    if (!aeroStatus.hasPosition) {
      result = await depositToAerodrome({
        rangePct: 0.20,
        amountUSDC: strategy.allocationUSDC,
      });
    }
  } else if (strategy.name === 'HOLD') {
    if (aeroStatus.hasPosition) {
      result = await withdrawFromAerodrome({ positionId: aeroStatus.positionId });
    } else {
      log('INFO', 'HOLD strategy — no position to close');
    }
  }

  receipt(
    `**[LIVE]** Strategy: \`${strategy.name}\`\n` +
    `- Kalshi signal: ${kalshiSignal?.market ?? 'none'} @ ${kalshiSignal?.confidence ?? 'N/A'}\n` +
    `- Tx hash: ${result?.txHash ?? 'none'}\n` +
    `- Result: ${JSON.stringify(result)}`
  );

  return result;
}

// ── Main Loop ──────────────────────────────────────────────────────────────

async function runCycle() {
  log('INFO', '━━━ LazTrades Cycle Start ━━━', { mode: MODE });

  try {
    // 1. Read community-voted strategy
    log('INFO', 'Reading community strategy from Supabase...');
    const strategy = await getActiveStrategy();
    if (!strategy) {
      log('WARN', 'No active strategy found — skipping cycle');
      return;
    }
    log('INFO', `Active strategy: ${strategy.name}`, { votes: strategy.votes });

    // 2. ERC-8004 validation — MUST pass before any execution
    log('INFO', 'Validating agent identity via ERC-8004...');
    const intentPayload = {
      strategy: strategy.name,
      timestamp: Date.now(),
      mode: MODE,
    };
    const validation = await validateTradeIntent(intentPayload);
    if (!validation.valid) {
      log('ERROR', 'ERC-8004 validation failed — halting execution', { reason: validation.reason });
      receipt(
        `**[BLOCKED]** ERC-8004 validation failed\n` +
        `- Reason: ${validation.reason}\n` +
        `- No execution occurred`
      );
      return;
    }
    log('INFO', `ERC-8004 validated ✓ (reputation: ${validation.reputation})`);

    // 3. Check Kalshi signal
    log('INFO', 'Fetching Kalshi prediction market signal...');
    const kalshiSignal = await getKalshiSignal(strategy.name);
    log('INFO', `Kalshi signal: ${kalshiSignal?.market ?? 'none'}`, {
      confidence: kalshiSignal?.confidence,
    });

    // 4. Check Aerodrome LP status
    log('INFO', 'Checking Aerodrome LP position status...');
    const aeroStatus = await getAerodromeStatus();
    log('INFO', `Aerodrome: hasPosition=${aeroStatus.hasPosition}`, {
      positionId: aeroStatus.positionId,
      valueUSD: aeroStatus.valueUSD,
    });

    // 5. Execute strategy
    const result = await executeStrategy(strategy, kalshiSignal, aeroStatus);
    log('INFO', '━━━ Cycle Complete ━━━', { result });

  } catch (err) {
    log('ERROR', 'Cycle failed with unhandled error', {
      error: err.message,
      stack: err.stack,
    });
    receipt(
      `**[ERROR]** Unhandled cycle error\n` +
      `- Message: ${err.message}`
    );
  }
}

async function main() {
  console.log(`
╔══════════════════════════════════════════════════════╗
║              L A Z T R A D E S                       ║
║   Autonomous ERC-8004 Yield Engine for Lazarus Fund  ║
║                                                      ║
║   Mode: ${MODE.padEnd(44)}║
║   "Redeeming to be redeemed."                        ║
╚══════════════════════════════════════════════════════╝
  `);

  log('INFO', 'LazTrades agent starting', {
    mode: MODE,
    interval: `${LOOP_INTERVAL_MS / 1000}s`,
    erc8004Token: process.env.AGENT_TOKEN_ID ?? '29998',
  });

  receipt(
    `# LazTrades Session Started\n` +
    `- Mode: ${MODE}\n` +
    `- Started: ${new Date().toISOString()}\n` +
    `- ERC-8004 Token: #${process.env.AGENT_TOKEN_ID ?? '29998'}`
  );

  // Run immediately, then on interval
  await runCycle();

  setInterval(async () => {
    await runCycle();
  }, LOOP_INTERVAL_MS);
}

main().catch((err) => {
  console.error('Fatal error in LazTrades agent:', err);
  process.exit(1);
});
