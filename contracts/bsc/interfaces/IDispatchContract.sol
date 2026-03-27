// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IDispatchContract
/// @notice External interface for DispatchContract — the BSC-side orchestrator.
interface IDispatchContract {
    // ─────────────────────────────────────────────────────────────────────────
    // Types
    // ─────────────────────────────────────────────────────────────────────────

    enum LoanStatus { PENDING, ACTIVE, REPAID, LIQUIDATED, CANCELLED }

    struct Loan {
        address user;
        uint256 usdcDeposited;
        uint256 usdcBorrowed;
        uint256 rbtcInsurance;
        LoanStatus status;
        uint256 openedAt;
        uint256 deadline;
        uint256 interestRate;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Errors
    // ─────────────────────────────────────────────────────────────────────────

    error InsufficientPoolLiquidity(uint256 requested, uint256 available);
    error LoanNotPending(address user);
    error LoanNotActive(address user);
    error NoActiveLoan(address user);
    error LoanAlreadyExists(address user);
    error PendingTimeoutNotReached(address user);
    error LoanHealthy(address user);
    error UnauthorizedCaller(address caller);
    error InvalidPayload(bytes32 messageType);
    error ZeroAmount();
    error ZeroAddress();
    error InvalidDuration(uint256 duration);
    error InsufficientRepayment(uint256 required, uint256 provided);
    error StargateCallFailed();
    error InsufficientProtocolFees(uint256 requested, uint256 available);

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event LoanPending(address indexed user, uint256 usdcAmount, uint256 deadline);
    event LoanActivated(address indexed user, uint256 usdcBorrowed);
    event LoanCancelled(address indexed user, string reason);
    event LoanRepaid(address indexed user, uint256 amount, uint256 interest);
    event LoanLiquidated(address indexed user);
    event GainsBridged(uint256 usdcAmount);
    event KeeperUpdated(address indexed oldKeeper, address indexed newKeeper);

    // ─────────────────────────────────────────────────────────────────────────
    // Functions
    // ─────────────────────────────────────────────────────────────────────────

    function initLoan(uint256 usdcAmount, uint256 durationDays) external;
    function repay(address user) external;
    function checkAndLiquidate(address user) external;
    function cancelPendingTimeout() external;
    function bridgeGainsToRSK(uint256 usdcAmount) external;
    function getLoan(address user) external view returns (Loan memory);
    function getPoolBalance() external view returns (uint256);
    function estimateLayerZeroFee() external view returns (uint256);
}
