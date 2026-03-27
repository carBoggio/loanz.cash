import { PublicClient } from "viem";
import { config } from "../config";
import { logger } from "../logger";

export interface VenusHealth {
  healthFactor: number;
  isAlert: boolean;
  isCritical: boolean;
}

/**
 * Monitors the BTCB collateral position health in Venus on BSC.
 * This is a simplified monitor — in production you'd query the Venus Comptroller
 * for the full account liquidity.
 */
export async function runVenusMonitor(
  bscClient: PublicClient
): Promise<VenusHealth | null> {
  try {
    // Query Venus Comptroller for account liquidity
    // getAccountLiquidity returns (error, liquidity, shortfall)
    const result = (await bscClient.readContract({
      address: "0xfD36E2c2a6789Db23113685031d7F16329158384" as `0x${string}`,
      abi: [
        {
          name: "getAccountLiquidity",
          type: "function",
          stateMutability: "view",
          inputs: [{ name: "account", type: "address" }],
          outputs: [
            { name: "error", type: "uint256" },
            { name: "liquidity", type: "uint256" },
            { name: "shortfall", type: "uint256" },
          ],
        },
      ],
      functionName: "getAccountLiquidity",
      args: [config.bsc.dispatchContract as `0x${string}`],
    })) as [bigint, bigint, bigint];

    const [error, liquidity, shortfall] = result;

    if (error !== 0n) {
      logger.error("Venus Comptroller error", { errorCode: error.toString() });
      return null;
    }

    // Calculate health factor approximation
    let healthFactor: number;
    if (shortfall > 0n) {
      healthFactor = 0;
    } else if (liquidity === 0n) {
      healthFactor = 999; // No position
    } else {
      // Simplified: liquidity > 0 means healthy
      healthFactor = Number(liquidity) / 1e18 + 1;
    }

    const health: VenusHealth = {
      healthFactor,
      isAlert: healthFactor < config.thresholds.venusHealthAlert,
      isCritical: healthFactor < config.thresholds.venusHealthCritical,
    };

    if (health.isCritical) {
      logger.error("VENUS CRITICAL — health factor below threshold", {
        healthFactor: health.healthFactor.toFixed(4),
      });
    } else if (health.isAlert) {
      logger.warn("Venus health alert", {
        healthFactor: health.healthFactor.toFixed(4),
      });
    } else {
      logger.info("Venus health OK", {
        healthFactor: health.healthFactor.toFixed(4),
      });
    }

    return health;
  } catch (err) {
    logger.error("VenusMonitor failed", { error: (err as Error).message });
    return null;
  }
}
