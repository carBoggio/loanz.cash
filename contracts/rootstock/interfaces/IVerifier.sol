// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IVerifier
/// @notice External ZK proof verifier contract interface.
interface IVerifier {
    function verifyProof(
        bytes calldata proof,
        bytes32 nullifier,
        bytes32 commitment
    ) external view returns (bool);
}
