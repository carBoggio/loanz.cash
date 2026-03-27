import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * @title  deploy-all.ts
 * @notice Master deployment orchestrator for SatoshiLoan protocol.
 *         Deploys all contracts across RSK and BSC in the correct order,
 *         then wires them together via LayerZero peers and setters.
 *
 * DEPLOY ORDER:
 *   1. Deploy ZKPassportVerifier on RSK
 *   2. Deploy CollateralManager on RSK
 *   3. Deploy USDCPool on BSC
 *   4. Deploy DispatchContract on BSC
 *   5. setPeer: CollateralManager → DispatchContract
 *   6. setPeer: DispatchContract → CollateralManager
 *   7. setDispatchContract on USDCPool
 *   8. Fund CollateralManager with initial RBTC reserve
 *   9. Fund reserves with initial BTCB on BSC
 *  10. Run smoke test
 *
 * NOTE: This script assumes you run it with two separate Hardhat network configs
 *       (RSK and BSC). In practice, each step may need to be run separately
 *       targeting the appropriate network. This script serves as the reference
 *       for the correct deployment sequence.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

interface DeployConfig {
  // RSK
  rskLzEndpoint: string;
  tropykus: string;
  chainlinkRBTCUSD: string;
  zkVerifierKey: string;
  // BSC
  bscLzEndpoint: string;
  usdcBSC: string;
  vUSDC: string;
  venusComptroller: string;
  stargateRouter: string;
  oneinchRouter: string;
  // Common
  keeperAddress: string;
  rskChainId: number;
  bscChainId: number;
  initialRBTCReserve: string; // in ether
}

function loadConfig(): DeployConfig {
  return {
    rskLzEndpoint:     process.env.RSK_LZ_ENDPOINT || "0x1a44076050125825900e736c501f859c50fE728c",
    tropykus:          process.env.TROPYKUS_ADDRESS || "",
    chainlinkRBTCUSD:  process.env.CHAINLINK_RBTCUSD_ADDRESS || "",
    zkVerifierKey:     process.env.ZK_VERIFIER_KEY || "",
    bscLzEndpoint:     process.env.BSC_LZ_ENDPOINT || "0x1a44076050125825900e736c501f859c50fE728c",
    usdcBSC:           process.env.USDC_ADDRESS_BSC || "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    vUSDC:             process.env.VUSDC_ADDRESS_BSC || "0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8",
    venusComptroller:  process.env.VENUS_COMPTROLLER || "0xfD36E2c2a6789Db23113685031d7F16329158384",
    stargateRouter:    process.env.STARGATE_ROUTER || "0xB0D502E938ed5f4df2E681fE6E419ff29631d62b",
    oneinchRouter:     process.env.ONEINCH_ROUTER || "0x111111125421cA6dc452d289314280a0f8842A65",
    keeperAddress:     process.env.KEEPER_ADDRESS || "",
    rskChainId:        parseInt(process.env.LZ_RSK_CHAIN_ID || "30"),
    bscChainId:        parseInt(process.env.LZ_BSC_CHAIN_ID || "102"),
    initialRBTCReserve: process.env.INITIAL_RBTC_RESERVE || "0.5",
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function saveDeployment(file: string, contractName: string, data: Record<string, unknown>) {
  const filePath = path.resolve(__dirname, "../deployments", file);
  let deployments: Record<string, unknown> = {};
  if (fs.existsSync(filePath)) {
    deployments = JSON.parse(fs.readFileSync(filePath, "utf8"));
  }
  deployments[contractName] = data;
  fs.writeFileSync(filePath, JSON.stringify(deployments, null, 2));
}

function addressToBytes32(addr: string): string {
  return ethers.zeroPadValue(addr, 32);
}

// ─────────────────────────────────────────────────────────────────────────────
// Deploy steps
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  const config = loadConfig();
  const [deployer] = await ethers.getSigners();
  const networkName = network.name;

  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║       SatoshiLoan — Full Protocol Deployment            ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`  Network:  ${networkName}`);
  console.log(`  Deployer: ${deployer.address}\n`);

  // Validate required config
  const required = ["tropykus", "chainlinkRBTCUSD", "zkVerifierKey", "keeperAddress"];
  for (const key of required) {
    if (!(config as Record<string, unknown>)[key]) {
      throw new Error(`Missing required config: ${key}`);
    }
  }

  // ── Step 1: Deploy ZKPassportVerifier (RSK) ──────────────────────────────
  console.log("Step 1/10: Deploying ZKPassportVerifier...");
  const ZKFactory = await ethers.getContractFactory("ZKPassportVerifier");
  const zkVerifier = await ZKFactory.deploy(config.zkVerifierKey);
  await zkVerifier.waitForDeployment();
  const zkAddr = await zkVerifier.getAddress();
  console.log(`  ✓ ZKPassportVerifier: ${zkAddr}`);

  // ── Step 2: Deploy CollateralManager (RSK) ───────────────────────────────
  console.log("Step 2/10: Deploying CollateralManager...");
  const CMFactory = await ethers.getContractFactory("CollateralManager");
  const cm = await CMFactory.deploy(
    config.rskLzEndpoint,
    deployer.address,           // delegate
    config.tropykus,
    config.chainlinkRBTCUSD,
    config.keeperAddress,
    config.bscChainId,
    ethers.ZeroAddress,         // usdcToken (set later)
    ethers.ZeroAddress          // openOceanRouter (set later)
  );
  await cm.waitForDeployment();
  const cmAddr = await cm.getAddress();
  console.log(`  ✓ CollateralManager: ${cmAddr}`);

  // ── Step 3: Deploy USDCPool (BSC) ────────────────────────────────────────
  console.log("Step 3/10: Deploying USDCPool...");
  const PoolFactory = await ethers.getContractFactory("USDCPool");
  const pool = await PoolFactory.deploy(config.usdcBSC, config.vUSDC);
  await pool.waitForDeployment();
  const poolAddr = await pool.getAddress();
  console.log(`  ✓ USDCPool: ${poolAddr}`);

  // ── Step 4: Deploy DispatchContract (BSC) ────────────────────────────────
  console.log("Step 4/10: Deploying DispatchContract...");
  console.log("  ⚠ DispatchContract deployment — ensure you are on BSC network");
  // NOTE: DispatchContract deployment would go here when the contract is ready
  // const DispatchFactory = await ethers.getContractFactory("DispatchContract");
  // const dispatch = await DispatchFactory.deploy(...);
  const dispatchAddr = process.env.DISPATCH_CONTRACT_BSC || "0x0000000000000000000000000000000000000000";
  console.log(`  ✓ DispatchContract: ${dispatchAddr} (set from env or deploy)`);

  // ── Step 5: setPeer CollateralManager → DispatchContract ─────────────────
  console.log("Step 5/10: Setting LayerZero peers...");
  if (dispatchAddr !== ethers.ZeroAddress) {
    const tx5 = await cm.setPeer(config.bscChainId, addressToBytes32(dispatchAddr));
    await tx5.wait();
    console.log(`  ✓ CollateralManager peer → DispatchContract (BSC EID ${config.bscChainId})`);
  } else {
    console.log("  ⚠ Skipped — no DispatchContract address");
  }

  // ── Step 6: setPeer DispatchContract → CollateralManager ─────────────────
  console.log("Step 6/10: Setting reverse peer...");
  console.log("  ⚠ Must be run on BSC network targeting DispatchContract");

  // ── Step 7: setDispatchContract on USDCPool ──────────────────────────────
  console.log("Step 7/10: Wiring USDCPool → DispatchContract...");
  if (dispatchAddr !== ethers.ZeroAddress) {
    const tx7 = await pool.setDispatchContract(dispatchAddr);
    await tx7.wait();
    console.log(`  ✓ USDCPool.dispatchContract = ${dispatchAddr}`);
  } else {
    console.log("  ⚠ Skipped — no DispatchContract address");
  }

  // ── Step 8: Fund CollateralManager with RBTC ─────────────────────────────
  console.log("Step 8/10: Funding CollateralManager...");
  const reserveAmount = ethers.parseEther(config.initialRBTCReserve);
  const tx8 = await deployer.sendTransaction({ to: cmAddr, value: reserveAmount });
  await tx8.wait();
  console.log(`  ✓ Funded ${config.initialRBTCReserve} RBTC`);

  // ── Step 9: Fund BTCB reserves on BSC ────────────────────────────────────
  console.log("Step 9/10: BTCB reserve funding...");
  console.log("  ⚠ Must be done manually on BSC network");

  // ── Step 10: Smoke test ──────────────────────────────────────────────────
  console.log("Step 10/10: Smoke test...");
  console.log("  ⚠ Run: npx hardhat run scripts/smoke-test.ts --network <testnet>\n");

  // ── Save deployments ─────────────────────────────────────────────────────
  const isTestnet = networkName.includes("Testnet") || networkName.includes("testnet");
  const rskFile = isTestnet ? "rootstock-testnet.json" : "rootstock-mainnet.json";
  const bscFile = isTestnet ? "bsc-testnet.json" : "bsc-mainnet.json";

  saveDeployment(rskFile, "ZKPassportVerifier", { address: zkAddr, deployedAt: new Date().toISOString() });
  saveDeployment(rskFile, "CollateralManager",  { address: cmAddr, deployedAt: new Date().toISOString() });
  saveDeployment(bscFile, "USDCPool",           { address: poolAddr, deployedAt: new Date().toISOString() });

  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║                   Deployment Summary                     ║");
  console.log("╠══════════════════════════════════════════════════════════╣");
  console.log(`║  ZKPassportVerifier: ${zkAddr}`);
  console.log(`║  CollateralManager:  ${cmAddr}`);
  console.log(`║  USDCPool:           ${poolAddr}`);
  console.log(`║  DispatchContract:   ${dispatchAddr}`);
  console.log("╚══════════════════════════════════════════════════════════╝");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
