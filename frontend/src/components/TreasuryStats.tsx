"use client";

import { usePool } from "@/hooks/usePool";

export function TreasuryStats() {
  const { treasuryValue } = usePool();

  const value = treasuryValue ? treasuryValue.toString() : "—";

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-800/50 p-6">
      <h3 className="mb-4 text-lg font-semibold text-white">Treasury</h3>
      <div className="text-sm">
        <div className="flex justify-between">
          <span className="text-gray-400">cTokens in Treasury</span>
          <span className="text-white">{value}</span>
        </div>
      </div>
    </div>
  );
}
