// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IUSDCPool
/// @notice Interface for the SatoshiLoan USDC liquidity pool on BSC.
///         Only callable by the DispatchContract.
interface IUSDCPool {
    // ─────────────────────────────────────────────────────────────────────────
    // Errors
    // ─────────────────────────────────────────────────────────────────────────

    error OnlyDispatch(address caller);
    error InsufficientLiquidity(uint256 requested, uint256 available);
    error InsufficientLentBalance(uint256 requested, uint256 lent);
    error ZeroAmount();
    error ZeroAddress();
    error VenusOperationFailed();

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event Deposited(address indexed user, uint256 amount);
    event LockedForLoan(address indexed user, uint256 amount);
    event ReleasedToUser(address indexed user, uint256 amount);
    event ReturnedFromRepay(uint256 amount);
    event YieldToggled(bool enabled);
    event DispatchContractUpdated(address indexed oldDispatch, address indexed newDispatch);

    // ─────────────────────────────────────────────────────────────────────────
    // State-changing functions (onlyDispatch)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Record a user deposit into the pool.
    /// @param  user   The depositor address.
    /// @param  amount USDC amount (6 decimals).
    function deposit(address user, uint256 amount) external;

    /// @notice Lock USDC from available liquidity for a new loan.
    /// @param  user   The borrower address (for accounting).
    /// @param  amount USDC to lock.
    function lockForLoan(address user, uint256 amount) external;

    /// @notice Release USDC to a user (loan activation or refund).
    /// @param  user   Recipient address.
    /// @param  amount USDC to transfer.
    function releaseToUser(address user, uint256 amount) external;

    /// @notice Return USDC from a repaid loan back into the pool.
    /// @param  amount USDC returned.
    function returnFromRepay(uint256 amount) external;

    // ─────────────────────────────────────────────────────────────────────────
    // View functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Returns the USDC available for new loans.
    function getAvailableLiquidity() external view returns (uint256);

    /// @notice Returns the total USDC deposited by a specific user.
    function getUserDeposit(address user) external view returns (uint256);

    /// @notice Returns the estimated yield earned from Venus idle deposits.
    function getTotalYieldEarned() external view returns (uint256);
}
