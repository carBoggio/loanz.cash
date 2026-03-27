import { WalletClient, PublicClient } from "viem";
import { config } from "../config";
import { logger } from "../logger";
import { retryWithBackoff } from "./retry";

/**
 * Harvests Tropykus yield on RSK when accumulated above threshold.
 */
export async function executeHarvest(
  rskWallet: WalletClient,
  rskPublic: PublicClient
): Promise<void> {
  try {
    logger.info("Executing yield harvest on RSK...");

    await retryWithBackoff(async () => {
      const { request } = await rskPublic.simulateContract({
        address: config.rsk.collateralManager as `0x${string}`,
        abi: [
          {
            name: "harvestYield",
            type: "function",
            stateMutability: "nonpayable",
            inputs: [],
            outputs: [],
          },
        ],
        functionName: "harvestYield",
        account: rskWallet.account!,
      });

      const hash = await rskWallet.writeContract(request);
      logger.info("Harvest TX sent", { hash });

      const receipt = await rskPublic.waitForTransactionReceipt({ hash });
      logger.info("Harvest confirmed", { status: receipt.status });
    }, 3);
  } catch (err) {
    logger.error("Harvest failed", { error: (err as Error).message });
  }
}
