/**
 * deploy-collateral-manager.ts
 *
 * Deploys CollateralManager.sol on Rootstock (RSK) and:
 *   1. Deploys the contract with constructor args.
 *   2. Registers DispatchContract (BSC) as the LayerZero peer.
 *   3. Writes addresses to deployments/rootstock.json.
 *
 * Usage:
 *   npx hardhat run scripts/rootstock/deploy-collateral-manager.ts --network rootstock
 *   npx hardhat run scripts/rootstock/deploy-collateral-manager.ts --network rootstockTestnet
 *
 * Required env vars (see .env.example):
 *   PRIVATE_KEY, TROPYKUS_ADDRESS, CHAINLINK_RBTCUSD_ADDRESS,
 *   KEEPER_ADDRESS, DISPATCH_CONTRACT_BSC, LZ_ENDPOINT_RSK,
 *   OPEN_OCEAN_ROUTER, USDC_ADDRESS_RSK, LZ_BSC_CHAIN_ID
 */

import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// Network-specific defaults
// ─────────────────────────────────────────────────────────────────────────────

const NETWORK_CONFIG: Record<string, {
  lzEndpoint:    string;
  lzBscChainId:  number;
  tropykus:      string;
  chainlinkFeed: string;
}> = {
  rootstock: {
    // LayerZero V2 endpoint — same address on RSK mainnet
    lzEndpoint:    "0x1a44076050125825900e736c501f859c50fE728c",
    // LayerZero V2 chain ID for BSC mainnet
    lzBscChainId:  102,
    // Tropykus cRBTC pool on RSK mainnet (update when available)
    tropykus:      process.env.TROPYKUS_ADDRESS ?? "",
    // Chainlink RBTC/USD on RSK mainnet (update when available)
    chainlinkFeed: process.env.CHAINLINK_RBTCUSD_ADDRESS ?? "",
  },
  rootstockTestnet: {
    lzEndpoint:    "0x1a44076050125825900e736c501f859c50fE728c",
    lzBscChainId:  10102, // BSC testnet LZ chain ID
    tropykus:      process.env.TROPYKUS_ADDRESS ?? "",
    chainlinkFeed: process.env.CHAINLINK_RBTCUSD_ADDRESS ?? "",
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  const networkName = network.name;
  console.log(`\n📡 Deploying CollateralManager on: ${networkName}`);
  console.log("─".repeat(60));

  const [deployer] = await ethers.getSigners();
  console.log(`Deployer:    ${deployer.address}`);
  console.log(`Balance:     ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} RBTC`);

  // ── Resolve config ──────────────────────────────────────────────────────────
  const netCfg = NETWORK_CONFIG[networkName];
  if (!netCfg) {
    throw new Error(`No config for network: ${networkName}. Add it to NETWORK_CONFIG.`);
  }

  const lzEndpoint      = netCfg.lzEndpoint;
  const lzBscChainId    = netCfg.lzBscChainId;
  const tropykusAddr    = netCfg.tropykus      || requireEnv("TROPYKUS_ADDRESS");
  const chainlinkFeed   = netCfg.chainlinkFeed || requireEnv("CHAINLINK_RBTCUSD_ADDRESS");
  const keeperAddress   = requireEnv("KEEPER_ADDRESS");
  const dispatchBSC     = requireEnv("DISPATCH_CONTRACT_BSC");
  const openOceanRouter = process.env.OPEN_OCEAN_ROUTER ?? ethers.ZeroAddress;
  const usdcToken       = process.env.USDC_ADDRESS_RSK  ?? ethers.ZeroAddress;
  const delegate        = deployer.address; // or a multisig

  console.log("\nConstructor args:");
  console.log(`  LZ Endpoint:      ${lzEndpoint}`);
  console.log(`  Delegate:         ${delegate}`);
  console.log(`  Tropykus:         ${tropykusAddr}`);
  console.log(`  Chainlink feed:   ${chainlinkFeed}`);
  console.log(`  Keeper:           ${keeperAddress}`);
  console.log(`  BSC chain ID:     ${lzBscChainId}`);
  console.log(`  USDC token:       ${usdcToken}`);
  console.log(`  OpenOcean router: ${openOceanRouter}`);

  // ── Deploy ─────────────────────────────────────────────────────────────────
  console.log("\n⏳ Deploying…");
  const CMFactory = await ethers.getContractFactory("CollateralManager");
  const cm = await CMFactory.deploy(
    lzEndpoint,
    delegate,
    tropykusAddr,
    chainlinkFeed,
    keeperAddress,
    lzBscChainId,
    usdcToken,
    openOceanRouter,
  );
  await cm.waitForDeployment();

  const cmAddress = await cm.getAddress();
  console.log(`✅ CollateralManager deployed: ${cmAddress}`);

  // ── Set LayerZero peer (DispatchContract on BSC) ───────────────────────────
  console.log("\n⏳ Registering BSC peer…");
  const peerBytes32 = ethers.zeroPadValue(dispatchBSC, 32);
  const setPeerTx   = await cm.setPeer(lzBscChainId, peerBytes32);
  await setPeerTx.wait();
  console.log(`✅ Peer set: chain ${lzBscChainId} → ${dispatchBSC}`);

  // ── Persist deployment addresses ──────────────────────────────────────────
  const deploymentsDir  = path.join(__dirname, "../../deployments");
  const deploymentsFile = path.join(deploymentsDir, "rootstock.json");

  if (!fs.existsSync(deploymentsDir)) {
    fs.mkdirSync(deploymentsDir, { recursive: true });
  }

  const existing = fs.existsSync(deploymentsFile)
    ? JSON.parse(fs.readFileSync(deploymentsFile, "utf8"))
    : {};

  const updated = {
    ...existing,
    [networkName]: {
      collateralManager: cmAddress,
      tropykus:          tropykusAddr,
      chainlinkFeed:     chainlinkFeed,
      lzEndpoint:        lzEndpoint,
      dispatchContractBSC: dispatchBSC,
      openOceanRouter:   openOceanRouter,
      usdcToken:         usdcToken,
      keeper:            keeperAddress,
      lzBscChainId:      lzBscChainId,
      deployedAt:        new Date().toISOString(),
      deployer:          deployer.address,
    },
  };

  fs.writeFileSync(deploymentsFile, JSON.stringify(updated, null, 2));
  console.log(`\n📝 Addresses saved to: ${deploymentsFile}`);

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n" + "─".repeat(60));
  console.log("🎉 Deployment complete!");
  console.log(`   CollateralManager: ${cmAddress}`);
  console.log(`   Network:           ${networkName} (chainId ${(await ethers.provider.getNetwork()).chainId})`);
  console.log("─".repeat(60));
  console.log("\nNext steps:");
  console.log("  1. Fund CollateralManager with RBTC (reserve for loans + LZ fees).");
  console.log("  2. Set DispatchContract on BSC to point to:", cmAddress);
  console.log("  3. Configure the keeper bot with:", keeperAddress);
  console.log("  4. Verify on RSK explorer if supported.");
}

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val || val === "0x0000000000000000000000000000000000000000") {
    throw new Error(`Missing required env variable: ${key}`);
  }
  return val;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
