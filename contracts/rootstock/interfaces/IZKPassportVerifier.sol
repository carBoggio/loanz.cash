// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IZKPassportVerifier
/// @notice Interface for ZK Passport on-chain verification.
///         One-time verification per address using nullifier tracking.
interface IZKPassportVerifier {
    // ─────────────────────────────────────────────────────────────────────────
    // Errors
    // ─────────────────────────────────────────────────────────────────────────

    error NullifierAlreadyUsed(bytes32 nullifier);
    error InvalidProof();
    error AlreadyVerified(address user);
    error NotVerified(address user);
    error ZeroAddress();

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event Verified(address indexed user, bytes32 indexed nullifier);
    event VerifierKeyUpdated(address indexed oldKey, address indexed newKey);

    // ─────────────────────────────────────────────────────────────────────────
    // Functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Verify a ZK Passport proof and mark the caller as verified.
    /// @param  proof      The ZK proof bytes.
    /// @param  nullifier  Unique nullifier to prevent double verification.
    /// @param  commitment Public commitment tied to the proof.
    function verify(bytes calldata proof, bytes32 nullifier, bytes32 commitment) external;

    /// @notice Check if an address has been verified.
    /// @param  user The address to check.
    /// @return True if verified.
    function isVerified(address user) external view returns (bool);

    /// @notice Revert if address is not verified. Used as a gate by other contracts.
    /// @param  user The address to check.
    function requireVerified(address user) external view;
}
