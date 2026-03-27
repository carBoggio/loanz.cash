import { PublicClient } from "viem";
import { config, COLLATERAL_MANAGER_ABI } from "../config";
import { logger } from "../logger";
import { getLatestPrices } from "./PriceMonitor";

interface ActiveLoan {
  user: `0x${string}`;
  usdcAmount: bigint;
  rbtcCollateral: bigint;
  status: number;
  deadline: bigint;
}

export interface LoanAlert {
  user: `0x${string}`;
  reason: "undercollateralized" | "expired";
}

export async function runLoanMonitor(
  rskClient: PublicClient
): Promise<LoanAlert[]> {
  const alerts: LoanAlert[] = [];

  try {
    // Get all active users from CollateralManager
    const activeUsers = (await rskClient.readContract({
      address: config.rsk.collateralManager as `0x${string}`,
      abi: [
        {
          name: "getActiveUsers",
          type: "function",
          stateMutability: "view",
          inputs: [],
          outputs: [{ name: "", type: "address[]" }],
        },
      ],
      functionName: "getActiveUsers",
    })) as `0x${string}`[];

    if (activeUsers.length === 0) {
      logger.debug("No active loans");
      return alerts;
    }

    const prices = getLatestPrices();
    if (!prices) {
      logger.warn("No price data available — skipping loan checks");
      return alerts;
    }

    const threshold = (await rskClient.readContract({
      address: config.rsk.collateralManager as `0x${string}`,
      abi: [
        {
          name: "LIQUIDATION_THRESHOLD",
          type: "function",
          stateMutability: "view",
          inputs: [],
          outputs: [{ name: "", type: "uint256" }],
        },
      ],
      functionName: "LIQUIDATION_THRESHOLD",
    })) as bigint;

    const now = BigInt(Math.floor(Date.now() / 1000));

    for (const user of activeUsers) {
      try {
        const loan = (await rskClient.readContract({
          address: config.rsk.collateralManager as `0x${string}`,
          abi: [
            {
              name: "getActiveLoan",
              type: "function",
              stateMutability: "view",
              inputs: [{ name: "user", type: "address" }],
              outputs: [
                {
                  name: "",
                  type: "tuple",
                  components: [
                    { name: "user", type: "address" },
                    { name: "usdcAmount", type: "uint256" },
                    { name: "rbtcCollateral", type: "uint256" },
                    { name: "cTokensLocked", type: "uint256" },
                    { name: "status", type: "uint8" },
                    { name: "openedAt", type: "uint256" },
                    { name: "deadline", type: "uint256" },
                  ],
                },
              ],
            },
          ],
          functionName: "getActiveLoan",
          args: [user],
        })) as ActiveLoan;

        // Status 1 = ACTIVE
        if (loan.status !== 1) continue;

        // Check deadline
        if (now > loan.deadline) {
          logger.warn("Loan expired", { user, deadline: loan.deadline.toString() });
          alerts.push({ user, reason: "expired" });
          continue;
        }

        // Check collateral ratio
        // ratio = (rbtcCollateral * rbtcPrice * 100) / (usdcAmount * 1e30)
        const collateralValue = loan.rbtcCollateral * prices.rbtcUsd;
        const debtValue = loan.usdcAmount * 10n ** 30n;
        const ratio = (collateralValue * 100n) / debtValue;

        if (ratio < threshold) {
          logger.warn("Loan undercollateralized", {
            user,
            ratio: ratio.toString(),
            threshold: threshold.toString(),
          });
          alerts.push({ user, reason: "undercollateralized" });
        }
      } catch (err) {
        logger.error("Failed to check loan", {
          user,
          error: (err as Error).message,
        });
      }
    }

    logger.info("Loan monitor complete", {
      activeLoans: activeUsers.length,
      alerts: alerts.length,
    });
  } catch (err) {
    logger.error("LoanMonitor failed", { error: (err as Error).message });
  }

  return alerts;
}
