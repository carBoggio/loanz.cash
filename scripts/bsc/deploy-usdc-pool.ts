import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// Network configuration
// ─────────────────────────────────────────────────────────────────────────────

interface NetworkConfig {
  usdc: string;
  vUSDC: string;
}

const NETWORK_CONFIG: Record<string, NetworkConfig> = {
  bsc: {
    usdc:  "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    vUSDC: "0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8",
  },
  bscTestnet: {
    usdc:  process.env.USDC_ADDRESS_BSC_TESTNET || "",
    vUSDC: process.env.VUSDC_ADDRESS_BSC_TESTNET || "",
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
  console.log(`\nDeploying USDCPool on ${networkName}`);
  console.log(`  Deployer: ${deployer.address}`);

  // Validate addresses
  if (!cfg.usdc || !cfg.vUSDC) {
    throw new Error("Missing USDC or vUSDC address in config");
  }

  // Deploy
  const Factory = await ethers.getContractFactory("USDCPool");
  const pool = await Factory.deploy(cfg.usdc, cfg.vUSDC);
  await pool.waitForDeployment();
  const poolAddr = await pool.getAddress();

  console.log(`  USDCPool deployed: ${poolAddr}`);

  // Set dispatch contract if available
  const dispatchAddr = process.env.DISPATCH_CONTRACT_BSC;
  if (dispatchAddr) {
    const tx = await pool.setDispatchContract(dispatchAddr);
    await tx.wait();
    console.log(`  DispatchContract set: ${dispatchAddr}`);
  } else {
    console.log(`  ⚠ DISPATCH_CONTRACT_BSC not set — call setDispatchContract() manually`);
  }

  // Persist deployment
  const deployFile = path.resolve(__dirname, "../../deployments", `bsc-${networkName === "bsc" ? "mainnet" : "testnet"}.json`);
  let deployments: Record<string, unknown> = {};
  if (fs.existsSync(deployFile)) {
    deployments = JSON.parse(fs.readFileSync(deployFile, "utf8"));
  }
  deployments.USDCPool = {
    address: poolAddr,
    deployer: deployer.address,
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
