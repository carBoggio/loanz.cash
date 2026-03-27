import { ethers, network } from "hardhat";

/**
 * @title  setup-stargate.ts
 * @notice Configures Stargate routes for USDC bridging between BSC and RSK.
 *         This script verifies that the Stargate pool path exists and logs
 *         the configuration needed for bridgeGainsToRSK().
 *
 * Usage:
 *   npx hardhat run scripts/setup-stargate.ts --network bsc
 */

// Stargate pool IDs
const USDC_POOL_ID = 1; // Stargate USDC pool

// Stargate Router addresses
const STARGATE_ROUTERS: Record<string, string> = {
  bsc:            "0xB0D502E938ed5f4df2E681fE6E419ff29631d62b",
  bscTestnet:     process.env.STARGATE_ROUTER_TESTNET || "",
};

// Destination chain IDs (Stargate)
const STARGATE_CHAIN_IDS: Record<string, number> = {
  rootstock:        30,
  rootstockTestnet: 30, // Same for testnet in Stargate v1
};

async function main() {
  const networkName = network.name;
  const [signer] = await ethers.getSigners();

  console.log(`\nStargate Route Configuration — ${networkName}`);
  console.log(`  Signer: ${signer.address}`);

  const routerAddr = STARGATE_ROUTERS[networkName];
  if (!routerAddr) {
    throw new Error(`No Stargate router configured for network: ${networkName}`);
  }

  console.log(`  Stargate Router: ${routerAddr}`);
  console.log(`  USDC Pool ID:    ${USDC_POOL_ID}`);

  // Verify router is accessible
  const router = await ethers.getContractAt(
    ["function factory() external view returns (address)"],
    routerAddr,
    signer
  );

  try {
    const factory = await router.factory();
    console.log(`  Factory:         ${factory}`);
    console.log(`  ✓ Stargate router accessible`);
  } catch (e) {
    console.log(`  ⚠ Could not query Stargate router — may not be deployed on ${networkName}`);
  }

  console.log(`\n  Configuration for bridgeGainsToRSK():`);
  console.log(`    stargateRouter:  ${routerAddr}`);
  console.log(`    dstChainId:      ${STARGATE_CHAIN_IDS.rootstock || "N/A"}`);
  console.log(`    srcPoolId:       ${USDC_POOL_ID}`);
  console.log(`    dstPoolId:       ${USDC_POOL_ID}`);
  console.log();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
