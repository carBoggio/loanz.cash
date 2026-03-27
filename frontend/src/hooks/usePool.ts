"use client";

import { useReadContract } from "wagmi";
import { DISPATCH_CONTRACT_ADDRESS, DISPATCH_ABI, COLLATERAL_MANAGER_ADDRESS, COLLATERAL_MANAGER_ABI } from "@/lib/contracts";

export function usePool() {
  const { data: poolBalance } = useReadContract({
    address: DISPATCH_CONTRACT_ADDRESS,
    abi: DISPATCH_ABI,
    functionName: "getPoolBalance",
  });

  const { data: rbtcPrice } = useReadContract({
    address: COLLATERAL_MANAGER_ADDRESS,
    abi: COLLATERAL_MANAGER_ABI,
    functionName: "getPriceRBTC",
  });

  const { data: treasuryValue } = useReadContract({
    address: COLLATERAL_MANAGER_ADDRESS,
    abi: COLLATERAL_MANAGER_ABI,
    functionName: "getTreasuryValue",
  });

  return {
    poolBalance: poolBalance as bigint | undefined,
    rbtcPrice: rbtcPrice as bigint | undefined,
    treasuryValue: treasuryValue as bigint | undefined,
  };
}
