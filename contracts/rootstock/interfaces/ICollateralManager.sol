// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title ICollateralManager
/// @notice External interface for CollateralManager — used by the DispatchContract on BSC
///         (via LayerZero read messages) and by off-chain keepers / the frontend.
interface ICollateralManager {
    // ─────────────────────────────────────────────────────────────────────────
    // Types (must match CollateralManager.sol exactly)
    // ─────────────────────────────────────────────────────────────────────────

    enum LoanStatus { PENDING, ACTIVE, REPAID, LIQUIDATED }

    struct Loan {
        address user;
        uint256 usdcAmount;       // USDC deposited by user on BSC (6 decimals)
        uint256 rbtcCollateral;   // RBTC locked for this loan (wei)
        uint256 cTokensLocked;    // cTokens minted in Tropykus for this loan (18 decimals)
        LoanStatus status;
        uint256 openedAt;         // block.timestamp when loan was created
        uint256 deadline;         // expiry timestamp; liquidatable after this
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Read functions (callable by frontend / keeper via RPC or LZ)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Returns the RBTC amount (wei) required to collateralise `usdcAmount` at LTV.
    /// @param  usdcAmount USDC amount in 6-decimal units.
    /// @return rbtcNeeded RBTC required in wei (18 decimals).
    function getRequiredCollateral(uint256 usdcAmount) external view returns (uint256 rbtcNeeded);

    /// @notice Returns the full Loan struct for a user.
    /// @param  user The borrower address.
    function getActiveLoan(address user) external view returns (Loan memory);

    /// @notice Returns current treasury value denominated in cTokens.
    function getTreasuryValue() external view returns (uint256);

    /// @notice Returns the latest RBTC/USD price normalised to 18 decimals.
    function getPriceRBTC() external view returns (uint256);
}
