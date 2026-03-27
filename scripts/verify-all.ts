import { run } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * @title  verify-all.ts
 * @notice Verifies all deployed contracts on their respective block explorers.
 *
 * Usage:
 *   RSK:  npx hardhat run scripts/verify-all.ts --network rootstock
 *   BSC:  npx hardhat run scripts/verify-all.ts --network bsc
 */

interface ContractVerification {
  name: string;
  address: string;
  constructorArguments: unknown[];
}

async function verifyContract(contract: ContractVerification) {
  console.log(`  Verifying ${contract.name} at ${contract.address}...`);
  try {
    await run("verify:verify", {
      address: contract.address,
      constructorArguments: contract.constructorArguments,
    });
    console.log(`  ✓ ${contract.name} verified`);
  } catch (e: unknown) {
    const msg = (e as Error).message || String(e);
    if (msg.includes("Already Verified") || msg.includes("already verified")) {
      console.log(`  ✓ ${contract.name} already verified`);
    } else {
      console.log(`  ✗ ${contract.name} verification failed: ${msg}`);
    }
  }
}

async function main() {
  // Load deployment files
  const deploymentsDir = path.resolve(__dirname, "../deployments");
  const files = fs.readdirSync(deploymentsDir).filter(f => f.endsWith(".json"));

  console.log("\nVerifying all deployed contracts...\n");

  for (const file of files) {
    const filePath = path.join(deploymentsDir, file);
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));

    console.log(`── ${file} ──`);

    for (const [name, info] of Object.entries(data)) {
      if (typeof info === "object" && info !== null && "address" in info) {
        const contract = info as { address: string; constructorArguments?: unknown[] };
        await verifyContract({
          name,
          address: contract.address,
          constructorArguments: contract.constructorArguments || [],
        });
      }
    }
    console.log();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
