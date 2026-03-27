// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ─── OpenZeppelin ─────────────────────────────────────────────────────────────
import { Pausable } from "@openzeppelin/contracts/security/Pausable.sol";
import { Ownable }  from "@openzeppelin/contracts/access/Ownable.sol";

// ─── Internal ─────────────────────────────────────────────────────────────────
import { IZKPassportVerifier } from "./interfaces/IZKPassportVerifier.sol";
import { IVerifier }          from "./interfaces/IVerifier.sol";

/// @title  ZKPassportVerifier
/// @author SatoshiLoan Protocol
/// @notice Verifies ZK Passport proofs on-chain before allowing users to
///         interact with the protocol. One-time verification per address.
///
/// @dev    Uses a pluggable verifier contract that implements:
///           verifyProof(bytes proof, bytes32 nullifier, bytes32 commitment) → bool
///         Nullifiers prevent the same passport from verifying multiple addresses.
contract ZKPassportVerifier is IZKPassportVerifier, Pausable, Ownable {

    // ─────────────────────────────────────────────────────────────────────────
    // State variables
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Tracks which addresses have been verified.
    mapping(address => bool) public verified;

    /// @notice Tracks used nullifiers to prevent double verification.
    mapping(bytes32 => bool) public usedNullifiers;

    /// @notice Address of the ZK verifier contract.
    address public verifierKey;

    /// @notice Total number of verified addresses.
    uint256 public verifiedCount;

    // ─────────────────────────────────────────────────────────────────────────
    // Constructor
    // ─────────────────────────────────────────────────────────────────────────

    /// @param _verifierKey Address of the ZK proof verifier contract.
    constructor(address _verifierKey) Ownable() {
        if (_verifierKey == address(0)) revert ZeroAddress();
        verifierKey = _verifierKey;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Core functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IZKPassportVerifier
    function verify(
        bytes calldata proof,
        bytes32 nullifier,
        bytes32 commitment
    ) external whenNotPaused {
        // Checks
        if (verified[msg.sender]) revert AlreadyVerified(msg.sender);
        if (usedNullifiers[nullifier]) revert NullifierAlreadyUsed(nullifier);

        // Verify the ZK proof via external verifier
        bool valid = IVerifier(verifierKey).verifyProof(proof, nullifier, commitment);
        if (!valid) revert InvalidProof();

        // Effects
        verified[msg.sender] = true;
        usedNullifiers[nullifier] = true;
        verifiedCount++;

        emit Verified(msg.sender, nullifier);
    }

    /// @inheritdoc IZKPassportVerifier
    function isVerified(address user) external view returns (bool) {
        return verified[user];
    }

    /// @inheritdoc IZKPassportVerifier
    function requireVerified(address user) external view {
        if (!verified[user]) revert NotVerified(user);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Owner administration
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Update the verifier contract address.
    /// @param  _verifierKey New verifier address.
    function setVerifierKey(address _verifierKey) external onlyOwner {
        if (_verifierKey == address(0)) revert ZeroAddress();
        emit VerifierKeyUpdated(verifierKey, _verifierKey);
        verifierKey = _verifierKey;
    }

    /// @notice Pause verification (emergency stop).
    function pause() external onlyOwner { _pause(); }

    /// @notice Unpause verification.
    function unpause() external onlyOwner { _unpause(); }
}
