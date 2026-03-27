import { ethers } from "hardhat";
import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import {
  ZKPassportVerifier,
  MockZKVerifier,
} from "../../typechain-types";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Valid proof: first byte is 0x01 */
function validProof(): string {
  return "0x01" + "00".repeat(31);
}

/** Invalid proof: first byte is 0x00 */
function invalidProof(): string {
  return "0x00" + "00".repeat(31);
}

/** Random nullifier */
function randomNullifier(): string {
  return ethers.keccak256(ethers.randomBytes(32));
}

/** Random commitment */
function randomCommitment(): string {
  return ethers.keccak256(ethers.randomBytes(32));
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────────────

async function deployFixture() {
  const [owner, alice, bob, attacker]: SignerWithAddress[] =
    await ethers.getSigners();

  // Deploy MockZKVerifier
  const MockFactory = await ethers.getContractFactory("MockZKVerifier");
  const mockVerifier = (await MockFactory.deploy()) as MockZKVerifier;

  // Deploy ZKPassportVerifier
  const ZKFactory = await ethers.getContractFactory("ZKPassportVerifier");
  const zkVerifier = (await ZKFactory.deploy(
    await mockVerifier.getAddress()
  )) as ZKPassportVerifier;

  return { zkVerifier, mockVerifier, owner, alice, bob, attacker };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("ZKPassportVerifier", function () {
  // ── verify ─────────────────────────────────────────────────────────────────

  describe("verify", function () {
    it("valid proof verifies address", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);
      const nullifier = randomNullifier();
      const commitment = randomCommitment();

      await zkVerifier.connect(alice).verify(validProof(), nullifier, commitment);

      expect(await zkVerifier.verified(alice.address)).to.be.true;
      expect(await zkVerifier.verifiedCount()).to.equal(1);
    });

    it("emits Verified event", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);
      const nullifier = randomNullifier();
      const commitment = randomCommitment();

      await expect(zkVerifier.connect(alice).verify(validProof(), nullifier, commitment))
        .to.emit(zkVerifier, "Verified")
        .withArgs(alice.address, nullifier);
    });

    it("duplicate nullifier rejected", async function () {
      const { zkVerifier, alice, bob } = await loadFixture(deployFixture);
      const nullifier = randomNullifier();
      const commitment = randomCommitment();

      await zkVerifier.connect(alice).verify(validProof(), nullifier, commitment);

      await expect(
        zkVerifier.connect(bob).verify(validProof(), nullifier, randomCommitment())
      ).to.be.revertedWithCustomError(zkVerifier, "NullifierAlreadyUsed");
    });

    it("invalid proof rejected", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      await expect(
        zkVerifier.connect(alice).verify(invalidProof(), randomNullifier(), randomCommitment())
      ).to.be.revertedWithCustomError(zkVerifier, "InvalidProof");
    });

    it("empty proof rejected", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      await expect(
        zkVerifier.connect(alice).verify("0x", randomNullifier(), randomCommitment())
      ).to.be.revertedWithCustomError(zkVerifier, "InvalidProof");
    });

    it("already verified address rejected", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      await zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment());

      await expect(
        zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment())
      ).to.be.revertedWithCustomError(zkVerifier, "AlreadyVerified");
    });

    it("increments verifiedCount for each new verification", async function () {
      const { zkVerifier, alice, bob } = await loadFixture(deployFixture);

      await zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment());
      await zkVerifier.connect(bob).verify(validProof(), randomNullifier(), randomCommitment());

      expect(await zkVerifier.verifiedCount()).to.equal(2);
    });
  });

  // ── isVerified ─────────────────────────────────────────────────────────────

  describe("isVerified", function () {
    it("returns false before verification", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      expect(await zkVerifier.isVerified(alice.address)).to.be.false;
    });

    it("returns true after verification", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      await zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment());

      expect(await zkVerifier.isVerified(alice.address)).to.be.true;
    });
  });

  // ── requireVerified ────────────────────────────────────────────────────────

  describe("requireVerified", function () {
    it("reverts for unverified address", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      await expect(zkVerifier.requireVerified(alice.address))
        .to.be.revertedWithCustomError(zkVerifier, "NotVerified");
    });

    it("passes for verified address", async function () {
      const { zkVerifier, alice } = await loadFixture(deployFixture);

      await zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment());

      await expect(zkVerifier.requireVerified(alice.address)).to.not.be.reverted;
    });
  });

  // ── Admin ──────────────────────────────────────────────────────────────────

  describe("admin", function () {
    it("owner can update verifier key", async function () {
      const { zkVerifier, owner, alice } = await loadFixture(deployFixture);

      await expect(zkVerifier.connect(owner).setVerifierKey(alice.address))
        .to.emit(zkVerifier, "VerifierKeyUpdated");

      expect(await zkVerifier.verifierKey()).to.equal(alice.address);
    });

    it("non-owner cannot update verifier key", async function () {
      const { zkVerifier, attacker, alice } = await loadFixture(deployFixture);

      await expect(zkVerifier.connect(attacker).setVerifierKey(alice.address))
        .to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("setVerifierKey reverts on zero address", async function () {
      const { zkVerifier, owner } = await loadFixture(deployFixture);

      await expect(zkVerifier.connect(owner).setVerifierKey(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(zkVerifier, "ZeroAddress");
    });

    it("owner can pause and unpause", async function () {
      const { zkVerifier, owner, alice } = await loadFixture(deployFixture);

      await zkVerifier.connect(owner).pause();

      await expect(
        zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment())
      ).to.be.revertedWith("Pausable: paused");

      await zkVerifier.connect(owner).unpause();

      await expect(
        zkVerifier.connect(alice).verify(validProof(), randomNullifier(), randomCommitment())
      ).to.not.be.reverted;
    });
  });

  // ── Constructor ────────────────────────────────────────────────────────────

  describe("constructor", function () {
    it("reverts on zero verifier address", async function () {
      const ZKFactory = await ethers.getContractFactory("ZKPassportVerifier");

      await expect(ZKFactory.deploy(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(
          await ZKFactory.deploy(await (await ethers.getContractFactory("MockZKVerifier")).deploy().then(c => c.getAddress())),
          "ZeroAddress"
        );
    });
  });
});
