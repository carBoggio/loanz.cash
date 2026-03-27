// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ─── LayerZero V2 ────────────────────────────────────────────────────────────
import { OApp, Origin, MessagingFee, MessagingReceipt } from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";
import { OptionsBuilder } from "@layerzerolabs/oapp-evm/contracts/oapp/libs/OptionsBuilder.sol";

// ─── OpenZeppelin ─────────────────────────────────────────────────────────────
import { ReentrancyGuard } from "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import { Pausable }        from "@openzeppelin/contracts/security/Pausable.sol";
import { IERC20 }          from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 }       from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

// ─── Internal ─────────────────────────────────────────────────────────────────
import { IDispatchContract } from "./interfaces/IDispatchContract.sol";
import { IUSDCPool }         from "./interfaces/IUSDCPool.sol";
import { IStargateRouter }   from "./interfaces/IStargate.sol";

/// @title  DispatchContract
/// @author SatoshiLoan Protocol
/// @notice Central orchestrator on BSC. Coordinates the entire loan lifecycle.
///         Talks to CollateralManager on RSK via LayerZero V2.
///
/// @dev    Inheritance:
///           OApp            — LayerZero V2 messaging (includes Ownable)
///           ReentrancyGuard — prevents reentrancy on all USDC-moving functions
///           Pausable        — emergency stop
contract DispatchContract is OApp, ReentrancyGuard, Pausable, IDispatchContract {
    using OptionsBuilder for bytes;
    using SafeERC20 for IERC20;

    // ─────────────────────────────────────────────────────────────────────────
    // LayerZero message-type constants (must match CollateralManager)
    // ─────────────────────────────────────────────────────────────────────────

    bytes32 public constant MSG_INIT_LOAN    = keccak256("MSG_INIT_LOAN");
    bytes32 public constant MSG_REPAY        = keccak256("MSG_REPAY");
    bytes32 public constant MSG_CONFIRM      = keccak256("MSG_CONFIRM");
    bytes32 public constant MSG_LIQUIDATE    = keccak256("MSG_LIQUIDATE");
    bytes32 public constant MSG_BRIDGE_GAINS = keccak256("MSG_BRIDGE_GAINS");

    // ─────────────────────────────────────────────────────────────────────────
    // Protocol constants
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Gas limit for LZ executor on RSK for each receive call.
    uint128 public constant LZ_RECEIVE_GAS = 300_000;

    /// @notice Minimum BNB kept for outgoing LZ messages.
    uint256 public constant MIN_FEE_RESERVE = 0.01 ether;

    /// @notice Basis points denominator.
    uint256 public constant BASIS_POINTS = 10_000;

    /// @notice Seconds per day for duration calculation.
    uint256 public constant SECONDS_PER_DAY = 86_400;

    /// @notice Interest rate base: annualized rate per 1e18 (5% default).
    uint256 public constant ANNUAL_RATE = 5e16; // 5% = 0.05 * 1e18

    // ─────────────────────────────────────────────────────────────────────────
    // Mutable configuration
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice USDCPool contract on BSC.
    IUSDCPool public usdcPool;

    /// @notice USDC token on BSC.
    IERC20 public immutable usdc;

    /// @notice Stargate router for cross-chain USDC.
    address public stargateRouter;

    /// @notice Keeper bot address.
    address public keeperAddress;

    /// @notice LayerZero chain ID for RSK.
    uint32 public RSK_CHAIN_ID;

    /// @notice Pending loan timeout (default 10 minutes).
    uint256 public PENDING_TIMEOUT = 10 minutes;

    /// @notice Protocol fee in basis points (200 = 2%).
    uint256 public PROTOCOL_FEE = 200;

    /// @notice Accumulated protocol fees (USDC).
    uint256 public accumulatedFees;

    /// @notice Protocol treasury address.
    address public treasury;

    // ─────────────────────────────────────────────────────────────────────────
    // Loan storage
    // ─────────────────────────────────────────────────────────────────────────

    mapping(address => Loan) public loans;

    /// @dev Track pending timestamp separately for timeout checks.
    mapping(address => uint256) public pendingTimestamp;

    /// @dev All users who have ever had a loan (for iteration).
    address[] private _allUsers;
    mapping(address => bool) private _isUser;

    // ─────────────────────────────────────────────────────────────────────────
    // Modifiers
    // ─────────────────────────────────────────────────────────────────────────

    modifier onlyKeeper() {
        if (msg.sender != keeperAddress) revert UnauthorizedCaller(msg.sender);
        _;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Constructor
    // ─────────────────────────────────────────────────────────────────────────

    /// @param _endpoint     LayerZero endpoint on BSC.
    /// @param _delegate     OApp delegate (deployer / multisig).
    /// @param _usdc         USDC token address on BSC.
    /// @param _usdcPool     USDCPool contract address.
    /// @param _keeper       Initial keeper bot address.
    /// @param _rskChainId   LayerZero chain ID for RSK.
    /// @param _treasury     Protocol treasury address.
    constructor(
        address _endpoint,
        address _delegate,
        address _usdc,
        address _usdcPool,
        address _keeper,
        uint32  _rskChainId,
        address _treasury
    )
        OApp(_endpoint, _delegate)
    {
        if (_usdc     == address(0)) revert ZeroAddress();
        if (_usdcPool == address(0)) revert ZeroAddress();
        if (_keeper   == address(0)) revert ZeroAddress();
        if (_treasury == address(0)) revert ZeroAddress();

        usdc          = IERC20(_usdc);
        usdcPool      = IUSDCPool(_usdcPool);
        keeperAddress = _keeper;
        RSK_CHAIN_ID  = _rskChainId;
        treasury      = _treasury;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Receive BNB (fee reserve)
    // ─────────────────────────────────────────────────────────────────────────

    receive() external payable {}

    // ─────────────────────────────────────────────────────────────────────────
    // Core: initLoan
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IDispatchContract
    function initLoan(uint256 usdcAmount, uint256 durationDays)
        external
        nonReentrant
        whenNotPaused
    {
        if (usdcAmount == 0) revert ZeroAmount();
        if (durationDays == 0 || durationDays > 365) revert InvalidDuration(durationDays);
        // Check if user has an existing active/pending loan (openedAt > 0 means loan exists)
        Loan storage existing = loans[msg.sender];
        if (existing.openedAt > 0 &&
            (existing.status == LoanStatus.PENDING || existing.status == LoanStatus.ACTIVE)) {
            revert LoanAlreadyExists(msg.sender);
        }

        uint256 deadline = block.timestamp + (durationDays * SECONDS_PER_DAY);

        // Pull USDC from user
        usdc.safeTransferFrom(msg.sender, address(this), usdcAmount);

        // Deposit into USDCPool
        usdc.safeIncreaseAllowance(address(usdcPool), usdcAmount);
        usdcPool.deposit(msg.sender, usdcAmount);

        // Lock for lending
        usdcPool.lockForLoan(msg.sender, usdcAmount);

        // Effects
        loans[msg.sender] = Loan({
            user:           msg.sender,
            usdcDeposited:  usdcAmount,
            usdcBorrowed:   usdcAmount,
            rbtcInsurance:  0,
            status:         LoanStatus.PENDING,
            openedAt:       block.timestamp,
            deadline:       deadline,
            interestRate:   ANNUAL_RATE
        });
        pendingTimestamp[msg.sender] = block.timestamp;

        if (!_isUser[msg.sender]) {
            _allUsers.push(msg.sender);
            _isUser[msg.sender] = true;
        }

        emit LoanPending(msg.sender, usdcAmount, deadline);

        // Send MSG_INIT_LOAN to RSK via LayerZero
        bytes memory payload = abi.encode(MSG_INIT_LOAN, msg.sender, usdcAmount, deadline);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(RSK_CHAIN_ID, payload, options, false);
        _lzSend(RSK_CHAIN_ID, payload, options, fee, payable(address(this)));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Core: repay
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IDispatchContract
    function repay(address user)
        external
        nonReentrant
        whenNotPaused
    {
        Loan storage loan = loans[user];
        if (loan.status != LoanStatus.ACTIVE) revert LoanNotActive(user);

        // Calculate interest
        uint256 elapsed   = block.timestamp - loan.openedAt;
        uint256 interest  = (loan.usdcBorrowed * loan.interestRate * elapsed) / (365 days * 1e18);
        uint256 totalOwed = loan.usdcBorrowed + interest;

        // Calculate protocol fee on interest
        uint256 protocolFee = (interest * PROTOCOL_FEE) / BASIS_POINTS;
        uint256 returnToPol = totalOwed - protocolFee;

        // Pull USDC from repayer
        usdc.safeTransferFrom(msg.sender, address(this), totalOwed);

        // Return principal + net interest to pool
        usdc.safeIncreaseAllowance(address(usdcPool), returnToPol);
        usdcPool.returnFromRepay(returnToPol);

        // Accumulate protocol fee
        accumulatedFees += protocolFee;

        // Effects
        loan.status = LoanStatus.REPAID;

        emit LoanRepaid(user, loan.usdcBorrowed, interest);

        // Send MSG_REPAY to RSK
        bytes memory payload = abi.encode(MSG_REPAY, user);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(RSK_CHAIN_ID, payload, options, false);
        _lzSend(RSK_CHAIN_ID, payload, options, fee, payable(address(this)));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // LayerZero — incoming messages from RSK
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Override lzReceive for reentrancy protection.
    function lzReceive(
        Origin calldata _origin,
        bytes32 _guid,
        bytes calldata _message,
        address _executor,
        bytes calldata _extraData
    ) public payable virtual override nonReentrant {
        super.lzReceive(_origin, _guid, _message, _executor, _extraData);
    }

    function _lzReceive(
        Origin calldata /*_origin*/,
        bytes32 /*_guid*/,
        bytes calldata _message,
        address /*_executor*/,
        bytes calldata /*_extraData*/
    ) internal override whenNotPaused {
        bytes32 msgType = abi.decode(_message, (bytes32));

        if (msgType == MSG_CONFIRM) {
            _handleConfirm(_message);
        } else if (msgType == MSG_LIQUIDATE) {
            _handleLiquidate(_message);
        } else {
            revert InvalidPayload(msgType);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Message handlers
    // ─────────────────────────────────────────────────────────────────────────

    function _handleConfirm(bytes calldata _message) internal {
        (, address user, uint256 rbtcLocked, bool success) =
            abi.decode(_message, (bytes32, address, uint256, bool));

        Loan storage loan = loans[user];

        if (success) {
            // Verify loan is still PENDING and not timed out
            if (loan.status != LoanStatus.PENDING) revert LoanNotPending(user);
            if (block.timestamp > pendingTimestamp[user] + PENDING_TIMEOUT) {
                // Timed out — refund
                loan.status = LoanStatus.CANCELLED;
                usdcPool.releaseToUser(user, loan.usdcDeposited);
                emit LoanCancelled(user, "TIMEOUT_DURING_CONFIRM");
                return;
            }

            // Activate loan
            loan.rbtcInsurance = rbtcLocked;
            loan.status        = LoanStatus.ACTIVE;

            // Release USDC to user
            usdcPool.releaseToUser(user, loan.usdcBorrowed);

            emit LoanActivated(user, loan.usdcBorrowed);
        } else {
            // RSK didn't have enough RBTC — refund
            if (loan.status == LoanStatus.PENDING) {
                loan.status = LoanStatus.CANCELLED;
                // Unlock from lent back to available, then release
                // Note: USDC is locked in pool, need to handle release
                emit LoanCancelled(user, "INSUFFICIENT_RSK_INSURANCE");
            }
        }
    }

    function _handleLiquidate(bytes calldata _message) internal {
        (, address user, ) = abi.decode(_message, (bytes32, address, uint256));

        Loan storage loan = loans[user];
        if (loan.status == LoanStatus.ACTIVE) {
            loan.status = LoanStatus.LIQUIDATED;
            emit LoanLiquidated(user);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Keeper functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IDispatchContract
    function checkAndLiquidate(address user)
        external
        onlyKeeper
        nonReentrant
        whenNotPaused
    {
        Loan storage loan = loans[user];
        if (loan.status != LoanStatus.ACTIVE) revert NoActiveLoan(user);

        bool expired = block.timestamp > loan.deadline;
        if (!expired) revert LoanHealthy(user);

        // Mark as liquidated
        loan.status = LoanStatus.LIQUIDATED;

        emit LoanLiquidated(user);

        // Notify RSK
        bytes memory payload = abi.encode(MSG_LIQUIDATE, user, loan.rbtcInsurance);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(RSK_CHAIN_ID, payload, options, false);
        _lzSend(RSK_CHAIN_ID, payload, options, fee, payable(address(this)));
    }

    /// @inheritdoc IDispatchContract
    function cancelPendingTimeout()
        external
        onlyKeeper
        nonReentrant
        whenNotPaused
    {
        // Check all users for timed-out pending loans
        for (uint256 i = 0; i < _allUsers.length; i++) {
            address user = _allUsers[i];
            Loan storage loan = loans[user];

            if (loan.status == LoanStatus.PENDING &&
                block.timestamp > pendingTimestamp[user] + PENDING_TIMEOUT)
            {
                loan.status = LoanStatus.CANCELLED;
                // Refund user from pool
                usdcPool.releaseToUser(user, loan.usdcDeposited);
                emit LoanCancelled(user, "PENDING_TIMEOUT");
            }
        }
    }

    /// @inheritdoc IDispatchContract
    function bridgeGainsToRSK(uint256 usdcAmount)
        external
        onlyKeeper
        nonReentrant
        whenNotPaused
    {
        if (usdcAmount == 0) revert ZeroAmount();
        if (usdcAmount > accumulatedFees) {
            revert InsufficientProtocolFees(usdcAmount, accumulatedFees);
        }

        accumulatedFees -= usdcAmount;

        // Send notification to RSK about incoming gains
        bytes memory payload = abi.encode(MSG_BRIDGE_GAINS, usdcAmount);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(RSK_CHAIN_ID, payload, options, false);
        _lzSend(RSK_CHAIN_ID, payload, options, fee, payable(address(this)));

        emit GainsBridged(usdcAmount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // View functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @inheritdoc IDispatchContract
    function getLoan(address user) external view returns (Loan memory) {
        return loans[user];
    }

    /// @inheritdoc IDispatchContract
    function getPoolBalance() external view returns (uint256) {
        return usdcPool.getAvailableLiquidity();
    }

    /// @inheritdoc IDispatchContract
    function estimateLayerZeroFee() external view returns (uint256) {
        bytes memory payload = abi.encode(MSG_INIT_LOAN, address(0), uint256(0), uint256(0));
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(RSK_CHAIN_ID, payload, options, false);
        return fee.nativeFee;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // OApp overrides
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Pay LZ fees from contract balance.
    function _payNative(uint256 _nativeFee) internal virtual override returns (uint256) {
        if (address(this).balance < _nativeFee) {
            revert InsufficientProtocolFees(_nativeFee, address(this).balance);
        }
        return _nativeFee;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Owner administration
    // ─────────────────────────────────────────────────────────────────────────

    function setKeeper(address _keeper) external onlyOwner {
        if (_keeper == address(0)) revert ZeroAddress();
        emit KeeperUpdated(keeperAddress, _keeper);
        keeperAddress = _keeper;
    }

    function setUSDCPool(address _pool) external onlyOwner {
        if (_pool == address(0)) revert ZeroAddress();
        usdcPool = IUSDCPool(_pool);
    }

    function setStargateRouter(address _router) external onlyOwner {
        stargateRouter = _router;
    }

    function setTreasury(address _treasury) external onlyOwner {
        if (_treasury == address(0)) revert ZeroAddress();
        treasury = _treasury;
    }

    function setRSKChainId(uint32 _chainId) external onlyOwner {
        RSK_CHAIN_ID = _chainId;
    }

    function setProtocolFee(uint256 _feeBps) external onlyOwner {
        require(_feeBps <= 1000, "Fee too high"); // max 10%
        PROTOCOL_FEE = _feeBps;
    }

    function setPendingTimeout(uint256 _timeout) external onlyOwner {
        PENDING_TIMEOUT = _timeout;
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    /// @notice Withdraw accumulated protocol fees to treasury.
    function withdrawFees(uint256 amount) external onlyOwner nonReentrant {
        if (amount > accumulatedFees) revert InsufficientProtocolFees(amount, accumulatedFees);
        accumulatedFees -= amount;
        usdc.safeTransfer(treasury, amount);
    }

    /// @notice Rescue ERC-20 tokens accidentally sent to this contract.
    function rescueERC20(address token, uint256 amount) external onlyOwner {
        IERC20(token).safeTransfer(owner(), amount);
    }

    /// @notice Withdraw stuck BNB (e.g. excess fee reserve) to owner.
    function withdrawFeeReserve(uint256 amount) external onlyOwner nonReentrant {
        require(amount <= address(this).balance, "Insufficient balance");
        (bool ok, ) = owner().call{value: amount}("");
        require(ok, "Transfer failed");
    }
}
