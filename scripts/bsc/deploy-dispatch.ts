import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// Network configuration
// ─────────────────────────────────────────────────────────────────────────────

interface NetworkConfig {
  lzEndpoint: string;
  usdc: string;
  rskChainId: number;
}

const NETWORK_CONFIG: Record<string, NetworkConfig> = {
  bsc: {
    lzEndpoint: "0x1a44076050125825900e736c501f859c50fE728c",
    usdc:       "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    rskChainId: 30,
  },
  bscTestnet: {
    lzEndpoint: "0x1a44076050125825900e736c501f859c50fE728c",
    usdc:       process.env.USDC_ADDRESS_BSC_TESTNET || "",
    rskChainId: 30,
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Deploy
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  const networkName = network.name;
  const cfg = NETWORK_CONFIG[networkName];
  if (!cfg) {
    throw new Error(`Unsupported network: ${networkName}. Use 'bsc' or 'bscTestnet'.`);
  }

  const [deployer] = await ethers.getSigners();
  console.log(`\nDeploying DispatchContract on ${networkName}`);
  console.log(`  Deployer: ${deployer.address}`);

  // Required env vars
  const usdcPoolAddr  = process.env.USDC_POOL_ADDRESS;
  const keeperAddr    = process.env.KEEPER_ADDRESS;
  const treasuryAddr  = process.env.TREASURY_ADDRESS;

  if (!usdcPoolAddr || !keeperAddr || !treasuryAddr) {
    throw new Error("Missing USDC_POOL_ADDRESS, KEEPER_ADDRESS, or TREASURY_ADDRESS");
  }

  // Deploy
  const Factory = await ethers.getContractFactory("DispatchContract");
  const dispatch = await Factory.deploy(
    cfg.lzEndpoint,
    deployer.address,
    cfg.usdc,
    usdcPoolAddr,
    keeperAddr,
    cfg.rskChainId,
    treasuryAddr
  );
  await dispatch.waitForDeployment();
  const addr = await dispatch.getAddress();

  console.log(`  DispatchContract deployed: ${addr}`);

  // Set peer (CollateralManager on RSK)
  const cmAddr = process.env.COLLATERAL_MANAGER_ADDRESS;
  if (cmAddr) {
    const peerBytes32 = ethers.zeroPadValue(cmAddr, 32);
    const tx = await dispatch.setPeer(cfg.rskChainId, peerBytes32);
    await tx.wait();
    console.log(`  Peer set: CollateralManager (RSK EID ${cfg.rskChainId})`);
  }

  // Persist deployment
  const deployFile = path.resolve(
    __dirname,
    "../../deployments",
    `bsc-${networkName === "bsc" ? "mainnet" : "testnet"}.json`
  );
  let deployments: Record<string, unknown> = {};
  if (fs.existsSync(deployFile)) {
    deployments = JSON.parse(fs.readFileSync(deployFile, "utf8"));
  }
  deployments.DispatchContract = {
    address: addr,
    deployer: deployer.address,
    usdcPool: usdcPoolAddr,
    keeper: keeperAddr,
    treasury: treasuryAddr,
    deployedAt: new Date().toISOString(),
    network: networkName,
  };
  fs.writeFileSync(deployFile, JSON.stringify(deployments, null, 2));
  console.log(`  Saved to ${deployFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
