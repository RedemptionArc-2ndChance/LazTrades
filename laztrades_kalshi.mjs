/**
 * laztrades_kalshi.mjs — Kalshi Price Feed + Prediction Market Signal Generation
 *
 * Uses the Kalshi RSA-PSS authenticated API (same client pattern as TraderClaw)
 * to fetch prediction market prices as trading signals for LazTrades strategy.
 *
 * Signal logic:
 *   - HIGH confidence (>0.70) on a bullish market = AGGRESSIVE LP range
 *   - MEDIUM confidence (0.50-0.70) = MODERATE LP range
 *   - LOW confidence (<0.50) or no signal = CONSERVATIVE or HOLD
 */

import { createSign } from 'crypto';
import { readFileSync } from 'fs';
import fetch from 'node-fetch';

// ── Config ─────────────────────────────────────────────────────────────────

const KALSHI_BASE_URL = process.env.KALSHI_BASE_URL ?? 'https://trading-api.kalshi.com/trade-api/v2';
const KALSHI_API_KEY = process.env.KALSHI_API_KEY ?? '';
const KALSHI_PRIVATE_KEY_PATH = process.env.KALSHI_PRIVATE_KEY_PATH ?? '';

// Kalshi markets relevant to LazTrades signals (Base/ETH/crypto)
const SIGNAL_MARKETS = {
  CONSERVATIVE: ['KXETHD-25DEC3100', 'KXBTCD-25DEC90000'],
  MODERATE:     ['KXETHD-25DEC3500', 'KXBTCD-25DEC100000'],
  AGGRESSIVE:   ['KXETHD-25DEC4000', 'KXBTCD-25DEC120000'],
  HOLD:         null,
};

// ── RSA-PSS Auth ────────────────────────────────────────────────────────────

/**
 * Generate RSA-PSS signature for Kalshi API auth.
 * Follows the same pattern as the existing TraderClaw Kalshi client.
 */
function generateSignature(method, path, timestamp) {
  if (!KALSHI_PRIVATE_KEY_PATH) {
    throw new Error('KALSHI_PRIVATE_KEY_PATH not configured');
  }

  const privateKey = readFileSync(KALSHI_PRIVATE_KEY_PATH, 'utf8');
  const message = `${timestamp}${method}${path}`;

  const sign = createSign('RSA-SHA256');
  sign.update(message);
  sign.end();

  return sign.sign(
    {
      key: privateKey,
      padding: 'RSA_PKCS1_PSS_PADDING',
      saltLength: 32,
    },
    'base64'
  );
}

/**
 * Make an authenticated request to the Kalshi API.
 */
async function kalshiRequest(method, path, body = null) {
  const timestamp = Date.now().toString();
  const signature = generateSignature(method.toUpperCase(), path, timestamp);

  const headers = {
    'Content-Type': 'application/json',
    'KALSHI-ACCESS-KEY': KALSHI_API_KEY,
    'KALSHI-ACCESS-SIGNATURE': signature,
    'KALSHI-ACCESS-TIMESTAMP': timestamp,
  };

  const res = await fetch(`${KALSHI_BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Kalshi API error ${res.status}: ${text}`);
  }

  return res.json();
}

// ── Signal Logic ────────────────────────────────────────────────────────────

/**
 * Fetch the current yes-price for a Kalshi market (0–1 probability).
 *
 * @param {string} ticker - Kalshi market ticker
 * @returns {number} probability (0–1)
 */
async function getMarketPrice(ticker) {
  try {
    const data = await kalshiRequest('GET', `/markets/${ticker}`);
    const yesPrice = data.market?.yes_bid ?? data.market?.last_price ?? 0.5;
    return yesPrice / 100; // Kalshi returns cents (0-100)
  } catch (err) {
    console.warn(`[Kalshi] Could not fetch ${ticker}: ${err.message}`);
    return null;
  }
}

/**
 * Get a trading signal for the given strategy from Kalshi prediction markets.
 *
 * @param {string} strategy - Current community-voted strategy name
 * @returns {{ market: string, confidence: number, direction: string } | null}
 */
export async function getKalshiSignal(strategy) {
  // HOLD strategy: no signal needed
  if (strategy === 'HOLD') {
    return { market: null, confidence: 0, direction: 'NEUTRAL' };
  }

  // Paper mode or no API key: return mock signal
  if (!KALSHI_API_KEY || !KALSHI_PRIVATE_KEY_PATH) {
    console.warn('[Kalshi] API credentials not configured — using mock signal');
    return getMockSignal(strategy);
  }

  try {
    const markets = SIGNAL_MARKETS[strategy] ?? SIGNAL_MARKETS['MODERATE'];
    const prices = await Promise.all(
      markets.map(async (ticker) => ({
        ticker,
        confidence: await getMarketPrice(ticker),
      }))
    );

    const valid = prices.filter((p) => p.confidence !== null);
    if (valid.length === 0) {
      console.warn('[Kalshi] No valid signals — using mock');
      return getMockSignal(strategy);
    }

    // Average confidence across signal markets
    const avgConfidence = valid.reduce((sum, p) => sum + p.confidence, 0) / valid.length;
    const bestMarket = valid.sort((a, b) => b.confidence - a.confidence)[0];

    const direction = avgConfidence > 0.5 ? 'BULLISH' : avgConfidence < 0.5 ? 'BEARISH' : 'NEUTRAL';

    console.log(`[Kalshi] Signal: ${bestMarket.ticker} @ ${(avgConfidence * 100).toFixed(1)}% (${direction})`);

    return {
      market: bestMarket.ticker,
      confidence: avgConfidence,
      direction,
      allMarkets: valid,
    };

  } catch (err) {
    console.error('[Kalshi] Signal fetch failed:', err.message);
    return getMockSignal(strategy);
  }
}

/**
 * Mock signal for paper mode or when API is unavailable.
 * Returns neutral-ish confidence to avoid false signals.
 */
function getMockSignal(strategy) {
  const mockConfidence = {
    CONSERVATIVE: 0.60,
    MODERATE:     0.55,
    AGGRESSIVE:   0.65,
    HOLD:         0.00,
  };

  return {
    market: `MOCK_${strategy}`,
    confidence: mockConfidence[strategy] ?? 0.55,
    direction: 'NEUTRAL',
    mock: true,
  };
}

/**
 * Fetch open positions for the Lazarus account on Kalshi.
 * Used for position tracking and PnL reporting.
 */
export async function getKalshiPositions() {
  if (!KALSHI_API_KEY) return [];

  try {
    const data = await kalshiRequest('GET', '/portfolio/positions');
    return data.market_positions ?? [];
  } catch (err) {
    console.warn('[Kalshi] Could not fetch positions:', err.message);
    return [];
  }
}
