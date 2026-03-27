import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import {
  CollateralManager,
  MockTropykus,
  MockChainlinkAggregator,
  MockLZEndpoint,
} from "../../typechain-types";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const RBTC_PRICE_USD  = 50_000;                            // $50,000 per RBTC
const CHAINLINK_PRICE = BigInt(RBTC_PRICE_USD) * 10n ** 8n; // 8 decimals
const LZ_BSC_EID      = 102;
const LZ_RSK_EID      = 30;

// 1,000 USDC (6 decimals)
const USDC_1000 = 1_000n * 10n ** 6n;

// At LTV 60 %, $1,000 USDC needs:
//   rbtcNeeded = 1000 * 100 * 1e30 / (60 * 50000 * 1e18) = 0.0333... RBTC
const EXPECTED_COLLATERAL = (USDC_1000 * 100n * 10n ** 30n) /
  (60n * BigInt(RBTC_PRICE_USD) * 10n ** 18n);

// ─────────────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────────────

async function deployFixture() {
  const [owner, keeper, alice, bob, attacker]: SignerWithAddress[] =
    await ethers.getSigners();

  // Deploy mock LZ endpoint (RSK side)
  const MockLZEndpointFactory = await ethers.getContractFactory("MockLZEndpoint");
  const lzEndpoint = (await MockLZEndpointFactory.deploy(LZ_RSK_EID)) as MockLZEndpoint;

  // Deploy mock Tropykus
  const MockTropykusFactory = await ethers.getContractFactory("MockTropykus");
  const tropykus = (await MockTropykusFactory.deploy()) as MockTropykus;

  // Deploy mock Chainlink aggregator ($50,000 / 8 decimals)
  const MockChainlinkFactory = await ethers.getContractFactory("MockChainlinkAggregator");
  const chainlink = (await MockChainlinkFactory.deploy(CHAINLINK_PRICE, 8)) as MockChainlinkAggregator;

  // Deploy CollateralManager
  const CMFactory = await ethers.getContractFactory("CollateralManager");
  const cm = (await CMFactory.deploy(
    await lzEndpoint.getAddress(),
    owner.address,                    // delegate
    await tropykus.getAddress(),
    await chainlink.getAddress(),
    keeper.address,
    LZ_BSC_EID,
    ethers.ZeroAddress,               // usdcToken (not needed for unit tests)
    ethers.ZeroAddress                // openOcean (not needed for unit tests)
  )) as CollateralManager;

  // Register DispatchContract (BSC) as a peer — use owner address as stand-in
  const dispatchBSC = owner.address;
  const peerBytes32 = ethers.zeroPadValue(dispatchBSC, 32);
  await cm.setPeer(LZ_BSC_EID, peerBytes32);

  // Fund the CollateralManager with RBTC (reserve + fee reserve)
  await owner.sendTransaction({
    to: await cm.getAddress(),
    value: ethers.parseEther("10"),
  });

  // Fund MockTropykus with RBTC so redeems succeed
  await tropykus.fund({ value: ethers.parseEther("20") });

  // LZ endpoint fee
  await lzEndpoint.setDefaultNativeFee(ethers.parseEther("0.001"));

  return { cm, lzEndpoint, tropykus, chainlink, owner, keeper, alice, bob, attacker, dispatchBSC };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: build and deliver a MSG_INIT_LOAN from the mock endpoint
// ─────────────────────────────────────────────────────────────────────────────

async function deliverInitLoan(
  lzEndpoint: MockLZEndpoint,
  cm: CollateralManager,
  dispatchBSC: string,
  user: string,
  usdcAmount: bigint,
  deadlineOffset: number = 30 * 24 * 3600 // 30 days
) {
  const MSG_INIT_LOAN = ethers.keccak256(ethers.toUtf8Bytes("MSG_INIT_LOAN"));
  const deadline      = BigInt(await time.latest()) + BigInt(deadlineOffset);
  const payload       = ethers.AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "address", "uint256", "uint256"],
    [MSG_INIT_LOAN, user, usdcAmount, deadline]
  );

  const origin = {
    srcEid: LZ_BSC_EID,
    sender: ethers.zeroPadValue(dispatchBSC, 32),
    nonce:  1n,
  };
  const guid = ethers.id("test-guid-init");

  // Deliver with enough RBTC for the outgoing confirmation LZ fee
  await lzEndpoint.deliver(
    await cm.getAddress(),
    origin,
    guid,
    payload,
    ethers.ZeroAddress,
    "0x",
    { value: ethers.parseEther("0.002") }
  );

  return { deadline };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: deliver MSG_REPAY
// ─────────────────────────────────────────────────────────────────────────────

async function deliverRepay(
  lzEndpoint: MockLZEndpoint,
  cm: CollateralManager,
  dispatchBSC: string,
  user: string
) {
  const MSG_REPAY = ethers.keccak256(ethers.toUtf8Bytes("MSG_REPAY"));
  const payload   = ethers.AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "address"],
    [MSG_REPAY, user]
  );
  const origin = {
    srcEid: LZ_BSC_EID,
    sender: ethers.zeroPadValue(dispatchBSC, 32),
    nonce:  2n,
  };
  await lzEndpoint.deliver(
    await cm.getAddress(),
    origin,
    ethers.id("test-guid-repay"),
    payload,
    ethers.ZeroAddress,
    "0x",
    { value: ethers.parseEther("0.002") }
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Unit tests
// ─────────────────────────────────────────────────────────────────────────────

describe("CollateralManager — Unit Tests", () => {

  // ── Collateral sizing ──────────────────────────────────────────────────────

  describe("getRequiredCollateral()", () => {
    it("should return correct RBTC for a $1,000 USDC loan at LTV 60 %", async () => {
      const { cm } = await loadFixture(deployFixture);
      const required = await cm.getRequiredCollateral(USDC_1000);

      // Allow ±1 wei rounding
      const delta = required > EXPECTED_COLLATERAL
        ? required - EXPECTED_COLLATERAL
        : EXPECTED_COLLATERAL - required;

      expect(delta).to.be.lte(1n);
    });

    it("collateral ratio at LTV 60 % should be ~167 %", async () => {
      const { cm } = await loadFixture(deployFixture);
      const required = await cm.getRequiredCollateral(USDC_1000);

      // collateralValue (USD) = required * price / 1e18
      // ratio % = collateralValue / loanValue * 100
      const rbtcPrice18 = BigInt(RBTC_PRICE_USD) * 10n ** 18n;
      const collateralValueUSD = (required * rbtcPrice18) / 10n ** 18n;
      const loanValueUSD = USDC_1000 * 10n ** 12n; // normalise to 18 dec
      const ratio = (collateralValueUSD * 100n) / loanValueUSD;

      // Should be close to 100/0.6 ≈ 166.67
      expect(ratio).to.be.gte(166n);
      expect(ratio).to.be.lte(168n);
    });
  });

  // ── Loan initialisation via LZ ─────────────────────────────────────────────

  describe("MSG_INIT_LOAN", () => {
    it("should lock correct RBTC amount and mint cTokens", async () => {
      const { cm, lzEndpoint, tropykus, alice, dispatchBSC } =
        await loadFixture(deployFixture);

      const cmAddress     = await cm.getAddress();
      const tropykusAddress = await tropykus.getAddress();

      const ctBefore = await tropykus.balanceOf(cmAddress);

      await deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000);

      const loan      = await cm.getActiveLoan(alice.address);
      const ctAfter   = await tropykus.balanceOf(cmAddress);
      const ctMinted  = ctAfter - ctBefore;

      // Correct RBTC locked
      const delta = loan.rbtcCollateral > EXPECTED_COLLATERAL
        ? loan.rbtcCollateral - EXPECTED_COLLATERAL
        : EXPECTED_COLLATERAL - loan.rbtcCollateral;
      expect(delta).to.be.lte(1n);

      // cTokens correctly recorded
      expect(loan.cTokensLocked).to.equal(ctMinted);
      expect(await cm.cTokensPerLoan(alice.address)).to.equal(ctMinted);
    });

    it("should set loan status to ACTIVE", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await loadFixture(deployFixture);
      await deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000);
      const loan = await cm.getActiveLoan(alice.address);
      expect(loan.status).to.equal(1); // LoanStatus.ACTIVE = 1
    });

    it("should update capitalEnTropykus", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await loadFixture(deployFixture);
      const before = await cm.capitalEnTropykus();
      await deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000);
      const loan  = await cm.getActiveLoan(alice.address);
      expect(await cm.capitalEnTropykus()).to.equal(before + loan.rbtcCollateral);
    });

    it("should emit LoanInitiated event", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await loadFixture(deployFixture);
      const cmAddress = await cm.getAddress();

      const MSG_INIT_LOAN = ethers.keccak256(ethers.toUtf8Bytes("MSG_INIT_LOAN"));
      const deadline      = BigInt(await time.latest()) + BigInt(30 * 24 * 3600);
      const payload       = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address", "uint256", "uint256"],
        [MSG_INIT_LOAN, alice.address, USDC_1000, deadline]
      );
      const origin = {
        srcEid: LZ_BSC_EID,
        sender: ethers.zeroPadValue(dispatchBSC, 32),
        nonce:  1n,
      };

      await expect(
        lzEndpoint.deliver(cmAddress, origin, ethers.id("guid"), payload, ethers.ZeroAddress, "0x",
          { value: ethers.parseEther("0.002") })
      ).to.emit(cm, "LoanInitiated");
    });

    it("should reject if reserve is insufficient", async () => {
      const { cm, lzEndpoint, alice, owner, dispatchBSC } =
        await loadFixture(deployFixture);

      // Drain most of the reserve
      await cm.withdrawFeeReserve(ethers.parseEther("9.99"));

      await expect(
        deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000)
      ).to.be.reverted;
    });

    it("should reject a duplicate loan for the same user", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await loadFixture(deployFixture);
      await deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000);
      await expect(
        deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000)
      ).to.be.reverted;
    });

    it("should send a confirmation message to BSC", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await loadFixture(deployFixture);
      await deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000);

      const count = await lzEndpoint.getSentMessagesCount();
      expect(count).to.be.gte(1n);

      const last = await lzEndpoint.getLastSentMessage();
      const MSG_CONFIRM = ethers.keccak256(ethers.toUtf8Bytes("MSG_CONFIRM"));
      const [msgType]   = ethers.AbiCoder.defaultAbiCoder().decode(["bytes32"], last.message);
      expect(msgType).to.equal(MSG_CONFIRM);
    });
  });

  // ── Repay ──────────────────────────────────────────────────────────────────

  describe("MSG_REPAY", () => {
    async function withActiveLoan() {
      const fixture = await loadFixture(deployFixture);
      await deliverInitLoan(
        fixture.lzEndpoint, fixture.cm, fixture.dispatchBSC,
        fixture.alice.address, USDC_1000
      );
      return fixture;
    }

    it("should set loan status to REPAID", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await withActiveLoan();
      await deliverRepay(lzEndpoint, cm, dispatchBSC, alice.address);
      const loan = await cm.loans(alice.address);
      expect(loan.status).to.equal(2); // LoanStatus.REPAID
    });

    it("should release cTokens from Tropykus", async () => {
      const { cm, lzEndpoint, tropykus, alice, dispatchBSC } = await withActiveLoan();
      const cmAddress = await cm.getAddress();
      const ctBefore  = await tropykus.balanceOf(cmAddress);

      await deliverRepay(lzEndpoint, cm, dispatchBSC, alice.address);

      // Capital cTokens should have been redeemed, yield deposited back
      // Overall cToken balance depends on yield; at minimum it's non-zero (treasury)
      const ctAfter = await tropykus.balanceOf(cmAddress);
      expect(ctAfter).to.be.lte(ctBefore);
    });

    it("should clear cTokensPerLoan for the user", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await withActiveLoan();
      await deliverRepay(lzEndpoint, cm, dispatchBSC, alice.address);
      expect(await cm.cTokensPerLoan(alice.address)).to.equal(0n);
    });

    it("should decrease capitalEnTropykus by rbtcCollateral", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await withActiveLoan();
      const loanBefore = await cm.getActiveLoan(alice.address);
      const capitalBefore = await cm.capitalEnTropykus();

      await deliverRepay(lzEndpoint, cm, dispatchBSC, alice.address);

      expect(await cm.capitalEnTropykus()).to.equal(capitalBefore - loanBefore.rbtcCollateral);
    });

    it("yield generated should stay as treasury cTokens", async () => {
      const { cm, lzEndpoint, tropykus, alice, dispatchBSC } = await withActiveLoan();

      // Simulate yield by increasing exchange rate 10 %
      const oldRate = await tropykus.exchangeRate();
      await tropykus.setExchangeRate((oldRate * 110n) / 100n);

      const treasuryBefore = await cm.cTokensTreasury();
      await deliverRepay(lzEndpoint, cm, dispatchBSC, alice.address);
      const treasuryAfter = await cm.cTokensTreasury();

      expect(treasuryAfter).to.be.gt(treasuryBefore);
    });

    it("should emit LoanClosed event", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC } = await withActiveLoan();
      const MSG_REPAY = ethers.keccak256(ethers.toUtf8Bytes("MSG_REPAY"));
      const payload   = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "address"],
        [MSG_REPAY, alice.address]
      );
      const origin = {
        srcEid: LZ_BSC_EID,
        sender: ethers.zeroPadValue(dispatchBSC, 32),
        nonce:  2n,
      };
      await expect(
        lzEndpoint.deliver(
          await cm.getAddress(), origin, ethers.id("guid2"),
          payload, ethers.ZeroAddress, "0x",
          { value: ethers.parseEther("0.002") }
        )
      ).to.emit(cm, "LoanClosed").withArgs(alice.address, anyValue, anyValue);
    });
  });

  // ── Liquidation ────────────────────────────────────────────────────────────

  describe("checkLiquidation()", () => {
    async function withActiveLoan() {
      const fixture = await loadFixture(deployFixture);
      await deliverInitLoan(
        fixture.lzEndpoint, fixture.cm, fixture.dispatchBSC,
        fixture.alice.address, USDC_1000
      );
      return fixture;
    }

    it("should revert with LoanHealthy when ratio is healthy", async () => {
      const { cm, keeper, alice } = await withActiveLoan();
      await expect(cm.connect(keeper).checkLiquidation(alice.address))
        .to.be.revertedWithCustomError(cm, "LoanHealthy");
    });

    it("should trigger liquidation when price drops below threshold", async () => {
      const { cm, chainlink, keeper, alice } = await withActiveLoan();

      // Drop price so ratio falls below 110 %:
      // At LTV 60 %, collateral = 1/0.6 * usdcValue. Ratio = 1/0.6 = 166 %.
      // Need ratio < 110 %, so price drop > (166-110)/166 ≈ 33.7 %
      // Use 40 % drop: $50,000 * 0.6 = $30,000
      const newPrice = (CHAINLINK_PRICE * 60n) / 100n;
      await chainlink.setPrice(newPrice);

      await expect(cm.connect(keeper).checkLiquidation(alice.address))
        .to.emit(cm, "LiquidationTriggered")
        .withArgs(alice.address, anyValue);
    });

    it("should trigger liquidation when deadline has passed", async () => {
      const { cm, keeper, alice, lzEndpoint, dispatchBSC } =
        await loadFixture(deployFixture);

      // Loan with 1-minute deadline
      await deliverInitLoan(
        lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000, 60
      );

      // Advance time past deadline
      await time.increase(120);

      await expect(cm.connect(keeper).checkLiquidation(alice.address))
        .to.emit(cm, "LiquidationTriggered");
    });

    it("should mark loan as LIQUIDATED", async () => {
      const { cm, chainlink, keeper, alice } = await withActiveLoan();
      const newPrice = (CHAINLINK_PRICE * 60n) / 100n;
      await chainlink.setPrice(newPrice);

      await cm.connect(keeper).checkLiquidation(alice.address);

      const loan = await cm.loans(alice.address);
      expect(loan.status).to.equal(3); // LoanStatus.LIQUIDATED
    });

    it("should revert when called by non-keeper", async () => {
      const { cm, alice, attacker } = await withActiveLoan();
      await expect(cm.connect(attacker).checkLiquidation(alice.address))
        .to.be.revertedWithCustomError(cm, "UnauthorizedCaller");
    });

    it("should revert with LoanNotActive if no active loan", async () => {
      const { cm, keeper, bob } = await loadFixture(deployFixture);
      await expect(cm.connect(keeper).checkLiquidation(bob.address))
        .to.be.revertedWithCustomError(cm, "LoanNotActive");
    });
  });

  // ── Yield harvest ──────────────────────────────────────────────────────────

  describe("harvestYield()", () => {
    async function withTwoLoans() {
      const fixture = await loadFixture(deployFixture);
      await deliverInitLoan(
        fixture.lzEndpoint, fixture.cm, fixture.dispatchBSC,
        fixture.alice.address, USDC_1000
      );
      await deliverInitLoan(
        fixture.lzEndpoint, fixture.cm, fixture.dispatchBSC,
        fixture.bob.address, USDC_1000 * 2n
      );
      return fixture;
    }

    it("should emit YieldHarvested event", async () => {
      const { cm, tropykus, keeper } = await withTwoLoans();

      // Simulate 5 % yield
      const rate = await tropykus.exchangeRate();
      await tropykus.setExchangeRate((rate * 105n) / 100n);

      await expect(cm.connect(keeper).harvestYield())
        .to.emit(cm, "YieldHarvested");
    });

    it("should add harvested yield to treasury cTokens", async () => {
      const { cm, tropykus, keeper } = await withTwoLoans();

      const treasuryBefore = await cm.cTokensTreasury();
      const rate = await tropykus.exchangeRate();
      await tropykus.setExchangeRate((rate * 105n) / 100n);

      await cm.connect(keeper).harvestYield();

      expect(await cm.cTokensTreasury()).to.be.gt(treasuryBefore);
    });

    it("should redeposit capital and update user cToken shares proportionally", async () => {
      const { cm, tropykus, keeper, alice, bob } = await withTwoLoans();

      const aliceCTBefore = await cm.cTokensPerLoan(alice.address);
      const bobCTBefore   = await cm.cTokensPerLoan(bob.address);

      // No yield — harvest should just re-balance at same exchange rate
      await cm.connect(keeper).harvestYield();

      const aliceCTAfter = await cm.cTokensPerLoan(alice.address);
      const bobCTAfter   = await cm.cTokensPerLoan(bob.address);

      // Ratio alice:bob should be preserved
      const ratioBefore = (aliceCTBefore * 1000n) / bobCTBefore;
      const ratioAfter  = (aliceCTAfter  * 1000n) / bobCTAfter;

      // Allow 1 unit of rounding difference in ratio * 1000
      const ratioDelta = ratioBefore > ratioAfter
        ? ratioBefore - ratioAfter
        : ratioAfter - ratioBefore;
      expect(ratioDelta).to.be.lte(2n);
    });

    it("should revert when called by non-keeper", async () => {
      const { cm, attacker } = await withTwoLoans();
      await expect(cm.connect(attacker).harvestYield())
        .to.be.revertedWithCustomError(cm, "UnauthorizedCaller");
    });
  });

  // ── Price oracle ───────────────────────────────────────────────────────────

  describe("getPriceRBTC()", () => {
    it("should return the normalised price (18 decimals)", async () => {
      const { cm } = await loadFixture(deployFixture);
      const price = await cm.getPriceRBTC();
      // $50,000 with 18 decimals
      expect(price).to.equal(BigInt(RBTC_PRICE_USD) * 10n ** 18n);
    });

    it("should revert if feed is stale", async () => {
      const { cm, chainlink } = await loadFixture(deployFixture);
      // Make it >1 hour old
      await chainlink.makeStale(3601);
      await expect(cm.getPriceRBTC()).to.be.revertedWithCustomError(cm, "PriceStale");
    });
  });

  // ── Admin ──────────────────────────────────────────────────────────────────

  describe("Admin functions", () => {
    it("owner can update keeper address", async () => {
      const { cm, bob, owner } = await loadFixture(deployFixture);
      await cm.connect(owner).setKeeper(bob.address);
      expect(await cm.keeperAddress()).to.equal(bob.address);
    });

    it("owner can update LTV", async () => {
      const { cm, owner } = await loadFixture(deployFixture);
      await cm.connect(owner).setLTV(70);
      expect(await cm.LTV()).to.equal(70n);
    });

    it("should revert on LTV = 0 or >= 100", async () => {
      const { cm, owner } = await loadFixture(deployFixture);
      await expect(cm.connect(owner).setLTV(0)).to.be.revertedWithCustomError(cm, "InvalidParameter");
      await expect(cm.connect(owner).setLTV(100)).to.be.revertedWithCustomError(cm, "InvalidParameter");
    });

    it("non-owner cannot change LTV", async () => {
      const { cm, attacker } = await loadFixture(deployFixture);
      await expect(cm.connect(attacker).setLTV(50)).to.be.reverted;
    });

    it("owner can pause and unpause", async () => {
      const { cm, owner } = await loadFixture(deployFixture);
      await cm.connect(owner).pause();
      expect(await cm.paused()).to.be.true;
      await cm.connect(owner).unpause();
      expect(await cm.paused()).to.be.false;
    });

    it("lzReceive reverts when paused", async () => {
      const { cm, lzEndpoint, alice, dispatchBSC, owner } =
        await loadFixture(deployFixture);
      await cm.connect(owner).pause();
      await expect(
        deliverInitLoan(lzEndpoint, cm, dispatchBSC, alice.address, USDC_1000)
      ).to.be.reverted;
    });
  });

  // ── MSG_BRIDGE_GAINS ───────────────────────────────────────────────────────

  describe("MSG_BRIDGE_GAINS", () => {
    it("should accumulate pendingUSDCGains", async () => {
      const { cm, lzEndpoint, dispatchBSC } = await loadFixture(deployFixture);
      const MSG_BRIDGE_GAINS = ethers.keccak256(ethers.toUtf8Bytes("MSG_BRIDGE_GAINS"));
      const usdcAmount       = 500n * 10n ** 6n;
      const payload          = ethers.AbiCoder.defaultAbiCoder().encode(
        ["bytes32", "uint256"],
        [MSG_BRIDGE_GAINS, usdcAmount]
      );
      const origin = {
        srcEid: LZ_BSC_EID,
        sender: ethers.zeroPadValue(dispatchBSC, 32),
        nonce:  1n,
      };

      await lzEndpoint.deliver(
        await cm.getAddress(), origin, ethers.id("gains-guid"),
        payload, ethers.ZeroAddress, "0x",
        { value: ethers.parseEther("0.001") }
      );

      expect(await cm.pendingUSDCGains()).to.equal(usdcAmount);
    });
  });
});

// helper to avoid importing chai-as-promised for anyValue
function anyValue() { return true; }
