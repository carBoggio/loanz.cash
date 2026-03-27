import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// Deploy ZKPassportVerifier on Rootstock
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  const networkName = network.name;
  const [deployer] = await ethers.getSigners();

  console.log(`\nDeploying ZKPassportVerifier on ${networkName}`);
  console.log(`  Deployer: ${deployer.address}`);

  // Verifier key address (ZK proof verifier contract)
  const verifierKey = process.env.ZK_VERIFIER_KEY;
  if (!verifierKey) {
    throw new Error("ZK_VERIFIER_KEY environment variable not set");
  }

  // Deploy
  const Factory = await ethers.getContractFactory("ZKPassportVerifier");
  const verifier = await Factory.deploy(verifierKey);
  await verifier.waitForDeployment();
  const addr = await verifier.getAddress();

  console.log(`  ZKPassportVerifier deployed: ${addr}`);

  // Persist deployment
  const isTestnet = networkName.includes("Testnet") || networkName.includes("testnet");
  const deployFile = path.resolve(
    __dirname,
    "../../deployments",
    isTestnet ? "rootstock-testnet.json" : "rootstock-mainnet.json"
  );

  let deployments: Record<string, unknown> = {};
  if (fs.existsSync(deployFile)) {
    deployments = JSON.parse(fs.readFileSync(deployFile, "utf8"));
  }

  deployments.ZKPassportVerifier = {
    address: addr,
    verifierKey,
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
