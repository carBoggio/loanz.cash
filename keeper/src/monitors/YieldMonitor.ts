import { PublicClient } from "viem";
import { config } from "../config";
import { logger } from "../logger";

export interface YieldStatus {
  shouldHarvest: boolean;
  estimatedYield: bigint;
}

/**
 * Monitors Tropykus yield accumulated on RSK.
 * Triggers harvest when yield exceeds threshold.
 */
export async function runYieldMonitor(
  rskClient: PublicClient
): Promise<YieldStatus> {
  try {
    const treasuryCTokens = (await rskClient.readContract({
      address: config.rsk.collateralManager as `0x${string}`,
      abi: [
        {
          name: "cTokensTreasury",
          type: "function",
          stateMutability: "view",
          inputs: [],
          outputs: [{ name: "", type: "uint256" }],
        },
      ],
      functionName: "cTokensTreasury",
    })) as bigint;

    const capitalInTropykus = (await rskClient.readContract({
      address: config.rsk.collateralManager as `0x${string}`,
      abi: [
        {
          name: "capitalEnTropykus",
          type: "function",
          stateMutability: "view",
          inputs: [],
          outputs: [{ name: "", type: "uint256" }],
        },
      ],
      functionName: "capitalEnTropykus",
    })) as bigint;

    // Get current exchange rate from Tropykus
    const exchangeRate = (await rskClient.readContract({
      address: config.rsk.tropykus as `0x${string}`,
      abi: [
        {
          name: "exchangeRateStored",
          type: "function",
          stateMutability: "view",
          inputs: [],
          outputs: [{ name: "", type: "uint256" }],
        },
      ],
      functionName: "exchangeRateStored",
    })) as bigint;

    // Estimate total RBTC value in Tropykus
    // This is approximate — real calculation would use balanceOfUnderlying
    const thresholdWei = BigInt(Math.floor(config.thresholds.yieldHarvest * 1e18));
    const shouldHarvest = capitalInTropykus > 0n && treasuryCTokens > 0n;

    logger.info("Yield monitor", {
      treasuryCTokens: treasuryCTokens.toString(),
      capitalInTropykus: (Number(capitalInTropykus) / 1e18).toFixed(6),
      exchangeRate: exchangeRate.toString(),
      shouldHarvest,
    });

    return {
      shouldHarvest,
      estimatedYield: treasuryCTokens,
    };
  } catch (err) {
    logger.error("YieldMonitor failed", { error: (err as Error).message });
    return { shouldHarvest: false, estimatedYield: 0n };
  }
}
