export interface PoolStats {
  totalAvailable: bigint;
  totalLent: bigint;
  totalDeposited: bigint;
  utilizationRate: number;
}

export interface TreasuryStats {
  cTokensTreasury: bigint;
  rbtcPrice: bigint;
  treasuryValueUsd: string;
}
