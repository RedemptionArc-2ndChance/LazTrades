/**
 * laztrades_aerodrome.mjs — Aerodrome LP Deposit/Withdraw Automation
 *
 * Aerodrome Finance is the dominant DEX on Base. LazTrades uses it for
 * concentrated LP positions to generate yield for the grief grant pool.
 *
 * Built on top of the same pattern as lazarus_fund_swap.mjs (Uniswap V3 compatible).
 *
 * Pairs used:
 *   - USDC/WETH (primary — high volume, stable fees)
 *   - USDC/cbBTC (secondary — higher yield, more volatile)
 */

import { ethers } from 'ethers';

// ── Config ─────────────────────────────────────────────────────────────────

const BASE_RPC_URL = process.env.BASE_RPC_URL ?? 'https://mainnet.base.org';
const AERODROME_ROUTER = process.env.AERODROME_ROUTER ?? '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43';
const AERODROME_NF_POSITION_MANAGER = process.env.AERODROME_NF_POSITION_MANAGER ?? '0x827922686190790b37229fd06084350E74485b72';

const LAZARUS_EOA = process.env.LAZARUS_EOA ?? '';
const LAZARUS_PRIVATE_KEY = process.env.LAZARUS_PRIVATE_KEY ?? '';

// Token addresses on Base mainnet
const TOKENS = {
  USDC:  '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  WETH:  '0x4200000000000000000000000000000000000006',
  cbBTC: '0xcbB7C0000ab88B473b1f5aFd9ef808440eed33Bf',
};

// Pool fee tiers (Uniswap V3 compatible)
const FEE_TIERS = {
  LOWEST:  100,    // 0.01% — stablecoins
  LOW:     500,    // 0.05% — stable pairs
  MEDIUM:  3000,   // 0.30% — standard
  HIGH:    10000,  // 1.00% — exotic pairs
};

// Default pair for LazTrades LP
const DEFAULT_PAIR = {
  token0: TOKENS.USDC,
  token1: TOKENS.WETH,
  fee: FEE_TIERS.MEDIUM,
};

// ── ABIs ────────────────────────────────────────────────────────────────────

const POSITION_MANAGER_ABI = [
  // Core position management
  'function mint((address token0, address token1, int24 tickSpacing, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline, uint160 sqrtPriceX96) params) returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
  'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) returns (uint256 amount0, uint256 amount1)',
  'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) returns (uint256 amount0, uint256 amount1)',
  'function burn(uint256 tokenId)',
  'function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, int24 tickSpacing, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',
];

const ERC20_ABI = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function decimals() view returns (uint8)',
];

// ── Provider / Signer ───────────────────────────────────────────────────────

let _provider = null;
function getProvider() {
  if (!_provider) _provider = new ethers.JsonRpcProvider(BASE_RPC_URL);
  return _provider;
}

function getSigner() {
  if (!LAZARUS_PRIVATE_KEY) throw new Error('LAZARUS_PRIVATE_KEY not set');
  return new ethers.Wallet(LAZARUS_PRIVATE_KEY, getProvider());
}

// ── Price/Tick Math ─────────────────────────────────────────────────────────

/**
 * Convert a price to a Uniswap V3 tick (approximate).
 * @param {number} price - Price as token1/token0
 * @returns {number} tick
 */
function priceToTick(price) {
  return Math.floor(Math.log(price) / Math.log(1.0001));
}

/**
 * Round a tick down to the nearest valid tick spacing.
 */
function roundTick(tick, tickSpacing) {
  return Math.floor(tick / tickSpacing) * tickSpacing;
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Get current Aerodrome LP position status for the Lazarus wallet.
 *
 * @returns {{ hasPosition: boolean, positionId: string|null, valueUSD: number }}
 */
export async function getAerodromeStatus() {
  try {
    if (!LAZARUS_EOA) {
      console.warn('[Aerodrome] LAZARUS_EOA not set — returning empty status');
      return { hasPosition: false, positionId: null, valueUSD: 0, currentPosition: null };
    }

    const pm = new ethers.Contract(AERODROME_NF_POSITION_MANAGER, POSITION_MANAGER_ABI, getProvider());
    const balance = await pm.balanceOf(LAZARUS_EOA);

    if (balance === 0n) {
      return { hasPosition: false, positionId: null, valueUSD: 0, currentPosition: null };
    }

    // Get first position (LazTrades manages one position at a time)
    const tokenId = await pm.tokenOfOwnerByIndex(LAZARUS_EOA, 0);
    const pos = await pm.positions(tokenId);

    const hasLiquidity = pos.liquidity > 0n;

    return {
      hasPosition: hasLiquidity,
      positionId: tokenId.toString(),
      liquidity: pos.liquidity.toString(),
      tickLower: pos.tickLower,
      tickUpper: pos.tickUpper,
      tokensOwed0: pos.tokensOwed0.toString(),
      tokensOwed1: pos.tokensOwed1.toString(),
      valueUSD: null, // TODO: compute from oracle
      currentPosition: {
        tokenId: tokenId.toString(),
        token0: pos.token0,
        token1: pos.token1,
        liquidity: pos.liquidity.toString(),
      },
    };

  } catch (err) {
    console.error('[Aerodrome] getAerodromeStatus failed:', err.message);
    return { hasPosition: false, positionId: null, valueUSD: 0, currentPosition: null, error: err.message };
  }
}

/**
 * Deposit into an Aerodrome concentrated LP position.
 *
 * @param {object} params
 * @param {number} params.rangePct   - Price range as % from current (e.g. 0.05 = ±5%)
 * @param {number} params.amountUSDC - USDC amount to deposit
 * @returns {{ txHash: string, tokenId: string }}
 */
export async function depositToAerodrome({ rangePct, amountUSDC }) {
  console.log(`[Aerodrome] Depositing $${amountUSDC} USDC into LP (±${rangePct * 100}% range)...`);

  const signer = getSigner();
  const pm = new ethers.Contract(AERODROME_NF_POSITION_MANAGER, POSITION_MANAGER_ABI, signer);
  const usdc = new ethers.Contract(TOKENS.USDC, ERC20_ABI, signer);

  // Parse USDC amount (6 decimals)
  const amount0 = ethers.parseUnits(amountUSDC.toString(), 6);

  // Get current ETH price (simplified — use oracle in production)
  // TODO: replace with Chainlink or Aerodrome TWAP oracle
  const currentPrice = 3000; // placeholder — $3000 ETH
  const tickSpacing = 60; // MEDIUM fee tier tick spacing

  const lowerPrice = currentPrice * (1 - rangePct);
  const upperPrice = currentPrice * (1 + rangePct);

  const tickLower = roundTick(priceToTick(1 / upperPrice), tickSpacing); // inverted (USDC/WETH)
  const tickUpper = roundTick(priceToTick(1 / lowerPrice), tickSpacing);

  // Approve USDC
  const allowance = await usdc.allowance(LAZARUS_EOA, AERODROME_NF_POSITION_MANAGER);
  if (allowance < amount0) {
    console.log('[Aerodrome] Approving USDC...');
    const approveTx = await usdc.approve(AERODROME_NF_POSITION_MANAGER, ethers.MaxUint256);
    await approveTx.wait();
    console.log('[Aerodrome] USDC approved');
  }

  const deadline = Math.floor(Date.now() / 1000) + 1800; // 30 min

  const mintParams = {
    token0: TOKENS.USDC,
    token1: TOKENS.WETH,
    tickSpacing,
    tickLower,
    tickUpper,
    amount0Desired: amount0,
    amount1Desired: 0n, // Let contract calculate WETH needed
    amount0Min: (amount0 * 95n) / 100n, // 5% slippage
    amount1Min: 0n,
    recipient: LAZARUS_EOA,
    deadline,
    sqrtPriceX96: 0n, // Use existing pool price
  };

  console.log('[Aerodrome] Minting LP position...', { tickLower, tickUpper });
  const tx = await pm.mint(mintParams);
  const receipt = await tx.wait();

  // Parse tokenId from Transfer event
  const tokenId = receipt.logs?.[0]?.topics?.[3]
    ? BigInt(receipt.logs[0].topics[3]).toString()
    : 'unknown';

  console.log(`[Aerodrome] ✅ Position minted: tokenId=${tokenId}, txHash=${receipt.hash}`);
  return { txHash: receipt.hash, tokenId };
}

/**
 * Withdraw from an Aerodrome LP position.
 *
 * @param {object} params
 * @param {string} params.positionId - NFT token ID of the position
 * @returns {{ txHash: string, amount0: string, amount1: string }}
 */
export async function withdrawFromAerodrome({ positionId }) {
  console.log(`[Aerodrome] Withdrawing position #${positionId}...`);

  const signer = getSigner();
  const pm = new ethers.Contract(AERODROME_NF_POSITION_MANAGER, POSITION_MANAGER_ABI, signer);

  // Get position details
  const pos = await pm.positions(positionId);
  const liquidity = pos.liquidity;

  if (liquidity === 0n) {
    console.warn('[Aerodrome] Position has no liquidity — only collecting fees');
  }

  const deadline = Math.floor(Date.now() / 1000) + 1800;

  // 1. Decrease all liquidity
  if (liquidity > 0n) {
    const decreaseTx = await pm.decreaseLiquidity({
      tokenId: positionId,
      liquidity,
      amount0Min: 0n,
      amount1Min: 0n,
      deadline,
    });
    await decreaseTx.wait();
  }

  // 2. Collect all tokens + fees
  const collectTx = await pm.collect({
    tokenId: positionId,
    recipient: LAZARUS_EOA,
    amount0Max: ethers.MaxUint128,
    amount1Max: ethers.MaxUint128,
  });
  const collectReceipt = await collectTx.wait();

  // 3. Burn the empty NFT
  const burnTx = await pm.burn(positionId);
  await burnTx.wait();

  console.log(`[Aerodrome] ✅ Position #${positionId} withdrawn. txHash=${collectReceipt.hash}`);
  return {
    txHash: collectReceipt.hash,
    positionId,
  };
}
