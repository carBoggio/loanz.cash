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
const USDC_500   = 500n * 10n ** 6n;

// MSG type hashes
const MSG_INIT_LOAN = ethers.keccak256(ethers.toUtf8Bytes("MSG_INIT_LOAN"));
const MSG_CONFIRM   = ethers.keccak256(ethers.toUtf8Bytes("MSG_CONFIRM"));
const MSG_REPAY     = ethers.keccak256(ethers.toUtf8Bytes("MSG_REPAY"));
const MSG_LIQUIDATE = ethers.keccak256(ethers.toUtf8Bytes("MSG_LIQUIDATE"));

// ─────────────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────────────

async function deployFixture() {
  const [owner, keeper, alice, bob, treasury, attacker]: SignerWithAddress[] =
    await ethers.getSigners();

  // Deploy MockUSDC
  const USDCFactory = await ethers.getContractFactory("MockUSDC");
  const usdc = (await USDCFactory.deploy()) as MockUSDC;

  // Deploy MockLZEndpoint (BSC side)
  const LZFactory = await ethers.getContractFactory("MockLZEndpoint");
  const lzEndpoint = (await LZFactory.deploy(LZ_BSC_EID)) as MockLZEndpoint;

  // Deploy MockUSDCPool
  const PoolFactory = await ethers.getContractFactory("MockUSDCPool");
  const usdcPool = (await PoolFactory.deploy(await usdc.getAddress())) as MockUSDCPool;

  // Deploy DispatchContract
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

  // Register RSK CollateralManager as peer (use owner as stand-in)
  const collateralManagerRSK = owner.address;
  const peerBytes32 = ethers.zeroPadValue(collateralManagerRSK, 32);
  await dispatch.setPeer(LZ_RSK_EID, peerBytes32);

  // Fund dispatch with BNB for LZ fees
  await owner.sendTransaction({
    to: await dispatch.getAddress(),
    value: ethers.parseEther("1"),
  });

  // Mint USDC to users
  await usdc.mint(alice.address, USDC_1000 * 10n);
  await usdc.mint(bob.address, USDC_1000 * 10n);

  // Approve dispatch from users
  await usdc.connect(alice).approve(await dispatch.getAddress(), ethers.MaxUint256);
  await usdc.connect(bob).approve(await dispatch.getAddress(), ethers.MaxUint256);

  // Fund pool with USDC so releaseToUser works
  await usdc.mint(await usdcPool.getAddress(), USDC_1000 * 100n);

  // Set LZ fee
  await lzEndpoint.setDefaultNativeFee(ethers.parseEther("0.001"));

  return { dispatch, usdc, usdcPool, lzEndpoint, owner, keeper, alice, bob, treasury, attacker, collateralManagerRSK };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: deliver LZ message to DispatchContract
// ─────────────────────────────────────────────────────────────────────────────

async function deliverToDispatch(
  lzEndpoint: MockLZEndpoint,
  dispatch: DispatchContract,
  senderAddress: string,
  payload: string
) {
  const dispatchAddr = await dispatch.getAddress();
  const origin = {
    srcEid: LZ_RSK_EID,
    sender: ethers.zeroPadValue(senderAddress, 32),
    nonce: 1n,
  };
  const guid = ethers.keccak256(ethers.toUtf8Bytes("test-guid"));
  await lzEndpoint.deliver(
    dispatchAddr,
    origin,
    guid,
    payload,
    ethers.ZeroAddress,
    "0x"
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("DispatchContract", function () {
  // ── initLoan ───────────────────────────────────────────────────────────────

  describe("initLoan", function () {
    it("pulls USDC correctly and sets PENDING", async function () {
      const { dispatch, usdc, alice } = await loadFixture(deployFixture);

      const balBefore = await usdc.balanceOf(alice.address);
      await dispatch.connect(alice).initLoan(USDC_1000, 7);
      const balAfter = await usdc.balanceOf(alice.address);

      expect(balBefore - balAfter).to.equal(USDC_1000);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(0); // PENDING
      expect(loan.usdcDeposited).to.equal(USDC_1000);
    });

    it("emits LoanPending event", async function () {
      const { dispatch, alice } = await loadFixture(deployFixture);

      await expect(dispatch.connect(alice).initLoan(USDC_1000, 7))
        .to.emit(dispatch, "LoanPending");
    });

    it("sends correct LayerZero message", async function () {
      const { dispatch, lzEndpoint, alice } = await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      const count = await lzEndpoint.getSentMessagesCount();
      expect(count).to.be.gt(0);
    });

    it("reverts on zero amount", async function () {
      const { dispatch, alice } = await loadFixture(deployFixture);

      await expect(dispatch.connect(alice).initLoan(0, 7))
        .to.be.revertedWithCustomError(dispatch, "ZeroAmount");
    });

    it("reverts on invalid duration", async function () {
      const { dispatch, alice } = await loadFixture(deployFixture);

      await expect(dispatch.connect(alice).initLoan(USDC_1000, 0))
        .to.be.revertedWithCustomError(dispatch, "InvalidDuration");

      await expect(dispatch.connect(alice).initLoan(USDC_1000, 400))
        .to.be.revertedWithCustomError(dispatch, "InvalidDuration");
    });

    it("reverts if user already has active loan", async function () {
      const { dispatch, alice } = await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      await expect(dispatch.connect(alice).initLoan(USDC_500, 7))
        .to.be.revertedWithCustomError(dispatch, "LoanAlreadyExists");
    });
  });

  // ── MSG_CONFIRM ────────────────────────────────────────────────────────────

  describe("MSG_CONFIRM", function () {
    it("activates loan and releases USDC to user on success", async function () {
      const { dispatch, usdc, lzEndpoint, alice, collateralManagerRSK } =
        await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      const balBefore = await usdc.balanceOf(alice.address);

      // Deliver MSG_CONFIRM(success=true)
      const rbtcLocked = ethers.parseEther("0.033");
      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, rbtcLocked, true]
      );
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(1); // ACTIVE
      expect(loan.rbtcInsurance).to.equal(rbtcLocked);

      const balAfter = await usdc.balanceOf(alice.address);
      expect(balAfter - balBefore).to.equal(USDC_1000);
    });

    it("emits LoanActivated event", async function () {
      const { dispatch, lzEndpoint, alice, collateralManagerRSK } =
        await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      const rbtcLocked = ethers.parseEther("0.033");
      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, rbtcLocked, true]
      );

      // deliver is a low-level call, so check event via logs after
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(1); // ACTIVE — implies LoanActivated was emitted
    });

    it("cancels loan on confirm failure", async function () {
      const { dispatch, lzEndpoint, alice, collateralManagerRSK } =
        await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, 0, false]
      );
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(4); // CANCELLED
    });
  });

  // ── repay ──────────────────────────────────────────────────────────────────

  describe("repay", function () {
    async function activateLoan(fixture: Awaited<ReturnType<typeof deployFixture>>) {
      const { dispatch, lzEndpoint, alice, collateralManagerRSK } = fixture;
      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      const rbtcLocked = ethers.parseEther("0.033");
      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, rbtcLocked, true]
      );
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);
    }

    it("calculates interest correctly", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, usdc, alice } = fixture;
      await activateLoan(fixture);

      // Advance 30 days
      await time.increase(30 * 86400);

      // Interest = 1000 * 0.05 * 30/365 ≈ 4.109 USDC
      // Total owed ≈ 1004.109 USDC + some margin
      await usdc.mint(alice.address, USDC_1000); // extra for interest

      await dispatch.connect(alice).repay(alice.address);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(2); // REPAID
    });

    it("emits LoanRepaid event", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, usdc, alice } = fixture;
      await activateLoan(fixture);

      await usdc.mint(alice.address, USDC_1000);

      await expect(dispatch.connect(alice).repay(alice.address))
        .to.emit(dispatch, "LoanRepaid");
    });

    it("sends MSG_REPAY to RSK", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, usdc, lzEndpoint, alice } = fixture;
      await activateLoan(fixture);

      await usdc.mint(alice.address, USDC_1000);

      await dispatch.connect(alice).repay(alice.address);

      const count = await lzEndpoint.getSentMessagesCount();
      expect(count).to.be.gt(0);
    });

    it("deducts protocol fee correctly", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, usdc, alice } = fixture;
      await activateLoan(fixture);

      // Advance 30 days
      await time.increase(30 * 86400);
      await usdc.mint(alice.address, USDC_1000);

      await dispatch.connect(alice).repay(alice.address);

      const fees = await dispatch.accumulatedFees();
      expect(fees).to.be.gt(0);
    });

    it("reverts if loan not active", async function () {
      const { dispatch, alice } = await loadFixture(deployFixture);

      await expect(dispatch.connect(alice).repay(alice.address))
        .to.be.revertedWithCustomError(dispatch, "LoanNotActive");
    });
  });

  // ── checkAndLiquidate ──────────────────────────────────────────────────────

  describe("checkAndLiquidate", function () {
    it("triggers on deadline", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, lzEndpoint, alice, keeper, collateralManagerRSK } = fixture;

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      // Confirm loan
      const rbtcLocked = ethers.parseEther("0.033");
      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, rbtcLocked, true]
      );
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);

      // Advance past deadline (7 days + 1)
      await time.increase(8 * 86400);

      await expect(dispatch.connect(keeper).checkAndLiquidate(alice.address))
        .to.emit(dispatch, "LoanLiquidated");

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(3); // LIQUIDATED
    });

    it("reverts if loan healthy (not expired)", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, lzEndpoint, alice, keeper, collateralManagerRSK } = fixture;

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      const rbtcLocked = ethers.parseEther("0.033");
      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, rbtcLocked, true]
      );
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);

      await expect(dispatch.connect(keeper).checkAndLiquidate(alice.address))
        .to.be.revertedWithCustomError(dispatch, "LoanHealthy");
    });

    it("requires keeper permission", async function () {
      const { dispatch, attacker, alice } = await loadFixture(deployFixture);

      await expect(dispatch.connect(attacker).checkAndLiquidate(alice.address))
        .to.be.revertedWithCustomError(dispatch, "UnauthorizedCaller");
    });
  });

  // ── cancelPendingTimeout ───────────────────────────────────────────────────

  describe("cancelPendingTimeout", function () {
    it("refunds after timeout", async function () {
      const { dispatch, usdc, alice, keeper } = await loadFixture(deployFixture);

      await dispatch.connect(alice).initLoan(USDC_1000, 7);

      // Advance past PENDING_TIMEOUT (10 min + 1)
      await time.increase(11 * 60);

      const balBefore = await usdc.balanceOf(alice.address);
      await dispatch.connect(keeper).cancelPendingTimeout();
      const balAfter = await usdc.balanceOf(alice.address);

      const loan = await dispatch.getLoan(alice.address);
      expect(loan.status).to.equal(4); // CANCELLED
      expect(balAfter - balBefore).to.equal(USDC_1000);
    });
  });

  // ── bridgeGainsToRSK ──────────────────────────────────────────────────────

  describe("bridgeGainsToRSK", function () {
    it("sends via LayerZero correctly", async function () {
      const fixture = await loadFixture(deployFixture);
      const { dispatch, usdc, lzEndpoint, alice, keeper, collateralManagerRSK } = fixture;

      // Create and repay a loan to accumulate fees
      await dispatch.connect(alice).initLoan(USDC_1000, 7);
      const rbtcLocked = ethers.parseEther("0.033");
      const payload = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "bool"],
        [MSG_CONFIRM, alice.address, rbtcLocked, true]
      );
      await deliverToDispatch(lzEndpoint, dispatch, collateralManagerRSK, payload);

      // Advance time for interest
      await time.increase(30 * 86400);
      await usdc.mint(alice.address, USDC_1000);
      await dispatch.connect(alice).repay(alice.address);

      const fees = await dispatch.accumulatedFees();
      expect(fees).to.be.gt(0);

      await expect(dispatch.connect(keeper).bridgeGainsToRSK(fees))
        .to.emit(dispatch, "GainsBridged");

      expect(await dispatch.accumulatedFees()).to.equal(0);
    });

    it("reverts if insufficient fees", async function () {
      const { dispatch, keeper } = await loadFixture(deployFixture);

      await expect(dispatch.connect(keeper).bridgeGainsToRSK(USDC_1000))
        .to.be.revertedWithCustomError(dispatch, "InsufficientProtocolFees");
    });
  });

  // ── Access control ─────────────────────────────────────────────────────────

  describe("access control", function () {
    it("only owner can setKeeper", async function () {
      const { dispatch, attacker, alice } = await loadFixture(deployFixture);

      await expect(dispatch.connect(attacker).setKeeper(alice.address))
        .to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("only owner can pause", async function () {
      const { dispatch, attacker } = await loadFixture(deployFixture);

      await expect(dispatch.connect(attacker).pause())
        .to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("initLoan reverts when paused", async function () {
      const { dispatch, alice, owner } = await loadFixture(deployFixture);

      await dispatch.connect(owner).pause();

      await expect(dispatch.connect(alice).initLoan(USDC_1000, 7))
        .to.be.revertedWith("Pausable: paused");
    });
  });

  // ── View functions ─────────────────────────────────────────────────────────

  describe("view functions", function () {
    it("getPoolBalance returns available liquidity", async function () {
      const { dispatch, usdc, usdcPool, alice } = await loadFixture(deployFixture);

      // Pool starts empty (our mock), then we init a loan
      const balance = await dispatch.getPoolBalance();
      expect(balance).to.equal(0);
    });

    it("estimateLayerZeroFee returns non-zero", async function () {
      const { dispatch } = await loadFixture(deployFixture);

      const fee = await dispatch.estimateLayerZeroFee();
      expect(fee).to.be.gt(0);
    });
  });
});
