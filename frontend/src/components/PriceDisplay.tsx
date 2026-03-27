"use client";

import { usePool } from "@/hooks/usePool";
import { formatUnits } from "viem";

export function PriceDisplay() {
  const { rbtcPrice } = usePool();

  const price = rbtcPrice ? Number(formatUnits(rbtcPrice, 18)).toFixed(2) : "—";

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-gray-400">RBTC/USD</span>
      <span className="font-mono text-lg font-semibold text-white">${price}</span>
    </div>
  );
}
