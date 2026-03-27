import { ethers, network } from "hardhat";

/**
 * @title  setup-layerzero.ts
 * @notice Sets LayerZero peers between CollateralManager (RSK) and DispatchContract (BSC).
 *         Run this script twice — once on each chain.
 *
 * Usage:
 *   RSK:  PEER_ADDRESS=<DispatchContract> PEER_CHAIN_ID=102 npx hardhat run scripts/setup-layerzero.ts --network rootstock
 *   BSC:  PEER_ADDRESS=<CollateralManager> PEER_CHAIN_ID=30  npx hardhat run scripts/setup-layerzero.ts --network bsc
 */

async function main() {
  const contractAddress = process.env.CONTRACT_ADDRESS;
  const peerAddress     = process.env.PEER_ADDRESS;
  const peerChainId     = parseInt(process.env.PEER_CHAIN_ID || "0");

  if (!contractAddress || !peerAddress || !peerChainId) {
    throw new Error(
      "Required env vars: CONTRACT_ADDRESS, PEER_ADDRESS, PEER_CHAIN_ID"
    );
  }

  const [signer] = await ethers.getSigners();
  console.log(`\nSetting LayerZero peer on ${network.name}`);
  console.log(`  Signer:      ${signer.address}`);
  console.log(`  Contract:    ${contractAddress}`);
  console.log(`  Peer:        ${peerAddress}`);
  console.log(`  Peer EID:    ${peerChainId}`);

  // Get contract instance (works for both CollateralManager and DispatchContract — both are OApps)
  const contract = await ethers.getContractAt(
    ["function setPeer(uint32 _eid, bytes32 _peer) external"],
    contractAddress,
    signer
  );

  const peerBytes32 = ethers.zeroPadValue(peerAddress, 32);
  const tx = await contract.setPeer(peerChainId, peerBytes32);
  await tx.wait();

  console.log(`  ✓ Peer set: ${peerAddress} → EID ${peerChainId}`);
  console.log(`  TX: ${tx.hash}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
