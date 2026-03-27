import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bsc, rootstock } from "viem/chains";
import { config } from "./config";
import { logger } from "./logger";
import { runPriceMonitor } from "./monitors/PriceMonitor";
import { runLoanMonitor } from "./monitors/LoanMonitor";
import { runVenusMonitor } from "./monitors/VenusMonitor";
import { runYieldMonitor } from "./monitors/YieldMonitor";
import { executeLiquidations } from "./actions/LiquidationAction";
import { executeHarvest } from "./actions/HarvestAction";
import { executeTimeoutCancellations } from "./actions/TimeoutAction";
import { executeBridgeGains } from "./actions/BridgeGainsAction";

// ─────────────────────────────────────────────────────────────────────────────
// Client setup
// ─────────────────────────────────────────────────────────────────────────────

const account = privateKeyToAccount(config.keeper.privateKey);

const rskPublic = createPublicClient({
  chain: rootstock,
  transport: http(config.rsk.rpc),
});

const bscPublic = createPublicClient({
  chain: bsc,
  transport: http(config.bsc.rpc),
});

const rskWallet = createWalletClient({
  account,
  chain: rootstock,
  transport: http(config.rsk.rpc),
});

const bscWallet = createWalletClient({
  account,
  chain: bsc,
  transport: http(config.bsc.rpc),
});

// ─────────────────────────────────────────────────────────────────────────────
// Tick tracking
// ─────────────────────────────────────────────────────────────────────────────

let lastVenusCheck = 0;
let lastYieldCheck = 0;
let lastBridgeGains = 0;
let tickCount = 0;

// ─────────────────────────────────────────────────────────────────────────────
// Main tick
// ─────────────────────────────────────────────────────────────────────────────

async function tick(): Promise<void> {
  tickCount++;
  const now = Date.now();
  logger.info(`═══ Tick #${tickCount} ═══`);

  try {
    // TICK 1 — Price check (every tick)
    await runPriceMonitor(rskPublic, bscPublic);

    // TICK 2 — Loan monitor (every tick)
    const alerts = await runLoanMonitor(rskPublic);
    if (alerts.length > 0) {
      await executeLiquidations(alerts, rskWallet, bscWallet, rskPublic, bscPublic);
    }

    // Check for timed-out pending loans
    await executeTimeoutCancellations(bscWallet, bscPublic);

    // TICK 3 — Venus monitor (every 5 minutes)
    if (now - lastVenusCheck >= config.intervals.venusCheck) {
      await runVenusMonitor(bscPublic);
      lastVenusCheck = now;
    }

    // TICK 4 — Yield monitor (every 24 hours)
    if (now - lastYieldCheck >= config.intervals.yieldCheck) {
      const yieldStatus = await runYieldMonitor(rskPublic);
      if (yieldStatus.shouldHarvest) {
        await executeHarvest(rskWallet, rskPublic);
      }
      lastYieldCheck = now;
    }

    // TICK 5 — Bridge gains (every 7 days)
    if (now - lastBridgeGains >= config.intervals.bridgeGains) {
      await executeBridgeGains(bscWallet, bscPublic);
      lastBridgeGains = now;
    }
  } catch (err) {
    logger.error("Tick failed", { error: (err as Error).message });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  logger.info("╔══════════════════════════════════════════════════════════╗");
  logger.info("║          SatoshiLoan Keeper Bot — Starting               ║");
  logger.info("╚══════════════════════════════════════════════════════════╝");
  logger.info(`  Keeper:     ${account.address}`);
  logger.info(`  RSK RPC:    ${config.rsk.rpc}`);
  logger.info(`  BSC RPC:    ${config.bsc.rpc}`);
  logger.info(`  Interval:   ${config.intervals.tick / 1000}s`);

  // Run first tick immediately
  await tick();

  // Schedule recurring ticks
  setInterval(async () => {
    try {
      await tick();
    } catch (err) {
      logger.error("Fatal tick error", { error: (err as Error).message });
      // Never crash — just log and continue
    }
  }, config.intervals.tick);
}

main().catch((err) => {
  logger.error("Keeper startup failed", { error: err.message });
  process.exit(1);
});
