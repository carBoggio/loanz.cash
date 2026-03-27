import { PublicClient } from "viem";
import { config, CHAINLINK_ABI } from "../config";
import { logger } from "../logger";

export interface PriceData {
  rbtcUsd: bigint;   // 18 decimals
  btcbUsd: bigint;   // 18 decimals
  timestamp: number;
}

let latestPrices: PriceData | null = null;

export function getLatestPrices(): PriceData | null {
  return latestPrices;
}

async function fetchPrice(
  client: PublicClient,
  feedAddress: `0x${string}`
): Promise<bigint> {
  const result = await client.readContract({
    address: feedAddress,
    abi: [
      {
        name: "latestRoundData",
        type: "function",
        stateMutability: "view",
        inputs: [],
        outputs: [
          { name: "roundId", type: "uint80" },
          { name: "answer", type: "int256" },
          { name: "startedAt", type: "uint256" },
          { name: "updatedAt", type: "uint256" },
          { name: "answeredInRound", type: "uint80" },
        ],
      },
    ],
    functionName: "latestRoundData",
  });

  const answer = result[1] as bigint;
  if (answer <= 0n) throw new Error("Invalid price from Chainlink");

  // Normalize to 18 decimals (Chainlink uses 8)
  return answer * 10n ** 10n;
}

export async function runPriceMonitor(
  rskClient: PublicClient,
  bscClient: PublicClient
): Promise<void> {
  try {
    const rbtcUsd = await fetchPrice(
      rskClient,
      config.rsk.chainlinkRBTC as `0x${string}`
    );

    let btcbUsd = 0n;
    try {
      btcbUsd = await fetchPrice(
        bscClient,
        config.bsc.chainlinkBTCB as `0x${string}`
      );
    } catch {
      logger.warn("Failed to fetch BTCB price — using RBTC price as fallback");
      btcbUsd = rbtcUsd;
    }

    latestPrices = {
      rbtcUsd,
      btcbUsd,
      timestamp: Date.now(),
    };

    logger.info("Price update", {
      rbtcUsd: (Number(rbtcUsd) / 1e18).toFixed(2),
      btcbUsd: (Number(btcbUsd) / 1e18).toFixed(2),
    });
  } catch (err) {
    logger.error("PriceMonitor failed", { error: (err as Error).message });
  }
}
