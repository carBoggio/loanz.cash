// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { AggregatorV3Interface } from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";

/// @title MockChainlinkAggregator
/// @notice Minimal Chainlink V3 aggregator mock for tests.
contract MockChainlinkAggregator is AggregatorV3Interface {

    int256  private _price;
    uint256 private _updatedAt;
    uint8   private _decimals;
    uint80  private _roundId;

    constructor(int256 initialPrice, uint8 dec) {
        _price     = initialPrice;
        _decimals  = dec;
        _updatedAt = block.timestamp;
        _roundId   = 1;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // AggregatorV3Interface
    // ─────────────────────────────────────────────────────────────────────────

    function decimals() external view override returns (uint8) {
        return _decimals;
    }

    function description() external pure override returns (string memory) {
        return "RBTC / USD";
    }

    function version() external pure override returns (uint256) {
        return 3;
    }

    function latestRoundData()
        external
        view
        override
        returns (
            uint80  roundId,
            int256  answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80  answeredInRound
        )
    {
        roundId        = _roundId;
        answer         = _price;
        startedAt      = _updatedAt;
        updatedAt      = _updatedAt;
        answeredInRound = _roundId;
    }

    function getRoundData(uint80 /* _roundId */)
        external
        view
        override
        returns (
            uint80  roundId,
            int256  answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80  answeredInRound
        )
    {
        roundId        = _roundId;
        answer         = _price;
        startedAt      = _updatedAt;
        updatedAt      = _updatedAt;
        answeredInRound = _roundId;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Test helpers
    // ─────────────────────────────────────────────────────────────────────────

    function setPrice(int256 newPrice) external {
        _price     = newPrice;
        _updatedAt = block.timestamp;
        _roundId++;
    }

    /// @notice Simulate a stale feed by backdating the timestamp.
    function makeStale(uint256 ageSeconds) external {
        _updatedAt = block.timestamp - ageSeconds;
    }

    function setUpdatedAt(uint256 ts) external {
        _updatedAt = ts;
    }
}
