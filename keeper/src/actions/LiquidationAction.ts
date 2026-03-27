import { WalletClient, PublicClient } from "viem";
import { config } from "../config";
import { logger } from "../logger";
import { LoanAlert } from "../monitors/LoanMonitor";
import { retryWithBackoff } from "./retry";

/**
 * Executes liquidations on both RSK (CollateralManager) and BSC (DispatchContract).
 */
export async function executeLiquidations(
  alerts: LoanAlert[],
  rskWallet: WalletClient,
  bscWallet: WalletClient,
  rskPublic: PublicClient,
  bscPublic: PublicClient
): Promise<void> {
  for (const alert of alerts) {
    try {
      logger.info("Executing liquidation", {
        user: alert.user,
        reason: alert.reason,
      });

      // Liquidate on RSK (CollateralManager)
      await retryWithBackoff(async () => {
        const { request } = await rskPublic.simulateContract({
          address: config.rsk.collateralManager as `0x${string}`,
          abi: [
            {
              name: "checkLiquidation",
              type: "function",
              stateMutability: "nonpayable",
              inputs: [{ name: "user", type: "address" }],
              outputs: [],
            },
          ],
          functionName: "checkLiquidation",
          args: [alert.user],
          account: rskWallet.account!,
        });

        const hash = await rskWallet.writeContract(request);
        logger.info("RSK liquidation TX sent", { user: alert.user, hash });

        const receipt = await rskPublic.waitForTransactionReceipt({ hash });
        logger.info("RSK liquidation confirmed", {
          user: alert.user,
          status: receipt.status,
        });
      }, 3);

      // Also trigger on BSC if needed
      await retryWithBackoff(async () => {
        const { request } = await bscPublic.simulateContract({
          address: config.bsc.dispatchContract as `0x${string}`,
          abi: [
            {
              name: "checkAndLiquidate",
              type: "function",
              stateMutability: "nonpayable",
              inputs: [{ name: "user", type: "address" }],
              outputs: [],
            },
          ],
          functionName: "checkAndLiquidate",
          args: [alert.user],
          account: bscWallet.account!,
        });

        const hash = await bscWallet.writeContract(request);
        logger.info("BSC liquidation TX sent", { user: alert.user, hash });
      }, 3);
    } catch (err) {
      logger.error("Liquidation failed", {
        user: alert.user,
        error: (err as Error).message,
      });
    }
  }
}
