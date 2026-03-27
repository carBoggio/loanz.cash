// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IVToken
/// @notice Minimal Venus vToken interface for idle yield operations.
interface IVToken {
    function mint(uint256 mintAmount) external returns (uint256);
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256);
    function balanceOf(address owner) external view returns (uint256);
    function balanceOfUnderlying(address owner) external returns (uint256);
    function exchangeRateStored() external view returns (uint256);
}
