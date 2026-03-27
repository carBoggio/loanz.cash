// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title MockVUSDC
/// @notice Minimal Venus vUSDC mock for testing idle yield.
///         Simulates a Compound V2-style cToken market for USDC.
contract MockVUSDC {
    IERC20 public usdc;

    /// @notice Exchange rate scaled by 1e18. Starts at 0.02 (1 vUSDC = 0.02 USDC).
    uint256 public exchangeRate = 0.02e18;

    mapping(address => uint256) private _balances;

    constructor(address _usdc) {
        usdc = IERC20(_usdc);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Write — Compound V2 interface
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Supply USDC and receive vUSDC tokens.
    /// @param  mintAmount USDC to supply.
    /// @return 0 on success (Compound convention).
    function mint(uint256 mintAmount) external returns (uint256) {
        usdc.transferFrom(msg.sender, address(this), mintAmount);
        // Scale USDC (6 dec) to 18 dec for exchange rate math
        uint256 vTokens = (mintAmount * 1e18 * 1e12) / exchangeRate;
        _balances[msg.sender] += vTokens;
        return 0;
    }

    /// @notice Redeem vUSDC tokens for underlying USDC.
    /// @param  redeemTokens vUSDC to burn.
    /// @return 0 on success.
    function redeem(uint256 redeemTokens) external returns (uint256) {
        require(_balances[msg.sender] >= redeemTokens, "MockVUSDC: insufficient balance");
        _balances[msg.sender] -= redeemTokens;
        // Scale back from 18 dec to USDC 6 dec
        uint256 usdcAmount = (redeemTokens * exchangeRate) / (1e18 * 1e12);
        usdc.transfer(msg.sender, usdcAmount);
        return 0;
    }

    /// @notice Redeem exact underlying USDC amount.
    /// @param  redeemAmount USDC to withdraw.
    /// @return 0 on success.
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256) {
        uint256 vTokens = (redeemAmount * 1e18 * 1e12) / exchangeRate;
        require(_balances[msg.sender] >= vTokens, "MockVUSDC: insufficient balance");
        _balances[msg.sender] -= vTokens;
        usdc.transfer(msg.sender, redeemAmount);
        return 0;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // View
    // ─────────────────────────────────────────────────────────────────────────

    function balanceOf(address owner) external view returns (uint256) {
        return _balances[owner];
    }

    function balanceOfUnderlying(address owner) external view returns (uint256) {
        return (_balances[owner] * exchangeRate) / (1e18 * 1e12);
    }

    function exchangeRateCurrent() external view returns (uint256) {
        return exchangeRate;
    }

    function exchangeRateStored() external view returns (uint256) {
        return exchangeRate;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Test helpers
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Simulate yield accrual by increasing the exchange rate.
    function setExchangeRate(uint256 newRate) external {
        require(newRate > 0, "MockVUSDC: zero rate");
        exchangeRate = newRate;
    }
}
