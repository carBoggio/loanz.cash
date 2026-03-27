import { ethers, network } from "hardhat";

/**
 * @title  smoke-test.ts
 * @notice End-to-end smoke test on testnet.
 *         Tests the full loan lifecycle: initLoan → ACTIVE → repay → REPAID.
 *
 * Usage:
 *   npx hardhat run scripts/smoke-test.ts --network bscTestnet
 *
 * Required env vars:
 *   DISPATCH_CONTRACT_BSC  — DispatchContract address on BSC testnet
 *   USDC_ADDRESS_BSC       — USDC address on BSC testnet
 *   TEST_USDC_AMOUNT       — USDC amount to test with (default: 100)
 */

const POLL_INTERVAL_MS = 10_000; // 10 seconds
const MAX_WAIT_MS      = 300_000; // 5 minutes

// Loan status enum matching DispatchContract
enum LoanStatus { PENDING, ACTIVE, REPAID, LIQUIDATED, CANCELLED }

async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  const dispatchAddr = process.env.DISPATCH_CONTRACT_BSC;
  const usdcAddr     = process.env.USDC_ADDRESS_BSC;
  const testAmount   = parseInt(process.env.TEST_USDC_AMOUNT || "100");

  if (!dispatchAddr || !usdcAddr) {
    throw new Error("Required: DISPATCH_CONTRACT_BSC, USDC_ADDRESS_BSC");
  }

  const [tester] = await ethers.getSigners();
  const usdcAmount = BigInt(testAmount) * 10n ** 6n;

  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║            SatoshiLoan — Smoke Test                      ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`  Network:    ${network.name}`);
  console.log(`  Tester:     ${tester.address}`);
  console.log(`  Dispatch:   ${dispatchAddr}`);
  console.log(`  USDC:       ${usdcAddr}`);
  console.log(`  Amount:     ${testAmount} USDC\n`);

  // Get contract instances
  const usdc = await ethers.getContractAt(
    ["function approve(address,uint256) external returns (bool)",
     "function balanceOf(address) external view returns (uint256)"],
    usdcAddr,
    tester
  );

  const dispatch = await ethers.getContractAt(
    ["function initLoan(uint256,uint256) external",
     "function repay(address) external",
     "function getLoan(address) external view returns (tuple(address user, uint256 usdcDeposited, uint256 usdcBorrowed, uint256 rbtcInsurance, uint8 status, uint256 openedAt, uint256 deadline, uint256 interestRate))"],
    dispatchAddr,
    tester
  );

  // ── Step 1: Check USDC balance ──────────────────────────────────────────
  const balance = await usdc.balanceOf(tester.address);
  console.log(`Step 1: USDC balance = ${balance}`);
  if (balance < usdcAmount) {
    console.log("  ✗ FAIL — Insufficient USDC balance");
    process.exitCode = 1;
    return;
  }
  console.log("  ✓ Sufficient USDC\n");

  // ── Step 2: Approve + initLoan ──────────────────────────────────────────
  console.log("Step 2: Approving USDC + calling initLoan...");
  const approveTx = await usdc.approve(dispatchAddr, usdcAmount);
  await approveTx.wait();

  const initTx = await dispatch.initLoan(usdcAmount, 7); // 7 days
  await initTx.wait();
  console.log(`  TX: ${initTx.hash}`);

  // Check PENDING status
  let loan = await dispatch.getLoan(tester.address);
  if (loan.status !== LoanStatus.PENDING) {
    console.log(`  ✗ FAIL — Expected PENDING, got status ${loan.status}`);
    process.exitCode = 1;
    return;
  }
  console.log("  ✓ Loan PENDING\n");

  // ── Step 3: Wait for ACTIVE ─────────────────────────────────────────────
  console.log("Step 3: Waiting for LayerZero confirmation...");
  const startTime = Date.now();
  while (Date.now() - startTime < MAX_WAIT_MS) {
    loan = await dispatch.getLoan(tester.address);
    if (loan.status === LoanStatus.ACTIVE) {
      console.log("  ✓ Loan ACTIVE\n");
      break;
    }
    if (loan.status === LoanStatus.CANCELLED) {
      console.log("  ✗ FAIL — Loan was CANCELLED");
      process.exitCode = 1;
      return;
    }
    process.stdout.write(".");
    await sleep(POLL_INTERVAL_MS);
  }

  if (loan.status !== LoanStatus.ACTIVE) {
    console.log("\n  ✗ FAIL — Timed out waiting for ACTIVE status");
    process.exitCode = 1;
    return;
  }

  // ── Step 4: Repay ───────────────────────────────────────────────────────
  console.log("Step 4: Repaying loan...");
  // Approve USDC for repay (principal + interest)
  const repayApprove = await usdc.approve(dispatchAddr, usdcAmount * 2n);
  await repayApprove.wait();

  const repayTx = await dispatch.repay(tester.address);
  await repayTx.wait();
  console.log(`  TX: ${repayTx.hash}`);

  // ── Step 5: Verify REPAID ───────────────────────────────────────────────
  loan = await dispatch.getLoan(tester.address);
  if (loan.status === LoanStatus.REPAID) {
    console.log("  ✓ Loan REPAID\n");
  } else {
    console.log(`  ✗ FAIL — Expected REPAID, got status ${loan.status}`);
    process.exitCode = 1;
    return;
  }

  // ── Result ──────────────────────────────────────────────────────────────
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║                    ✓ SMOKE TEST PASSED                   ║");
  console.log("╚══════════════════════════════════════════════════════════╝\n");
}

main().catch((err) => {
  console.error("✗ SMOKE TEST FAILED:", err.message);
  process.exitCode = 1;
});
