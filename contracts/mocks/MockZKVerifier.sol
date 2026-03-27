// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MockZKVerifier
/// @notice Mock ZK proof verifier for testing.
///         Accepts proofs where first byte is 0x01, rejects where first byte is 0x00.
contract MockZKVerifier {
    /// @notice Verify a ZK proof.
    /// @param  proof      The proof bytes.
    /// @param  nullifier  The nullifier (unused in mock, but part of interface).
    /// @param  commitment The commitment (unused in mock, but part of interface).
    /// @return valid True if the proof is valid.
    function verifyProof(
        bytes calldata proof,
        bytes32 nullifier,
        bytes32 commitment
    ) external pure returns (bool valid) {
        // Suppress unused variable warnings
        nullifier;
        commitment;

        if (proof.length == 0) return false;
        return proof[0] == 0x01;
    }
}
