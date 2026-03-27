// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ─── OpenZeppelin ─────────────────────────────────────────────────────────────
import { ReentrancyGuard } from "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import { Pausable }        from "@openzeppelin/contracts/security/Pausable.sol";
import { Ownable }         from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20 }          from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 }       from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

// ─── Internal ─────────────────────────────────────────────────────────────────
import { IUSDCPool } from "./interfaces/IUSDCPool.sol";
import { IVToken }   from "./interfaces/IVToken.sol";

/// @title  USDCPool
/// @author SatoshiLoan Protocol
/// @notice Manages the protocol's own USDC liquidity pool on BSC.
///         Completely isolated from Venus lending — Venus is only used
///         for idle yield on available (unlent) USDC.
///
/// @dev    Only the DispatchContract may call state-changing functions.
///         Owner can configure dispatch address, toggle yield, and pause.
contract USDCPool is IUSDCPool, ReentrancyGuard, Pausable, Ownable {
    using SafeERC20 for IERC20;

    // ─────────────────────────────────────────────────────────────────────────
    // State variables
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Per-user deposit tracking.
    mapping(address => uint256) public deposits;

    /// @notice Total USDC deposited by all users.
    uint256 public totalDeposited;

    /// @notice Total USDC currently locked in active loans.
    uint256 public totalLent;

    /// @notice Total USDC available for new loans (excl. lent amounts).
    uint256 public totalAvailable;

    /// @notice DispatchContract address — the only authorised caller.
    address public dispatchContract;

    /// @notice USDC token on BSC.
    IERC20 public immutable usdc;

    /// @notice Venus vUSDC market for idle yield.
    IVToken public immutable vUSDC;

    /// @notice Whether idle USDC is deposited in Venus for yield.
    bool public yieldEnabled;

    /// @notice Running total of USDC supplied to Venus (for yield calculation).
    uint256 public totalSuppliedToVenus;

    // ─────────────────────────────────────────────────────────────────────────
    // Modifiers
    // ─────────────────────────────────────────────────────────────────────────

    modifier onlyDispatch() {
        if (msg.sender != dispatchContract) revert OnlyDispatch(msg.sender);
        _;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Constructor
    // ─────────────────────────────────────────────────────────────────────────

    /// @param _usdc  USDC token address on BSC.
    /// @param _vUSDC Venus vUSDC market address on BSC.
    constructor(address _usdc, address _vUSDC) Ownable() {
        if (_usdc == address(0))  revert ZeroAddress();
        if (_vUSDC == address(0)) revert ZeroAddress();

        usdc  = IERC20(_usdc);
        vUSDC = IVToken(_vUSDC);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // State-changing functions (onlyDispatch)
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IUSDCPool
    function deposit(address user, uint256 amount)
        external
        onlyDispatch
        nonReentrant
        whenNotPaused
    {
        if (amount == 0) revert ZeroAmount();
        if (user == address(0)) revert ZeroAddress();

        // Effects
        deposits[user]  += amount;
        totalDeposited  += amount;
        totalAvailable  += amount;

        // Interaction: pull USDC from dispatch (must have prior approval)
        usdc.safeTransferFrom(msg.sender, address(this), amount);

        // Optionally supply to Venus for idle yield
        if (yieldEnabled) {
            _supplyToVenus(amount);
        }

        emit Deposited(user, amount);
    }

    /// @inheritdoc IUSDCPool
    function lockForLoan(address user, uint256 amount)
        external
        onlyDispatch
        nonReentrant
        whenNotPaused
    {
        if (amount == 0) revert ZeroAmount();
        if (amount > totalAvailable) revert InsufficientLiquidity(amount, totalAvailable);

        // If in Venus, withdraw first
        if (yieldEnabled) {
            _withdrawFromVenus(amount);
        }

        // Effects
        totalAvailable -= amount;
        totalLent      += amount;

        emit LockedForLoan(user, amount);
    }

    /// @inheritdoc IUSDCPool
    function releaseToUser(address user, uint256 amount)
        external
        onlyDispatch
        nonReentrant
        whenNotPaused
    {
        if (amount == 0) revert ZeroAmount();
        if (user == address(0)) revert ZeroAddress();
        if (amount > totalLent) revert InsufficientLentBalance(amount, totalLent);

        // Effects
        totalLent -= amount;

        // Interaction: transfer USDC to user
        usdc.safeTransfer(user, amount);

        emit ReleasedToUser(user, amount);
    }

    /// @inheritdoc IUSDCPool
    function returnFromRepay(uint256 amount)
        external
        onlyDispatch
        nonReentrant
        whenNotPaused
    {
        if (amount == 0) revert ZeroAmount();

        // Interaction: pull USDC back from dispatch
        usdc.safeTransferFrom(msg.sender, address(this), amount);

        // Effects
        totalLent      -= amount;
        totalAvailable += amount;

        // Optionally re-supply to Venus
        if (yieldEnabled) {
            _supplyToVenus(amount);
        }

        emit ReturnedFromRepay(amount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // View functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IUSDCPool
    function getAvailableLiquidity() external view returns (uint256) {
        return totalAvailable;
    }

    /// @inheritdoc IUSDCPool
    function getUserDeposit(address user) external view returns (uint256) {
        return deposits[user];
    }

    /// @inheritdoc IUSDCPool
    function getTotalYieldEarned() external view returns (uint256) {
        if (!yieldEnabled || totalSuppliedToVenus == 0) return 0;
        // Estimate based on exchange rate growth
        // This is an approximation; real yield would require balanceOfUnderlying call
        uint256 vTokenBalance = vUSDC.balanceOf(address(this));
        uint256 exchangeRate  = vUSDC.exchangeRateStored();
        // vToken balance * exchangeRate / 1e18 gives underlying in 18-dec scale
        // then divide by 1e12 to get USDC 6-dec
        uint256 currentValue = (vTokenBalance * exchangeRate) / (1e18 * 1e12);
        if (currentValue > totalSuppliedToVenus) {
            return currentValue - totalSuppliedToVenus;
        }
        return 0;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Owner administration
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Set the DispatchContract address.
    function setDispatchContract(address _dispatch) external onlyOwner {
        if (_dispatch == address(0)) revert ZeroAddress();
        emit DispatchContractUpdated(dispatchContract, _dispatch);
        dispatchContract = _dispatch;
    }

    /// @notice Toggle Venus idle yield on/off.
    /// @param  _enabled True to enable idle yield via Venus.
    function setYieldEnabled(bool _enabled) external onlyOwner {
        yieldEnabled = _enabled;
        emit YieldToggled(_enabled);
    }

    /// @notice Pause the pool (emergency stop).
    function pause() external onlyOwner { _pause(); }

    /// @notice Unpause the pool.
    function unpause() external onlyOwner { _unpause(); }

    /// @notice Rescue ERC-20 tokens accidentally sent to this contract.
    function rescueERC20(address token, uint256 amount) external onlyOwner {
        IERC20(token).safeTransfer(owner(), amount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Internal — Venus yield helpers
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Supply USDC to Venus vUSDC market.
    function _supplyToVenus(uint256 amount) internal {
        usdc.safeIncreaseAllowance(address(vUSDC), amount);
        uint256 result = vUSDC.mint(amount);
        if (result != 0) revert VenusOperationFailed();
        totalSuppliedToVenus += amount;
    }

    /// @dev Withdraw USDC from Venus vUSDC market.
    function _withdrawFromVenus(uint256 amount) internal {
        uint256 result = vUSDC.redeemUnderlying(amount);
        if (result != 0) revert VenusOperationFailed();
        if (totalSuppliedToVenus >= amount) {
            totalSuppliedToVenus -= amount;
        } else {
            totalSuppliedToVenus = 0;
        }
    }
}
