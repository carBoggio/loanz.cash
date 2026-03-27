import dotenv from "dotenv";
dotenv.config();

// ─────────────────────────────────────────────────────────────────────────────
// ABI fragments (minimal — only functions the keeper calls or reads)
// ─────────────────────────────────────────────────────────────────────────────

export const COLLATERAL_MANAGER_ABI = [
  "function harvestYield() external",
  "function checkLiquidation(address user) external",
  "function swapGainsToRBTC(uint256 usdcAmount, uint256 minRBTC, bytes calldata swapCalldata) external",
  "function getActiveLoan(address user) external view returns (tuple(address user, uint256 usdcAmount, uint256 rbtcCollateral, uint256 cTokensLocked, uint8 status, uint256 openedAt, uint256 deadline))",
  "function getActiveUsers() external view returns (address[])",
  "function getPriceRBTC() external view returns (uint256)",
  "function getTreasuryValue() external view returns (uint256)",
  "function capitalEnTropykus() external view returns (uint256)",
  "function cTokensTreasury() external view returns (uint256)",
  "function LIQUIDATION_THRESHOLD() external view returns (uint256)",
] as const;

export const DISPATCH_CONTRACT_ABI = [
  "function checkAndLiquidate(address user) external",
  "function cancelPendingTimeout() external",
  "function bridgeGainsToRSK(uint256 usdcAmount) external",
  "function getLoan(address user) external view returns (tuple(address user, uint256 usdcDeposited, uint256 usdcBorrowed, uint256 rbtcInsurance, uint8 status, uint256 openedAt, uint256 deadline, uint256 interestRate))",
  "function PENDING_TIMEOUT() external view returns (uint256)",
] as const;

export const CHAINLINK_ABI = [
  "function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80)",
  "function decimals() external view returns (uint8)",
] as const;

export const TROPYKUS_ABI = [
  "function balanceOfUnderlying(address owner) external returns (uint256)",
  "function exchangeRateStored() external view returns (uint256)",
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

function optionalEnv(key: string, fallback: string): string {
  return process.env[key] || fallback;
}

export const config = {
  bsc: {
    rpc: requireEnv("BSC_RPC_URL"),
    dispatchContract: requireEnv("DISPATCH_CONTRACT_ADDRESS"),
    usdcPool: requireEnv("USDC_POOL_ADDRESS"),
    chainlinkBTCB: optionalEnv("CHAINLINK_BTCB_ADDRESS", "0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf"),
  },
  rsk: {
    rpc: requireEnv("RSK_RPC_URL"),
    collateralManager: requireEnv("COLLATERAL_MANAGER_ADDRESS"),
    chainlinkRBTC: requireEnv("CHAINLINK_RBTC_ADDRESS"),
    tropykus: requireEnv("TROPYKUS_ADDRESS"),
  },
  keeper: {
    privateKey: requireEnv("KEEPER_PRIVATE_KEY") as `0x${string}`,
  },
  thresholds: {
    yieldHarvest: parseFloat(optionalEnv("YIELD_HARVEST_THRESHOLD", "0.001")),
    bridgeGains: parseFloat(optionalEnv("BRIDGE_GAINS_THRESHOLD", "100")),
    venusHealthAlert: parseFloat(optionalEnv("VENUS_HEALTH_ALERT_THRESHOLD", "1.2")),
    venusHealthCritical: parseFloat(optionalEnv("VENUS_HEALTH_CRITICAL_THRESHOLD", "1.05")),
  },
  intervals: {
    tick: parseInt(optionalEnv("TICK_INTERVAL", "60")) * 1000,
    venusCheck: parseInt(optionalEnv("VENUS_CHECK_INTERVAL", "300")) * 1000,
    yieldCheck: parseInt(optionalEnv("YIELD_CHECK_INTERVAL", "86400")) * 1000,
    bridgeGains: parseInt(optionalEnv("BRIDGE_GAINS_INTERVAL", "604800")) * 1000,
  },
} as const;
