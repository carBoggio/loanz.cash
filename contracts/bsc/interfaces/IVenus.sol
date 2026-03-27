// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IVenus
/// @notice Minimal Venus Comptroller interface for BSC.
interface IVenusComptroller {
    function getAccountLiquidity(address account)
        external
        view
        returns (uint256 error, uint256 liquidity, uint256 shortfall);

    function enterMarkets(address[] calldata vTokens) external returns (uint256[] memory);
    function exitMarket(address vToken) external returns (uint256);
}
