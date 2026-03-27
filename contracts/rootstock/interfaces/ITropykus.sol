// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title ITropykus
/// @notice Interface for the Tropykus cRBTC lending pool (Compound V2 fork on Rootstock).
///         All amounts denominated in cToken units unless otherwise noted.
interface ITropykus {
    // ─────────────────────────────────────────────────────────────────────────
    // Write functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Deposit RBTC into the pool and mint cTokens to msg.sender.
    /// @dev    Send RBTC as msg.value. Returns 0 on success, non-zero on failure
    ///         (Compound error code convention).
    function mint() external payable returns (uint256);

    /// @notice Redeem `redeemTokens` cTokens and withdraw the underlying RBTC.
    /// @param  redeemTokens Amount of cTokens to burn.
    /// @return 0 on success, non-zero Compound error code on failure.
    function redeem(uint256 redeemTokens) external returns (uint256);

    /// @notice Redeem exactly `redeemAmount` of underlying RBTC.
    /// @param  redeemAmount Exact RBTC (wei) to withdraw.
    /// @return 0 on success, non-zero Compound error code on failure.
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256);

    // ─────────────────────────────────────────────────────────────────────────
    // View / pure functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice cToken balance of `owner`.
    /// @param  owner Address to query.
    /// @return cToken balance (18 decimals).
    function balanceOf(address owner) external view returns (uint256);

    /// @notice Underlying RBTC balance of `owner` (state-changing: accrues interest).
    /// @param  owner Address to query.
    /// @return Underlying RBTC amount (wei).
    function balanceOfUnderlying(address owner) external returns (uint256);

    /// @notice Current exchange rate: underlying per cToken (18 decimals, state-changing).
    /// @return Exchange rate scaled by 1e18.
    function exchangeRateCurrent() external returns (uint256);

    /// @notice Stored (last-accrued) exchange rate. Does not accrue interest.
    /// @return Exchange rate scaled by 1e18.
    function exchangeRateStored() external view returns (uint256);

    /// @notice Current supply rate per block (18 decimals).
    function supplyRatePerBlock() external view returns (uint256);

    /// @notice Total supply of cTokens (18 decimals).
    function totalSupply() external view returns (uint256);

    /// @notice Total amount of underlying currently borrowed.
    function totalBorrows() external view returns (uint256);

    /// @notice Cash (un-borrowed underlying) held by the contract.
    function getCash() external view returns (uint256);
}
