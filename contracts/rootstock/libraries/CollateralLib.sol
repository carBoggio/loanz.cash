// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title CollateralLib
/// @notice Pure math helpers for collateral calculations used by CollateralManager.
///
/// Decimal conventions used throughout:
///   • USDC amounts     — 6 decimals  (e.g. 1 USDC = 1_000_000)
///   • RBTC amounts     — 18 decimals (wei, like ETH)
///   • Chainlink prices — 8 decimals  (standard Chainlink feed)
///   • Normalised price — 18 decimals (after normalisation)
///   • LTV / ratios     — plain integers, e.g. LTV = 60 means 60 %
library CollateralLib {

    // ─────────────────────────────────────────────────────────────────────────
    // Constants
    // ─────────────────────────────────────────────────────────────────────────

    uint256 internal constant USDC_DECIMALS = 1e6;
    uint256 internal constant PRICE_DECIMALS = 1e8;   // Chainlink
    uint256 internal constant WAD = 1e18;              // 18-decimal base
    uint256 internal constant LTV_DENOMINATOR = 100;  // LTV is expressed as a %

    // ─────────────────────────────────────────────────────────────────────────
    // Price normalisation
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Normalise a Chainlink price (8 dec) to 18 decimals.
    /// @param  rawPrice  Price returned by latestRoundData().answer (must be > 0).
    /// @param  feedDecimals  Decimals of the Chainlink feed (usually 8).
    /// @return price18  Price with 18 decimal precision.
    function normalisePrice(int256 rawPrice, uint8 feedDecimals)
        internal
        pure
        returns (uint256 price18)
    {
        require(rawPrice > 0, "CollateralLib: non-positive price");
        if (feedDecimals <= 18) {
            price18 = uint256(rawPrice) * (10 ** (18 - feedDecimals));
        } else {
            price18 = uint256(rawPrice) / (10 ** (feedDecimals - 18));
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Collateral sizing
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Calculate how much RBTC (wei) must be locked for a USDC loan.
    ///
    /// @dev  Derivation (using normalised 18-dec price):
    ///
    ///         usdcValue  = usdcAmount / 1e6          (in USD, float)
    ///         collateral = usdcValue / (LTV/100)     (over-collateralised USD value)
    ///         rbtcNeeded = collateral / (price / 1e18) (in RBTC, float)
    ///
    ///       Combining and keeping everything in integer arithmetic:
    ///
    ///         rbtcNeeded (wei) = usdcAmount * 100 * 1e30 / (LTV * price18)
    ///
    ///       where price18 is the 18-decimal normalised RBTC/USD price.
    ///
    /// @param  usdcAmount  USDC amount (6 decimals).
    /// @param  rbtcPrice18 RBTC/USD price normalised to 18 decimals.
    /// @param  ltv         Loan-to-value ratio as a plain integer (e.g. 60 for 60 %).
    /// @return rbtcNeeded  RBTC required in wei.
    function requiredCollateral(
        uint256 usdcAmount,
        uint256 rbtcPrice18,
        uint256 ltv
    ) internal pure returns (uint256 rbtcNeeded) {
        require(rbtcPrice18 > 0, "CollateralLib: zero price");
        require(ltv > 0 && ltv < 100, "CollateralLib: invalid LTV");
        // usdcAmount (6 dec) * 100 (ltv denominator) * 1e30
        // divided by ltv * rbtcPrice18 (18 dec)
        // net exponent: 6 + 0 + 30 - 18 = 18 → result in wei ✓
        rbtcNeeded = (usdcAmount * LTV_DENOMINATOR * 1e30) / (ltv * rbtcPrice18);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Collateral ratio check
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Compute the current collateral ratio in percentage points.
    ///
    /// @dev  ratio% = (rbtcCollateral_wei * rbtcPrice18 / 1e18) / (usdcAmount / 1e6) * 100
    ///            = rbtcCollateral * rbtcPrice18 * 100 * 1e6 / (1e18 * usdcAmount)
    ///            = rbtcCollateral * rbtcPrice18 * 100 / (1e12 * usdcAmount)
    ///
    ///       A ratio of 100 means exactly 1:1 coverage (undercollateralised).
    ///       At LTV 60 %, the opening ratio is ~167 %.
    ///
    /// @dev  Full derivation (rbtcPrice18 is already normalised to 18 decimals):
    ///         collateralUSD  = rbtcCollateral(wei) / 1e18 * rbtcPrice18(USD*1e18) / 1e18
    ///                        = rbtcCollateral * rbtcPrice18 / 1e36
    ///         loanUSD        = usdcAmount(6dec) / 1e6
    ///         ratio%         = collateralUSD / loanUSD * 100
    ///                        = rbtcCollateral * rbtcPrice18 * 100 * 1e6 / (1e36 * usdcAmount)
    ///                        = rbtcCollateral * rbtcPrice18 * 100 / (1e30 * usdcAmount)
    ///
    /// @param  rbtcCollateral  RBTC locked in wei.
    /// @param  rbtcPrice18     Current RBTC/USD price (18 decimals).
    /// @param  usdcAmount      USDC loan size (6 decimals).
    /// @return ratio           Collateral ratio in whole percentage points.
    function collateralRatio(
        uint256 rbtcCollateral,
        uint256 rbtcPrice18,
        uint256 usdcAmount
    ) internal pure returns (uint256 ratio) {
        if (usdcAmount == 0) return type(uint256).max;
        // net exponents: (18 + 18 + 0) - 30 - 6 = 0 → dimensionless percentage ✓
        ratio = (rbtcCollateral * rbtcPrice18 * LTV_DENOMINATOR) / (1e30 * usdcAmount);
    }

    /// @notice Returns true if the position is healthy (ratio >= threshold).
    /// @param  rbtcCollateral      RBTC locked in wei.
    /// @param  rbtcPrice18         Current RBTC/USD price (18 decimals).
    /// @param  usdcAmount          USDC loan size (6 decimals).
    /// @param  liquidationThreshold Minimum safe ratio in % (e.g. 110).
    function isHealthy(
        uint256 rbtcCollateral,
        uint256 rbtcPrice18,
        uint256 usdcAmount,
        uint256 liquidationThreshold
    ) internal pure returns (bool) {
        return collateralRatio(rbtcCollateral, rbtcPrice18, usdcAmount) >= liquidationThreshold;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Proportional cToken redistribution (used during yield harvest)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Recompute a user's cToken share after harvesting resets the pool.
    /// @param  userCTokens         User's old cToken balance.
    /// @param  oldTotalCapitalCT   Total capital cTokens before redeem.
    /// @param  newTotalCapitalCT   Total capital cTokens after redeposit.
    /// @return newUserCTokens      User's updated share.
    function proportionalShare(
        uint256 userCTokens,
        uint256 oldTotalCapitalCT,
        uint256 newTotalCapitalCT
    ) internal pure returns (uint256 newUserCTokens) {
        if (oldTotalCapitalCT == 0) return 0;
        newUserCTokens = (userCTokens * newTotalCapitalCT) / oldTotalCapitalCT;
    }
}
