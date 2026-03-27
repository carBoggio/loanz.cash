import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import {
  DispatchContract,
  MockUSDCPool,
  MockUSDC,
  MockLZEndpoint,
} from "../../typechain-types";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const LZ_BSC_EID = 102;
const LZ_RSK_EID = 30;
const USDC_1000  = 1_000n * 10n ** 6n;
const USDC_2000  = 2_000n * 10n ** 6n;

const MSG_CONFIRM   = ethers.keccak256(ethers.toUtf8Bytes("MSG_CONFIRM"));
const MSG_LIQUIDATE = ethers.keccak256(ethers.toUtf8Bytes("MSG_LIQUIDATE"));

// ─────────────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────────────

async function deployFixture() {
  const [owner, keeper, alice, bob, treasury]: SignerWithAddress[] =
    await ethers.getSigners();

  const USDCFactory = await ethers.getContractFactory("MockUSDC");
  const usdc = (await USDCFactory.deploy()) as MockUSDC;

  const LZFactory = await ethers.getContractFactory("MockLZEndpoint");
  const lzEndpoint = (await LZFactory.deploy(LZ_BSC_EID)) as MockLZEndpoint;

  const PoolFactory = await ethers.getContractFactory("MockUSDCPool");
  const usdcPool = (await PoolFactory.deploy(await usdc.getAddress())) as MockUSDCPool;

  const DCFactory = await ethers.getContractFactory("DispatchContract");
  const dispatch = (await DCFactory.deploy(
    await lzEndpoint.getAddress(),
    owner.address,
    await usdc.getAddress(),
    await usdcPool.getAddress(),
    keeper.address,
    LZ_RSK_EID,
    treasury.address
  )) as DispatchContract;

  const cmRSK = owner.address;
  await dispatch.setPeer(LZ_RSK_EID, ethers.zeroPadValue(cmRSK, 32));
  await owner.sendTransaction({ to: await dispatch.getAddress(), value: ethers.parseEther("1") });

  await usdc.mint(alice.address, USDC_1000 * 100n);
  await usdc.mint(bob.address, USDC_1000 * 100n);
  await usdc.connect(alice).approve(await dispatch.getAddress(), ethers.MaxUint256);
  await usdc.connect(bob).approve(await dispatch.getAddress(), ethers.MaxUint256);
  await usdc.mint(await usdcPool.getAddress(), USDC_1000 * 1000n);
  await lzEndpoint.setDefaultNativeFee(ethers.parseEther("0.001"));

  return { dispatch, usdc, usdcPool, lzEndpoint, owner, keeper, alice, bob, treasury, cmRSK };
}

async function confirmLoan(
  lzEndpoint: MockLZEndpoint,
  dispatch: DispatchContract,
  cmRSK: string,
  user: string,
  rbtc: bigint = ethers.parseEther("0.033")
) {
  const payload = ethers.AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "address", "uint256", "bool"],
    [MSG_CONFIRM, user, rbtc, true]
  );
  const origin = {
    srcEid: LZ_RSK_EID,
    sender: ethers.zeroPadValue(cmRSK, 32),
    nonce: 1n,
  };
  const guid = ethers.keccak256(ethers.toUtf8Bytes("test-guid"));
  await lzEndpoint.deliver(
    await dispatch.getAddress(),
    origin,
    guid,
    payload,
    ethers.ZeroAddress,
    "0x"
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Integration Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("DispatchContract Integration", function () {
  describe("Full loan lifecycle", function () {
    it("init → confirm → repay", async function () {
      const { dispatch, usdc, lzEndpoint, alice, cmRSK } =
        await loadFixture(deployFixture);

      // 1. Init loan
      await dispatch.connect(alice).initLoan(USDC_1000, 7);
      let loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(0); // PENDING

      // 2. RSK confirms
      await confirmLoan(lzEndpoint, dispatch, cmRSK, alice.address);
      loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(1); // ACTIVE

      // 3. Time passes (5 days)
      await time.increase(5 * 86400);

      // 4. User repays
      await usdc.mint(alice.address, USDC_1000); // extra for interest
      await dispatch.connect(alice).repay(alice.address);

      loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(2); // REPAID

      // 5. Protocol fee accumulated
      expect(await dispatch.accumulatedFees()).to.be.gt(0);
    });
  });

  describe("Multiple users", function () {
    it("two users borrow and repay independently", async function () {
      const { dispatch, usdc, lzEndpoint, alice, bob, cmRSK } =
        await loadFixture(deployFixture);

      // Both init loans
      await dispatch.connect(alice).initLoan(USDC_1000, 7);
      await dispatch.connect(bob).initLoan(USDC_2000, 14);

      // Both confirmed
      await confirmLoan(lzEndpoint, dispatch, cmRSK, alice.address);
      await confirmLoan(lzEndpoint, dispatch, cmRSK, bob.address, ethers.parseEther("0.066"));

      // Alice repays first
      await usdc.mint(alice.address, USDC_1000);
      await dispatch.connect(alice).repay(alice.address);
      expect((await dispatch.getLoan(alice.address)).status).to.equal(2); // REPAID

      // Bob's loan still active
      expect((await dispatch.getLoan(bob.address)).status).to.equal(1); // ACTIVE

      // Bob repays later
      await time.increase(10 * 86400);
      await usdc.mint(bob.address, USDC_2000);
      await dispatch.connect(bob).repay(bob.address);
      expect((await dispatch.getLoan(bob.address)).status).to.equal(2); // REPAID
    });
  });

  describe("Liquidation flow", function () {
    it("keeper liquidates expired loan", async function () {
      const { dispatch, lzEndpoint, alice, keeper, cmRSK } =
        await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);
      await confirmLoan(lzEndpoint, dispatch, cmRSK, alice.address);

      // Advance past deadline
      await time.increase(8 * 86400);

      await dispatch.connect(keeper).checkAndLiquidate(alice.address);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(3); // LIQUIDATED
    });
  });

  describe("Timeout and refund", function () {
    it("keeper cancels timed-out pending loan", async function () {
      const { dispatch, usdc, alice, keeper } = await loadFixture(deployFixture);

      const balBefore = await usdc.balanceOf(alice.address);
      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      // Advance past pending timeout (10 min + 1)
      await time.increase(11 * 60);

      await dispatch.connect(keeper).cancelPendingTimeout();

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(4); // CANCELLED

      // User got refund
      const balAfter = await usdc.balanceOf(alice.address);
      expect(balAfter).to.equal(balBefore);
    });
  });
});
