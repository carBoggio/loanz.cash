import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import {
  USDCPool,
  MockUSDC,
  MockVUSDC,
} from "../../typechain-types";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const USDC_1000 = 1_000n * 10n ** 6n; // 1,000 USDC
const USDC_500  = 500n * 10n ** 6n;

// ─────────────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────────────

async function deployFixture() {
  const [owner, dispatch, alice, bob, attacker]: SignerWithAddress[] =
    await ethers.getSigners();

  // Deploy MockUSDC
  const MockUSDCFactory = await ethers.getContractFactory("MockUSDC");
  const usdc = (await MockUSDCFactory.deploy()) as MockUSDC;

  // Deploy MockVUSDC
  const MockVUSDCFactory = await ethers.getContractFactory("MockVUSDC");
  const vUsdc = (await MockVUSDCFactory.deploy(await usdc.getAddress())) as MockVUSDC;

  // Deploy USDCPool
  const PoolFactory = await ethers.getContractFactory("USDCPool");
  const pool = (await PoolFactory.deploy(
    await usdc.getAddress(),
    await vUsdc.getAddress()
  )) as USDCPool;

  // Set dispatch contract
  await pool.setDispatchContract(dispatch.address);

  // Mint USDC to dispatch for testing
  await usdc.mint(dispatch.address, USDC_1000 * 10n);

  // Approve pool from dispatch
  await usdc.connect(dispatch).approve(await pool.getAddress(), ethers.MaxUint256);

  // Mint USDC to alice for repay testing
  await usdc.mint(alice.address, USDC_1000 * 10n);

  // Fund MockVUSDC with USDC so redeems work
  await usdc.mint(await vUsdc.getAddress(), USDC_1000 * 100n);

  return { pool, usdc, vUsdc, owner, dispatch, alice, bob, attacker };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("USDCPool", function () {
  // ── deposit ────────────────────────────────────────────────────────────────

  describe("deposit", function () {
    it("records deposit correctly", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);

      expect(await pool.deposits(alice.address)).to.equal(USDC_1000);
      expect(await pool.totalDeposited()).to.equal(USDC_1000);
      expect(await pool.totalAvailable()).to.equal(USDC_1000);
    });

    it("emits Deposited event", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(dispatch).deposit(alice.address, USDC_1000))
        .to.emit(pool, "Deposited")
        .withArgs(alice.address, USDC_1000);
    });

    it("accumulates multiple deposits for same user", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).deposit(alice.address, USDC_500);

      expect(await pool.deposits(alice.address)).to.equal(USDC_1000 + USDC_500);
      expect(await pool.totalDeposited()).to.equal(USDC_1000 + USDC_500);
    });

    it("reverts on zero amount", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(dispatch).deposit(alice.address, 0))
        .to.be.revertedWithCustomError(pool, "ZeroAmount");
    });

    it("reverts on zero address", async function () {
      const { pool, dispatch } = await loadFixture(deployFixture);

      await expect(pool.connect(dispatch).deposit(ethers.ZeroAddress, USDC_1000))
        .to.be.revertedWithCustomError(pool, "ZeroAddress");
    });
  });

  // ── lockForLoan ────────────────────────────────────────────────────────────

  describe("lockForLoan", function () {
    it("moves liquidity from available to lent", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);

      expect(await pool.totalAvailable()).to.equal(USDC_500);
      expect(await pool.totalLent()).to.equal(USDC_500);
    });

    it("emits LockedForLoan event", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);

      await expect(pool.connect(dispatch).lockForLoan(alice.address, USDC_500))
        .to.emit(pool, "LockedForLoan")
        .withArgs(alice.address, USDC_500);
    });

    it("reverts if insufficient liquidity", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_500);

      await expect(pool.connect(dispatch).lockForLoan(alice.address, USDC_1000))
        .to.be.revertedWithCustomError(pool, "InsufficientLiquidity");
    });

    it("reverts on zero amount", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(dispatch).lockForLoan(alice.address, 0))
        .to.be.revertedWithCustomError(pool, "ZeroAmount");
    });
  });

  // ── releaseToUser ──────────────────────────────────────────────────────────

  describe("releaseToUser", function () {
    it("transfers USDC to user", async function () {
      const { pool, usdc, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);

      const balBefore = await usdc.balanceOf(alice.address);
      await pool.connect(dispatch).releaseToUser(alice.address, USDC_500);
      const balAfter = await usdc.balanceOf(alice.address);

      expect(balAfter - balBefore).to.equal(USDC_500);
      expect(await pool.totalLent()).to.equal(0);
    });

    it("emits ReleasedToUser event", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);

      await expect(pool.connect(dispatch).releaseToUser(alice.address, USDC_500))
        .to.emit(pool, "ReleasedToUser")
        .withArgs(alice.address, USDC_500);
    });

    it("reverts if lent balance insufficient", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(dispatch).releaseToUser(alice.address, USDC_500))
        .to.be.revertedWithCustomError(pool, "InsufficientLentBalance");
    });
  });

  // ── returnFromRepay ────────────────────────────────────────────────────────

  describe("returnFromRepay", function () {
    it("updates balances correctly", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);

      // Dispatch returns the repaid USDC (loan was lent but user repaid)
      await pool.connect(dispatch).returnFromRepay(USDC_500);

      expect(await pool.totalLent()).to.equal(0);
      expect(await pool.totalAvailable()).to.equal(USDC_1000);
    });

    it("emits ReturnedFromRepay event", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);

      await expect(pool.connect(dispatch).returnFromRepay(USDC_500))
        .to.emit(pool, "ReturnedFromRepay")
        .withArgs(USDC_500);
    });

    it("reverts on zero amount", async function () {
      const { pool, dispatch } = await loadFixture(deployFixture);

      await expect(pool.connect(dispatch).returnFromRepay(0))
        .to.be.revertedWithCustomError(pool, "ZeroAmount");
    });
  });

  // ── getAvailableLiquidity ──────────────────────────────────────────────────

  describe("getAvailableLiquidity", function () {
    it("returns correct available value", async function () {
      const { pool, dispatch, alice } = await loadFixture(deployFixture);

      await pool.connect(dispatch).deposit(alice.address, USDC_1000);
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);

      expect(await pool.getAvailableLiquidity()).to.equal(USDC_500);
    });
  });

  // ── Access control ─────────────────────────────────────────────────────────

  describe("access control", function () {
    it("only DispatchContract can call deposit", async function () {
      const { pool, attacker, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).deposit(alice.address, USDC_1000))
        .to.be.revertedWithCustomError(pool, "OnlyDispatch");
    });

    it("only DispatchContract can call lockForLoan", async function () {
      const { pool, attacker, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).lockForLoan(alice.address, USDC_500))
        .to.be.revertedWithCustomError(pool, "OnlyDispatch");
    });

    it("only DispatchContract can call releaseToUser", async function () {
      const { pool, attacker, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).releaseToUser(alice.address, USDC_500))
        .to.be.revertedWithCustomError(pool, "OnlyDispatch");
    });

    it("only DispatchContract can call returnFromRepay", async function () {
      const { pool, attacker } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).returnFromRepay(USDC_500))
        .to.be.revertedWithCustomError(pool, "OnlyDispatch");
    });

    it("only owner can setDispatchContract", async function () {
      const { pool, attacker, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).setDispatchContract(alice.address))
        .to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("only owner can setYieldEnabled", async function () {
      const { pool, attacker } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).setYieldEnabled(true))
        .to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("only owner can pause", async function () {
      const { pool, attacker } = await loadFixture(deployFixture);

      await expect(pool.connect(attacker).pause())
        .to.be.revertedWith("Ownable: caller is not the owner");
    });
  });

  // ── Venus idle yield ───────────────────────────────────────────────────────

  describe("Venus idle yield", function () {
    it("supplies to Venus when yield enabled", async function () {
      const { pool, usdc, vUsdc, dispatch, alice, owner } =
        await loadFixture(deployFixture);

      // Enable yield
      await pool.connect(owner).setYieldEnabled(true);

      // Approve vUSDC to spend pool's USDC
      await pool.connect(dispatch).deposit(alice.address, USDC_1000);

      // Pool should have vTokens
      const vBalance = await vUsdc.balanceOf(await pool.getAddress());
      expect(vBalance).to.be.gt(0);
    });

    it("withdraws from Venus on lockForLoan", async function () {
      const { pool, vUsdc, dispatch, alice, owner } =
        await loadFixture(deployFixture);

      await pool.connect(owner).setYieldEnabled(true);
      await pool.connect(dispatch).deposit(alice.address, USDC_1000);

      const vBalBefore = await vUsdc.balanceOf(await pool.getAddress());
      await pool.connect(dispatch).lockForLoan(alice.address, USDC_500);
      const vBalAfter = await vUsdc.balanceOf(await pool.getAddress());

      expect(vBalAfter).to.be.lt(vBalBefore);
    });

    it("getTotalYieldEarned returns 0 when yield disabled", async function () {
      const { pool } = await loadFixture(deployFixture);

      expect(await pool.getTotalYieldEarned()).to.equal(0);
    });
  });

  // ── Pausable ───────────────────────────────────────────────────────────────

  describe("pausable", function () {
    it("deposit reverts when paused", async function () {
      const { pool, dispatch, alice, owner } = await loadFixture(deployFixture);

      await pool.connect(owner).pause();

      await expect(pool.connect(dispatch).deposit(alice.address, USDC_1000))
        .to.be.revertedWith("Pausable: paused");
    });

    it("works again after unpause", async function () {
      const { pool, dispatch, alice, owner } = await loadFixture(deployFixture);

      await pool.connect(owner).pause();
      await pool.connect(owner).unpause();

      await expect(pool.connect(dispatch).deposit(alice.address, USDC_1000))
        .to.not.be.reverted;
    });
  });

  // ── Admin ──────────────────────────────────────────────────────────────────

  describe("admin", function () {
    it("setDispatchContract updates address", async function () {
      const { pool, owner, alice } = await loadFixture(deployFixture);

      await expect(pool.connect(owner).setDispatchContract(alice.address))
        .to.emit(pool, "DispatchContractUpdated");

      expect(await pool.dispatchContract()).to.equal(alice.address);
    });

    it("setDispatchContract reverts on zero address", async function () {
      const { pool, owner } = await loadFixture(deployFixture);

      await expect(pool.connect(owner).setDispatchContract(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(pool, "ZeroAddress");
    });

    it("setYieldEnabled emits event", async function () {
      const { pool, owner } = await loadFixture(deployFixture);

      await expect(pool.connect(owner).setYieldEnabled(true))
        .to.emit(pool, "YieldToggled")
        .withArgs(true);
    });
  });
});
