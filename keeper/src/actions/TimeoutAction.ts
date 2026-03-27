import { WalletClient, PublicClient } from "viem";
import { config } from "../config";
import { logger } from "../logger";
import { retryWithBackoff } from "./retry";

/**
 * Cancels PENDING loans that have exceeded the timeout on BSC.
 */
export async function executeTimeoutCancellations(
  bscWallet: WalletClient,
  bscPublic: PublicClient
): Promise<void> {
  try {
    logger.info("Checking for timed-out pending loans...");

    await retryWithBackoff(async () => {
      const { request } = await bscPublic.simulateContract({
        address: config.bsc.dispatchContract as `0x${string}`,
        abi: [
          {
            name: "cancelPendingTimeout",
            type: "function",
            stateMutability: "nonpayable",
            inputs: [],
            outputs: [],
          },
        ],
        functionName: "cancelPendingTimeout",
        account: bscWallet.account!,
      });

      const hash = await bscWallet.writeContract(request);
      logger.info("Timeout cancellation TX sent", { hash });

      const receipt = await bscPublic.waitForTransactionReceipt({ hash });
      logger.info("Timeout cancellation confirmed", { status: receipt.status });
    }, 3);
  } catch (err) {
    // This is expected to revert when there are no timed-out loans
    const msg = (err as Error).message;
    if (msg.includes("revert") || msg.includes("No timed")) {
      logger.debug("No timed-out loans to cancel");
    } else {
      logger.error("Timeout action failed", { error: msg });
    }
  }
}
