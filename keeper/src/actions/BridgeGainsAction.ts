import { WalletClient, PublicClient } from "viem";
import { config } from "../config";
import { logger } from "../logger";
import { retryWithBackoff } from "./retry";

/**
 * Bridges accumulated protocol fee gains from BSC to RSK via Stargate.
 * Only triggers when accumulated fees exceed threshold ($100 USDC default).
 */
export async function executeBridgeGains(
  bscWallet: WalletClient,
  bscPublic: PublicClient
): Promise<void> {
  try {
    // Check accumulated fees
    // In a real implementation, we'd query the DispatchContract for pending fees
    const thresholdUsdc = BigInt(config.thresholds.bridgeGains) * 10n ** 6n;

    logger.info("Checking bridge gains threshold", {
      thresholdUsdc: config.thresholds.bridgeGains,
    });

    await retryWithBackoff(async () => {
      const { request } = await bscPublic.simulateContract({
        address: config.bsc.dispatchContract as `0x${string}`,
        abi: [
          {
            name: "bridgeGainsToRSK",
            type: "function",
            stateMutability: "nonpayable",
            inputs: [{ name: "usdcAmount", type: "uint256" }],
            outputs: [],
          },
        ],
        functionName: "bridgeGainsToRSK",
        args: [thresholdUsdc],
        account: bscWallet.account!,
      });

      const hash = await bscWallet.writeContract(request);
      logger.info("Bridge gains TX sent", { hash, amount: thresholdUsdc.toString() });

      const receipt = await bscPublic.waitForTransactionReceipt({ hash });
      logger.info("Bridge gains confirmed", { status: receipt.status });
    }, 3);
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes("revert") || msg.includes("Insufficient")) {
      logger.debug("Not enough fees to bridge");
    } else {
      logger.error("BridgeGains failed", { error: msg });
    }
  }
}
