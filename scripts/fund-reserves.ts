import { ethers, network } from "hardhat";

/**
 * @title  fund-reserves.ts
 * @notice Funds the initial reserves for the SatoshiLoan protocol.
 *         - CollateralManager on RSK: RBTC for collateral + LZ fee reserve
 *         - BTCB reserve on BSC: for liquidation coverage
 *
 * Usage:
 *   RSK:  CONTRACT_ADDRESS=<CM> AMOUNT=1.0 npx hardhat run scripts/fund-reserves.ts --network rootstock
 *   BSC:  CONTRACT_ADDRESS=<reserve> AMOUNT=0.5 TOKEN=BTCB npx hardhat run scripts/fund-reserves.ts --network bsc
 */

const BTCB_ADDRESS = "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c"; // BSC mainnet

async function main() {
  const contractAddress = process.env.CONTRACT_ADDRESS;
  const amount          = process.env.AMOUNT || "0.5";
  const token           = process.env.TOKEN || "NATIVE";

  if (!contractAddress) {
    throw new Error("CONTRACT_ADDRESS env var required");
  }

  const [signer] = await ethers.getSigners();
  const networkName = network.name;

  console.log(`\nFunding reserves on ${networkName}`);
  console.log(`  Signer:   ${signer.address}`);
  console.log(`  Target:   ${contractAddress}`);
  console.log(`  Amount:   ${amount}`);
  console.log(`  Token:    ${token}`);

  if (token === "NATIVE") {
    // Send native currency (RBTC or BNB)
    const value = ethers.parseEther(amount);
    const balance = await ethers.provider.getBalance(signer.address);

    if (balance < value) {
      throw new Error(
        `Insufficient balance: have ${ethers.formatEther(balance)}, need ${amount}`
      );
    }

    const tx = await signer.sendTransaction({
      to: contractAddress,
      value,
    });
    await tx.wait();
    console.log(`  ✓ Sent ${amount} native tokens`);
    console.log(`  TX: ${tx.hash}`);
  } else if (token === "BTCB") {
    // Send BTCB to reserve address
    const btcbAddr = process.env.BTCB_ADDRESS || BTCB_ADDRESS;
    const btcb = await ethers.getContractAt(
      ["function transfer(address to, uint256 amount) external returns (bool)",
       "function balanceOf(address) external view returns (uint256)"],
      btcbAddr,
      signer
    );

    const value = ethers.parseEther(amount);
    const balance = await btcb.balanceOf(signer.address);

    if (balance < value) {
      throw new Error(
        `Insufficient BTCB: have ${ethers.formatEther(balance)}, need ${amount}`
      );
    }

    const tx = await btcb.transfer(contractAddress, value);
    await tx.wait();
    console.log(`  ✓ Sent ${amount} BTCB`);
    console.log(`  TX: ${tx.hash}`);
  } else {
    throw new Error(`Unknown token: ${token}. Use NATIVE or BTCB`);
  }

  // Verify new balance
  const newBalance = await ethers.provider.getBalance(contractAddress);
  console.log(`  New contract balance: ${ethers.formatEther(newBalance)} native\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
