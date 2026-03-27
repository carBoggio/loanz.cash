// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { ITropykus } from "../rootstock/interfaces/ITropykus.sol";

/// @title MockTropykus
/// @notice Minimal Tropykus (Compound V2 fork) mock for unit/integration tests.
///         Exchange rate starts at 0.02 RBTC per cToken (50:1 cToken:RBTC ratio).
contract MockTropykus is ITropykus {

    uint256 public exchangeRate = 0.02 ether; // scaled 1e18: 2e16 RBTC per cToken

    mapping(address => uint256) private _balances;

    // Allow the mock to receive RBTC when redeeming
    receive() external payable {}

    // ─────────────────────────────────────────────────────────────────────────
    // ITropykus — write
    // ─────────────────────────────────────────────────────────────────────────

    function mint() external payable override returns (uint256) {
        uint256 cTokens = (msg.value * 1e18) / exchangeRate;
        _balances[msg.sender] += cTokens;
        return 0; // 0 = success (Compound convention)
    }

    function redeem(uint256 redeemTokens) external override returns (uint256) {
        require(_balances[msg.sender] >= redeemTokens, "MockTropykus: insufficient balance");
        uint256 rbtcAmount = (redeemTokens * exchangeRate) / 1e18;
        _balances[msg.sender] -= redeemTokens;
        (bool ok, ) = msg.sender.call{value: rbtcAmount}("");
        require(ok, "MockTropykus: RBTC transfer failed");
        return 0;
    }

    function redeemUnderlying(uint256 redeemAmount) external override returns (uint256) {
        uint256 cTokens = (redeemAmount * 1e18) / exchangeRate;
        require(_balances[msg.sender] >= cTokens, "MockTropykus: insufficient balance");
        _balances[msg.sender] -= cTokens;
        (bool ok, ) = msg.sender.call{value: redeemAmount}("");
        require(ok, "MockTropykus: RBTC transfer failed");
        return 0;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // ITropykus — view / state-changing reads
    // ─────────────────────────────────────────────────────────────────────────

    function balanceOf(address owner) external view override returns (uint256) {
        return _balances[owner];
    }

    function balanceOfUnderlying(address owner) external override returns (uint256) {
        return (_balances[owner] * exchangeRate) / 1e18;
    }

    function exchangeRateCurrent() external override returns (uint256) {
        return exchangeRate;
    }

    function exchangeRateStored() external view override returns (uint256) {
        return exchangeRate;
    }

    function supplyRatePerBlock() external pure override returns (uint256) {
        return 1e12; // 0.0001 % per block (mock value)
    }

    function totalSupply() external pure override returns (uint256) {
        return 0;
    }

    function totalBorrows() external pure override returns (uint256) {
        return 0;
    }

    function getCash() external view override returns (uint256) {
        return address(this).balance;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Test helpers
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Simulate yield accrual by increasing the exchange rate.
    /// @param  newRate New exchange rate (1e18 scale).
    function setExchangeRate(uint256 newRate) external {
        require(newRate > 0, "MockTropykus: zero rate");
        exchangeRate = newRate;
    }

    /// @notice Fund the mock with RBTC so redeems succeed.
    function fund() external payable {}
}
