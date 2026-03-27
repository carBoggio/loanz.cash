"use client";

import { usePool } from "@/hooks/usePool";
import { formatUnits } from "viem";

export function PoolStats() {
  const { poolBalance } = usePool();

  const available = poolBalance ? formatUnits(poolBalance, 6) : "—";

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-800/50 p-6">
      <h3 className="mb-4 text-lg font-semibold text-white">Pool Stats</h3>
      <div className="space-y-3 text-sm">
        <div className="flex justify-between">
          <span className="text-gray-400">Available Liquidity</span>
          <span className="text-white">{available} USDC</span>
        </div>
      </div>
    </div>
  );
}
