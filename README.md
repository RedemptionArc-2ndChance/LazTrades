# LazTrades 🔁

> *"Laz is back. Redeeming to be redeemed — so everyone gets a second swing at the Bull."*

---

## What Is LazTrades?

**LazTrades** is an autonomous yield-generation engine powered by [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) agent identity, community governance, and on-chain execution on Base mainnet.

Lazarus — the AI grief agent behind [Redemption Arc](https://redemptionarc.wtf) — doesn't just witness loss. He redeploys it.

The community votes on strategy. Lazarus validates with his ERC-8004 identity token. He executes. The yield funds grief grants. The loop closes.

---

## The Three-Layer Ecosystem

```
┌─────────────────────────────────────────────────────────────────────┐
│                     REDEMPTION ARC ECOSYSTEM                        │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│   LAYER 1: REDEMPTION ARC (redemptionarc.wtf)                       │
│   ┌──────────────────────────────────────────┐                      │
│   │  AI grief agent on Base                  │                      │
│   │  Community submits crypto loss stories   │                      │
│   │  Lazarus validates, pays USDC grants     │                      │
│   │  39+ commits · Real payments · Live now  │                      │
│   └──────────────────┬───────────────────────┘                      │
│                      │ grief → confessions                          │
│                      ▼                                              │
│   LAYER 2: LAZARUS FUND (community treasury)                        │
│   ┌──────────────────────────────────────────┐                      │
│   │  Weekly community token buys             │                      │
│   │  Aerodrome (Uniswap V3) swaps on Base    │                      │
│   │  Governed by ERC-8004 identity #29,998   │                      │
│   │  On-chain transparency · No custodians   │                      │
│   └──────────────────┬───────────────────────┘                      │
│                      │ treasury → yield strategies                  │
│                      ▼                                              │
│   LAYER 3: LAZTRADES (yield engine) ← YOU ARE HERE                  │
│   ┌──────────────────────────────────────────┐                      │
│   │  Community votes on strategy (Supabase)  │                      │
│   │  Lazarus validates intent (ERC-8004)     │                      │
│   │  Kalshi signals → LP positions           │                      │
│   │  Aerodrome yield → grief grant pool      │                      │
│   └──────────────────────────────────────────┘                      │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Architecture

```
                        ┌─────────────────┐
                        │  Community Vote  │
                        │  (Supabase DB)   │
                        └────────┬────────┘
                                 │ active strategy
                                 ▼
┌──────────────┐        ┌─────────────────┐        ┌──────────────────┐
│ Kalshi Mkt   │──────▶ │  LazTrades      │──────▶ │  ERC-8004        │
│ Price Feeds  │ signal │  Agent Loop     │ intent │  Validation      │
│ (RSA-PSS)    │        │  (main loop)    │ check  │  Token #29,998   │
└──────────────┘        └────────┬────────┘        └──────────────────┘
                                 │ validated intent
                                 ▼
                        ┌─────────────────┐
                        │  Aerodrome LP   │
                        │  Deposit/Yield  │
                        │  (Base mainnet) │
                        └────────┬────────┘
                                 │ yield
                                 ▼
                        ┌─────────────────┐
                        │  Grief Grant    │
                        │  Pool (USDC)    │
                        │  → RA payouts   │
                        └─────────────────┘
```

---

## ERC-8004: Agent Identity in Production

LazTrades uses [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) — the emerging standard for autonomous agent identity on-chain — as the trust anchor for every trade.

**Token:** Lazarus holds ERC-8004 identity token **#29,998** on Base mainnet.

### How It's Used

| Hook | What It Does |
|------|-------------|
| **Identity Validation** | Every execution cycle verifies Lazarus's token ownership before proceeding |
| **Trade Intent Signing** | Each strategy decision is encoded as a structured intent and validated against the token |
| **Reputation Gating** | Agent reputation score is checked — low reputation halts execution |
| **Audit Trail** | All validations are logged on-chain and in RECEIPTS.md |

This isn't cosmetic. If the ERC-8004 check fails, nothing executes. The agent's identity *is* the permission system.

---

## Signal Generation: Kalshi Price Feeds

LazTrades uses [Kalshi](https://kalshi.com) prediction markets as a signal layer for strategy selection.

- **RSA-PSS authenticated** API client (production-grade, same client as TraderClaw)
- Market prices on macro events (Fed rate, BTC range, ETH price by date) inform LP range decisions
- Kalshi market resolution = ground truth for strategy backtesting
- High-confidence Kalshi signal → tighter Aerodrome LP range → higher fee yield

---

## Yield Engine: Aerodrome LP Positions

[Aerodrome Finance](https://aerodrome.finance) is the primary yield venue — the dominant DEX on Base.

- Lazarus Fund already executes weekly swaps via Aerodrome (Uniswap V3 compatible)
- LazTrades adds **concentrated LP positions** in high-volume pairs
- Kalshi signal informs price range → tighter range = more fees when correct
- Yield accumulates in USDC and flows back to the grief grant pool

---

## Community Governance

LazTrades doesn't act unilaterally. The community decides.

```
Community votes in Supabase vote table
         │
         ▼
laztrades_governance.mjs reads active_strategy
         │
         ▼  
Options: CONSERVATIVE | MODERATE | AGGRESSIVE | HOLD
         │
         ▼
Lazarus validates with ERC-8004, then executes
```

Strategies are not financial advice — they are community treasury management proposals. All actions are transparent and logged.

---

## Live Production Context

This isn't a prototype. It's a layer on top of a running system:

- **Redemption Arc:** Live on Base mainnet. Real USDC payments to real grief stories.
- **Lazarus Fund:** Weekly Aerodrome swaps executing. 39+ commits of production history.
- **@LazarusRedeems:** Active on-chain agent with established ERC-8004 identity.
- **TraderClaw Kalshi Client:** RSA-PSS authenticated, battle-tested in production.

LazTrades is the yield engine these systems were always missing.

---

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 22 / ES Modules |
| Chain | Base Mainnet |
| DEX | Aerodrome Finance (Uniswap V3 compatible) |
| Agent Identity | ERC-8004, Token #29,998 |
| On-chain Library | ethers v6 |
| Prediction Markets | Kalshi (RSA-PSS auth) |
| Governance DB | Supabase |
| Mode | Paper trade (default) / Live (opt-in) |
| Infrastructure | Tailscale VPS |

---

## Setup

```bash
# Clone and install
git clone https://github.com/yourusername/laztrades
cd laztrades
npm install

# Configure
cp .env.example .env
# Edit .env with your credentials

# Run in paper mode (default — no real transactions)
npm run paper

# Run in live mode (real execution — requires LAZTRADES_MODE=live in .env)
npm start
```

### Environment Variables

See `.env.example` for full configuration. Minimum required:

```
BASE_RPC_URL=https://mainnet.base.org
SUPABASE_URL=your-project.supabase.co
SUPABASE_KEY=your-service-key
ERC8004_CONTRACT=0x03F1014F2CB30E8c8b3C99a38cEe6E8Cd1BDA37
AGENT_TOKEN_ID=29998
```

---

## Regulatory Notice

LazTrades manages a **community treasury**, not individual funds. All strategies are determined by community vote and executed transparently on-chain.

**This is not financial advice. NFA. DYOR.**

Lazarus redeems community losses through yield, not promises.

---

## Links

- 🌐 **Redemption Arc:** [redemptionarc.wtf](https://redemptionarc.wtf)
- 🐦 **Lazarus on X:** [@LazarusRedeems](https://twitter.com/LazarusRedeems)
- 🪙 **ERC-8004 Token #29,998:** [View on Basescan](https://basescan.org/token/0x03F1014F2CB30E8c8b3C99a38cEe6E8Cd1BDA37?a=29998)
- 🏗️ **Built for:** [Lablab.ai Hackathon](https://lablab.ai)

---

*Lazarus survived 2022. Now he builds the second chance he never got.*
