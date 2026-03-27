// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ─── LayerZero V2 ────────────────────────────────────────────────────────────
import { OApp, Origin, MessagingFee, MessagingReceipt } from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";
import { OptionsBuilder } from "@layerzerolabs/oapp-evm/contracts/oapp/libs/OptionsBuilder.sol";

// ─── OpenZeppelin ─────────────────────────────────────────────────────────────
import { ReentrancyGuard } from "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import { Pausable } from "@openzeppelin/contracts/security/Pausable.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

// ─── Chainlink ────────────────────────────────────────────────────────────────
import { AggregatorV3Interface } from "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";

// ─── Internal ─────────────────────────────────────────────────────────────────
import { ITropykus } from "./interfaces/ITropykus.sol";
import { ICollateralManager } from "./interfaces/ICollateralManager.sol";
import { CollateralLib } from "./libraries/CollateralLib.sol";

/// @title  CollateralManager
/// @author SatoshiLoan Protocol
/// @notice Core Rootstock contract for the SatoshiLoan cross-chain lending protocol.
///
///         Responsibilities:
///           • Receives loan requests from DispatchContract (BSC) via LayerZero V2.
///           • Locks protocol-owned RBTC in Tropykus to generate yield.
///           • Monitors collateral health; executes liquidations.
///           • Returns RBTC capital on repay; treasury accumulates the yield.
///           • Harvests Tropykus yield periodically (callable by keeper).
///
/// @dev    Inheritance:
///           OApp         — LayerZero V2 messaging (includes Ownable)
///           ReentrancyGuard — prevents reentrancy on all RBTC-moving functions
///           Pausable     — emergency stop
///
///         Message type constants use keccak256 of string identifiers so that
///         new message types can be added without on-chain collision risk.
contract CollateralManager is OApp, ReentrancyGuard, Pausable, ICollateralManager {
    using OptionsBuilder for bytes;
    using SafeERC20 for IERC20;
    using CollateralLib for uint256;

    // ─────────────────────────────────────────────────────────────────────────
    // LayerZero message-type constants
    // ─────────────────────────────────────────────────────────────────────────

    bytes32 public constant MSG_INIT_LOAN    = keccak256("MSG_INIT_LOAN");
    bytes32 public constant MSG_REPAY        = keccak256("MSG_REPAY");
    bytes32 public constant MSG_CONFIRM      = keccak256("MSG_CONFIRM");
    bytes32 public constant MSG_LIQUIDATE    = keccak256("MSG_LIQUIDATE");
    bytes32 public constant MSG_BRIDGE_GAINS = keccak256("MSG_BRIDGE_GAINS");

    // ─────────────────────────────────────────────────────────────────────────
    // Protocol constants
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Gas limit granted to the LZ executor on BSC for each receive call.
    uint128 public constant LZ_RECEIVE_GAS = 300_000;

    /// @notice Minimum RBTC kept in contract as fee reserve for outgoing LZ messages.
    uint256 public constant MIN_FEE_RESERVE = 0.005 ether;

    /// @notice Maximum acceptable staleness for the Chainlink price feed.
    uint256 public constant PRICE_STALENESS_THRESHOLD = 1 hours;

    // ─────────────────────────────────────────────────────────────────────────
    // Immutable configuration (set in constructor, never changed)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Tropykus cRBTC pool address on RSK.
    address public immutable tropykus;

    /// @notice Chainlink RBTC/USD price feed on RSK.
    address public immutable chainlinkRBTCUSD;

    // ─────────────────────────────────────────────────────────────────────────
    // Mutable configuration (owner-controlled)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Authorised keeper bot that triggers liquidations and harvests.
    address public keeperAddress;

    /// @notice LayerZero endpoint ID for BSC.
    uint32 public BSC_CHAIN_ID;

    /// @notice Loan-to-value ratio (60 = 60 %).
    uint256 public LTV = 60;

    /// @notice Minimum collateral ratio before a loan can be liquidated (110 = 110 %).
    uint256 public LIQUIDATION_THRESHOLD = 110;

    /// @notice USDC token address on RSK (for MSG_BRIDGE_GAINS swap).
    address public usdcToken;

    /// @notice OpenOcean aggregation router on RSK (for USDC → RBTC swaps).
    address public openOceanRouter;

    // ─────────────────────────────────────────────────────────────────────────
    // Accounting state
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice cTokens in Tropykus belonging to the protocol treasury.
    uint256 public cTokensTreasury;

    /// @notice Total RBTC (wei) deposited in Tropykus as loan collateral (excl. treasury).
    uint256 public capitalEnTropykus;

    /// @notice Pending USDC gains received via MSG_BRIDGE_GAINS, awaiting swap.
    uint256 public pendingUSDCGains;

    // ─────────────────────────────────────────────────────────────────────────
    // Loan storage
    // ─────────────────────────────────────────────────────────────────────────

    mapping(address => Loan) public loans;

    /// @notice Maps each active user to their cToken balance in Tropykus.
    mapping(address => uint256) public cTokensPerLoan;

    /// @dev Ordered list of active borrowers — needed for proportional harvest.
    address[] private _activeUsers;

    /// @dev Index+1 of each user in _activeUsers (0 = not present).
    mapping(address => uint256) private _userIndex;

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event LoanInitiated(
        address indexed user,
        uint256 rbtcCollateral,
        uint256 cTokensMinted
    );
    event LoanClosed(
        address indexed user,
        uint256 rbtcReleased,
        uint256 yieldGenerated
    );
    event LiquidationTriggered(
        address indexed user,
        uint256 rbtcRecovered
    );
    event YieldHarvested(
        uint256 yieldAmount,
        uint256 newTreasuryTotal
    );
    event TreasuryRecharged(
        uint256 rbtcAdded,
        uint256 newTreasuryTotal
    );
    event ConfirmationSentToBSC(
        address indexed user,
        bool success
    );
    event GainsSwapped(
        uint256 usdcIn,
        uint256 rbtcOut,
        uint256 cTokensMinted
    );
    event KeeperUpdated(address indexed oldKeeper, address indexed newKeeper);
    event LTVUpdated(uint256 oldLTV, uint256 newLTV);
    event LiquidationThresholdUpdated(uint256 oldThreshold, uint256 newThreshold);

    // ─────────────────────────────────────────────────────────────────────────
    // Custom errors
    // ─────────────────────────────────────────────────────────────────────────

    error InsufficientReserve(uint256 required, uint256 available);
    error LoanNotActive(address user);
    error LoanAlreadyExists(address user);
    error UnauthorizedCaller(address caller);
    error PriceStale(uint256 lastUpdate);
    error InvalidPayload(bytes32 messageType);
    error TropykusCallFailed();
    error LoanHealthy(address user, uint256 currentRatio);
    error SwapFailed();
    error ZeroAddress();
    error InvalidParameter();

    // ─────────────────────────────────────────────────────────────────────────
    // Modifiers
    // ─────────────────────────────────────────────────────────────────────────

    modifier onlyKeeper() {
        if (msg.sender != keeperAddress) revert UnauthorizedCaller(msg.sender);
        _;
    }

    modifier validLoan(address user) {
        if (loans[user].status != LoanStatus.ACTIVE) revert LoanNotActive(user);
        _;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Constructor
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Deploy the CollateralManager.
    /// @param  _endpoint        LayerZero endpoint address on RSK.
    /// @param  _delegate        OApp delegate (typically the deployer / multisig).
    /// @param  _tropykus        Tropykus cRBTC pool on RSK.
    /// @param  _chainlinkFeed   Chainlink RBTC/USD feed on RSK.
    /// @param  _keeper          Initial keeper bot address.
    /// @param  _bscChainId      LayerZero chain ID for BSC.
    /// @param  _usdcToken       USDC token on RSK (for treasury recharge swaps).
    /// @param  _openOceanRouter OpenOcean aggregation router on RSK.
    constructor(
        address _endpoint,
        address _delegate,
        address _tropykus,
        address _chainlinkFeed,
        address _keeper,
        uint32  _bscChainId,
        address _usdcToken,
        address _openOceanRouter
    )
        OApp(_endpoint, _delegate)
    {
        if (_tropykus       == address(0)) revert ZeroAddress();
        if (_chainlinkFeed  == address(0)) revert ZeroAddress();
        if (_keeper         == address(0)) revert ZeroAddress();

        tropykus         = _tropykus;
        chainlinkRBTCUSD = _chainlinkFeed;
        keeperAddress    = _keeper;
        BSC_CHAIN_ID     = _bscChainId;
        usdcToken        = _usdcToken;
        openOceanRouter  = _openOceanRouter;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Receive RBTC (fee reserve deposits)
    // ─────────────────────────────────────────────────────────────────────────

    receive() external payable {}

    // ─────────────────────────────────────────────────────────────────────────
    // LayerZero — incoming messages
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Override lzReceive to add reentrancy protection on the public entry point.
    function lzReceive(
        Origin calldata _origin,
        bytes32 _guid,
        bytes calldata _message,
        address _executor,
        bytes calldata _extraData
    ) public payable virtual override nonReentrant {
        super.lzReceive(_origin, _guid, _message, _executor, _extraData);
    }

    /// @notice Dispatches incoming LayerZero messages from DispatchContract (BSC).
    ///         Only reachable after OApp validates the peer.
    function _lzReceive(
        Origin calldata /*_origin*/,
        bytes32 /*_guid*/,
        bytes calldata _message,
        address /*_executor*/,
        bytes calldata /*_extraData*/
    ) internal override whenNotPaused {
        // Decode message type from first 32 bytes
        bytes32 msgType = abi.decode(_message, (bytes32));

        if (msgType == MSG_INIT_LOAN) {
            _handleInitLoan(_message);
        } else if (msgType == MSG_REPAY) {
            _handleRepay(_message);
        } else if (msgType == MSG_BRIDGE_GAINS) {
            _handleBridgeGains(_message);
        } else {
            revert InvalidPayload(msgType);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Message handlers (internal)
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Handle MSG_INIT_LOAN: lock RBTC in Tropykus and confirm to BSC.
    function _handleInitLoan(bytes calldata _message) internal {
        (, address user, uint256 usdcAmount, uint256 deadline) =
            abi.decode(_message, (bytes32, address, uint256, uint256));

        // ── Guards ────────────────────────────────────────────────────────────
        if (loans[user].status == LoanStatus.ACTIVE) revert LoanAlreadyExists(user);
        if (user == address(0)) revert ZeroAddress();

        uint256 rbtcNeeded = getRequiredCollateral(usdcAmount);
        uint256 available  = address(this).balance;

        // Reserve enough RBTC for the outgoing LZ fee
        if (available < rbtcNeeded + MIN_FEE_RESERVE) {
            revert InsufficientReserve(rbtcNeeded + MIN_FEE_RESERVE, available);
        }

        // ── Effects (before external interactions) ────────────────────────────
        loans[user] = Loan({
            user:           user,
            usdcAmount:     usdcAmount,
            rbtcCollateral: rbtcNeeded,
            cTokensLocked:  0,             // updated after mint
            status:         LoanStatus.PENDING,
            openedAt:       block.timestamp,
            deadline:       deadline
        });
        _addActiveUser(user);

        // ── Interactions ──────────────────────────────────────────────────────
        uint256 cTokensBefore = ITropykus(tropykus).balanceOf(address(this));
        uint256 mintResult    = ITropykus(tropykus).mint{value: rbtcNeeded}();
        if (mintResult != 0) revert TropykusCallFailed();

        uint256 cTokensReceived = ITropykus(tropykus).balanceOf(address(this)) - cTokensBefore;

        // ── Update effects that require interaction output ─────────────────────
        loans[user].cTokensLocked = cTokensReceived;
        loans[user].status        = LoanStatus.ACTIVE;
        cTokensPerLoan[user]      = cTokensReceived;
        capitalEnTropykus        += rbtcNeeded;

        emit LoanInitiated(user, rbtcNeeded, cTokensReceived);

        // ── Send confirmation to BSC ───────────────────────────────────────────
        _sendConfirmation(user, rbtcNeeded, true);
    }

    /// @dev Handle MSG_REPAY: redeem user cTokens and close the loan.
    function _handleRepay(bytes calldata _message) internal {
        (, address user) = abi.decode(_message, (bytes32, address));
        _processRepay(user);
    }

    /// @dev Handle MSG_BRIDGE_GAINS: record incoming USDC for deferred swap.
    ///      The keeper executes the actual swap via swapGainsToRBTC().
    function _handleBridgeGains(bytes calldata _message) internal {
        (, uint256 usdcAmount) = abi.decode(_message, (bytes32, uint256));
        // USDC has already arrived in this contract via the bridge
        pendingUSDCGains += usdcAmount;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Keeper functions — external, onlyKeeper
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Check whether a loan is undercollateralised or expired, and liquidate.
    /// @param  user The borrower to inspect.
    function checkLiquidation(address user)
        external
        onlyKeeper
        nonReentrant
        whenNotPaused
        validLoan(user)
    {
        Loan storage loan = loans[user];
        uint256 rbtcPrice = getPriceRBTC();

        bool undercollateralised = !CollateralLib.isHealthy(
            loan.rbtcCollateral,
            rbtcPrice,
            loan.usdcAmount,
            LIQUIDATION_THRESHOLD
        );
        bool expired = block.timestamp > loan.deadline;

        if (!undercollateralised && !expired) {
            uint256 ratio = CollateralLib.collateralRatio(
                loan.rbtcCollateral,
                rbtcPrice,
                loan.usdcAmount
            );
            revert LoanHealthy(user, ratio);
        }

        emit LiquidationTriggered(user, loan.rbtcCollateral);
        _executeLiquidation(user);
    }

    /// @notice Harvest Tropykus yield: redeem all cTokens, split capital vs yield,
    ///         redeposit capital (proportionally redistributed), send yield to treasury.
    /// @dev    Gas cost scales with number of active borrowers. Suitable for keeper calls
    ///         with gas estimation. Consider pagination if borrower count grows large.
    function harvestYield()
        external
        onlyKeeper
        nonReentrant
        whenNotPaused
    {
        // ── Snapshot active users and capital cTokens ─────────────────────────
        address[] memory users = _activeUsers;
        uint256 userCount      = users.length;

        uint256 oldTotalCapitalCT = 0;
        for (uint256 i = 0; i < userCount; i++) {
            oldTotalCapitalCT += cTokensPerLoan[users[i]];
        }

        uint256 totalCTokens = oldTotalCapitalCT + cTokensTreasury;
        if (totalCTokens == 0) return; // nothing to harvest

        // ── Redeem all cTokens ────────────────────────────────────────────────
        uint256 rbtcBefore  = address(this).balance;
        uint256 redeemResult = ITropykus(tropykus).redeem(totalCTokens);
        if (redeemResult != 0) revert TropykusCallFailed();

        uint256 totalRBTC = address(this).balance - rbtcBefore;

        // ── Split: capital vs yield ────────────────────────────────────────────
        // capitalEnTropykus is the exact RBTC originally deposited as collateral.
        // Any surplus over that is yield.
        uint256 capitalRBTC = totalRBTC >= capitalEnTropykus ? capitalEnTropykus : totalRBTC;
        uint256 yieldRBTC   = totalRBTC > capitalEnTropykus ? totalRBTC - capitalEnTropykus : 0;

        // ── Redeposit capital → update user shares proportionally ─────────────
        uint256 newCapitalCT = 0;
        if (capitalRBTC > 0) {
            uint256 ctBefore  = ITropykus(tropykus).balanceOf(address(this));
            uint256 mintCapital = ITropykus(tropykus).mint{value: capitalRBTC}();
            if (mintCapital != 0) revert TropykusCallFailed();
            newCapitalCT = ITropykus(tropykus).balanceOf(address(this)) - ctBefore;
        }

        if (oldTotalCapitalCT > 0) {
            for (uint256 i = 0; i < userCount; i++) {
                address u = users[i];
                uint256 newShare = CollateralLib.proportionalShare(
                    cTokensPerLoan[u],
                    oldTotalCapitalCT,
                    newCapitalCT
                );
                cTokensPerLoan[u]      = newShare;
                loans[u].cTokensLocked = newShare;
            }
        }

        // ── Redeposit yield → treasury ────────────────────────────────────────
        // NOTE: the old cTokensTreasury was fully redeemed in step 1 above.
        //       We REPLACE (not accumulate) the treasury position with the
        //       freshly minted yield cTokens.
        uint256 yieldCT = 0;
        if (yieldRBTC > 0) {
            uint256 ctBefore2 = ITropykus(tropykus).balanceOf(address(this));
            ITropykus(tropykus).mint{value: yieldRBTC}();
            yieldCT = ITropykus(tropykus).balanceOf(address(this)) - ctBefore2;
        }
        cTokensTreasury = yieldCT; // assignment, not accumulation

        emit YieldHarvested(yieldRBTC, cTokensTreasury);
    }

    /// @notice Swap pending USDC gains to RBTC via OpenOcean and deposit into Tropykus.
    /// @param  usdcAmount     Exact USDC amount to swap (must not exceed pendingUSDCGains).
    /// @param  minRBTC        Minimum RBTC to receive (slippage protection).
    /// @param  swapCalldata   Off-chain generated calldata for OpenOcean router.
    function swapGainsToRBTC(
        uint256 usdcAmount,
        uint256 minRBTC,
        bytes calldata swapCalldata
    )
        external
        onlyKeeper
        nonReentrant
        whenNotPaused
    {
        require(usdcAmount > 0 && usdcAmount <= pendingUSDCGains, "Invalid amount");
        require(openOceanRouter != address(0), "Router not set");

        // Effects
        pendingUSDCGains -= usdcAmount;

        // Approve router
        IERC20(usdcToken).safeIncreaseAllowance(openOceanRouter, usdcAmount);

        uint256 rbtcBefore = address(this).balance;

        // Interaction: delegate swap to OpenOcean (calldata generated off-chain)
        (bool success, ) = openOceanRouter.call(swapCalldata);
        if (!success) revert SwapFailed();

        uint256 rbtcReceived = address(this).balance - rbtcBefore;
        require(rbtcReceived >= minRBTC, "Insufficient RBTC out");

        // Reset any residual allowance
        IERC20(usdcToken).safeDecreaseAllowance(openOceanRouter, 0);

        // Deposit RBTC yield into Tropykus → treasury
        uint256 ctBefore  = ITropykus(tropykus).balanceOf(address(this));
        uint256 mintResult = ITropykus(tropykus).mint{value: rbtcReceived}();
        if (mintResult != 0) revert TropykusCallFailed();
        uint256 newCT     = ITropykus(tropykus).balanceOf(address(this)) - ctBefore;
        cTokensTreasury  += newCT;

        emit TreasuryRecharged(rbtcReceived, cTokensTreasury);
        emit GainsSwapped(usdcAmount, rbtcReceived, newCT);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Internal — core logic
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Redeem user cTokens, close the loan, send yield to treasury.
    function _processRepay(address user) internal validLoan(user) {
        Loan storage loan = loans[user];

        uint256 cTokensToRedeem   = cTokensPerLoan[user];
        uint256 rbtcCollateral    = loan.rbtcCollateral;

        // ── Effects ────────────────────────────────────────────────────────────
        loan.status         = LoanStatus.REPAID;
        cTokensPerLoan[user] = 0;
        capitalEnTropykus   -= rbtcCollateral;
        _removeActiveUser(user);

        // ── Interaction: redeem from Tropykus ─────────────────────────────────
        uint256 rbtcBefore    = address(this).balance;
        uint256 redeemResult  = ITropykus(tropykus).redeem(cTokensToRedeem);
        if (redeemResult != 0) revert TropykusCallFailed();

        uint256 rbtcReturned  = address(this).balance - rbtcBefore;

        // ── Yield goes to treasury (redeposit into Tropykus) ──────────────────
        uint256 yieldRBTC = rbtcReturned > rbtcCollateral
            ? rbtcReturned - rbtcCollateral
            : 0;

        if (yieldRBTC > 0) {
            uint256 ctBefore  = ITropykus(tropykus).balanceOf(address(this));
            ITropykus(tropykus).mint{value: yieldRBTC}();
            uint256 newCT     = ITropykus(tropykus).balanceOf(address(this)) - ctBefore;
            cTokensTreasury  += newCT;
        }

        emit LoanClosed(user, rbtcCollateral, yieldRBTC);
    }

    /// @dev Redeem cTokens, mark loan liquidated, notify BSC.
    function _executeLiquidation(address user) internal {
        Loan storage loan = loans[user];

        uint256 cTokensToRedeem = cTokensPerLoan[user];
        uint256 rbtcCollateral  = loan.rbtcCollateral;

        // ── Effects ────────────────────────────────────────────────────────────
        loan.status          = LoanStatus.LIQUIDATED;
        cTokensPerLoan[user] = 0;
        capitalEnTropykus   -= rbtcCollateral;
        _removeActiveUser(user);

        // ── Interaction: redeem from Tropykus ─────────────────────────────────
        uint256 rbtcBefore   = address(this).balance;
        uint256 redeemResult = ITropykus(tropykus).redeem(cTokensToRedeem);
        if (redeemResult != 0) revert TropykusCallFailed();

        uint256 rbtcRecovered = address(this).balance - rbtcBefore;

        // ── Notify BSC via LayerZero ───────────────────────────────────────────
        bytes memory payload = abi.encode(MSG_LIQUIDATE, user, rbtcRecovered);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(BSC_CHAIN_ID, payload, options, false);
        _lzSend(BSC_CHAIN_ID, payload, options, fee, payable(address(this)));
    }

    /// @dev Send loan-confirmation message to DispatchContract on BSC.
    function _sendConfirmation(address user, uint256 rbtcLocked, bool success) internal {
        bytes memory payload = abi.encode(MSG_CONFIRM, user, rbtcLocked, success);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(BSC_CHAIN_ID, payload, options, false);
        _lzSend(BSC_CHAIN_ID, payload, options, fee, payable(address(this)));
        emit ConfirmationSentToBSC(user, success);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Price oracle
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Returns RBTC/USD price normalised to 18 decimals.
    ///         Reverts if the feed is stale or returns a non-positive price.
    function getPriceRBTC() public view returns (uint256) {
        AggregatorV3Interface feed = AggregatorV3Interface(chainlinkRBTCUSD);
        (
            uint80  roundId,
            int256  answer,
            ,
            uint256 updatedAt,
            uint80  answeredInRound
        ) = feed.latestRoundData();

        if (answer <= 0)                              revert PriceStale(updatedAt);
        if (updatedAt < block.timestamp - PRICE_STALENESS_THRESHOLD) revert PriceStale(updatedAt);
        if (answeredInRound < roundId)                revert PriceStale(updatedAt);

        uint8 feedDecimals = feed.decimals();
        return CollateralLib.normalisePrice(answer, feedDecimals);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // View helpers
    // ─────────────────────────────────────────────────────────────────────────

    function getRequiredCollateral(uint256 usdcAmount) public view returns (uint256) {
        return CollateralLib.requiredCollateral(usdcAmount, getPriceRBTC(), LTV);
    }

    function getActiveLoan(address user) external view returns (Loan memory) {
        return loans[user];
    }

    /// @notice Returns current treasury holdings in cToken units.
    function getTreasuryValue() external view returns (uint256) {
        return cTokensTreasury;
    }

    /// @notice Returns the list of currently active borrowers.
    function getActiveUsers() external view returns (address[] memory) {
        return _activeUsers;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // OApp overrides
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Override _payNative so the contract pays LZ fees from its own RBTC
    ///      balance (the fee reserve) rather than from msg.value.
    ///      The default OAppSender implementation requires msg.value == fee,
    ///      which breaks when _lzSend is called internally (e.g. from _lzReceive).
    function _payNative(uint256 _nativeFee) internal virtual override returns (uint256) {
        if (address(this).balance < _nativeFee) {
            revert InsufficientReserve(_nativeFee, address(this).balance);
        }
        return _nativeFee;
    }

    /// @notice Quote the LZ fee for sending a confirmation to BSC.
    ///         Useful off-chain to ensure the contract has sufficient fee reserve.
    function quoteConfirmFee(address user, uint256 rbtcLocked) external view returns (uint256 nativeFee) {
        bytes memory payload = abi.encode(MSG_CONFIRM, user, rbtcLocked, true);
        bytes memory options = OptionsBuilder.newOptions().addExecutorLzReceiveOption(
            LZ_RECEIVE_GAS, 0
        );
        MessagingFee memory fee = _quote(BSC_CHAIN_ID, payload, options, false);
        nativeFee = fee.nativeFee;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Owner administration
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Update the keeper address.
    function setKeeper(address _keeper) external onlyOwner {
        if (_keeper == address(0)) revert ZeroAddress();
        emit KeeperUpdated(keeperAddress, _keeper);
        keeperAddress = _keeper;
    }

    /// @notice Update the LTV ratio (1–99 %).
    function setLTV(uint256 _ltv) external onlyOwner {
        if (_ltv == 0 || _ltv >= 100) revert InvalidParameter();
        emit LTVUpdated(LTV, _ltv);
        LTV = _ltv;
    }

    /// @notice Update the liquidation threshold (must be > 100 %).
    function setLiquidationThreshold(uint256 _threshold) external onlyOwner {
        if (_threshold <= 100) revert InvalidParameter();
        emit LiquidationThresholdUpdated(LIQUIDATION_THRESHOLD, _threshold);
        LIQUIDATION_THRESHOLD = _threshold;
    }

    /// @notice Update the OpenOcean router address.
    function setOpenOceanRouter(address _router) external onlyOwner {
        openOceanRouter = _router;
    }

    /// @notice Update the USDC token address on RSK.
    function setUSDCToken(address _usdc) external onlyOwner {
        usdcToken = _usdc;
    }

    /// @notice Update the LayerZero chain ID for BSC.
    function setBSCChainId(uint32 _chainId) external onlyOwner {
        BSC_CHAIN_ID = _chainId;
    }

    /// @notice Pause the contract (emergency stop).
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Unpause the contract.
    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Withdraw stuck RBTC (e.g. excess fee reserve) to owner.
    /// @param  amount RBTC in wei to withdraw.
    function withdrawFeeReserve(uint256 amount) external onlyOwner nonReentrant {
        require(amount <= address(this).balance, "Insufficient balance");
        (bool ok, ) = owner().call{value: amount}("");
        require(ok, "Transfer failed");
    }

    /// @notice Rescue ERC-20 tokens accidentally sent to this contract.
    function rescueERC20(address token, uint256 amount) external onlyOwner {
        IERC20(token).safeTransfer(owner(), amount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Internal — active user tracking (O(1) insert/remove)
    // ─────────────────────────────────────────────────────────────────────────

    function _addActiveUser(address user) internal {
        if (_userIndex[user] != 0) return; // already tracked
        _activeUsers.push(user);
        _userIndex[user] = _activeUsers.length; // store index+1
    }

    function _removeActiveUser(address user) internal {
        uint256 indexPlusOne = _userIndex[user];
        if (indexPlusOne == 0) return;

        uint256 index     = indexPlusOne - 1;
        uint256 lastIndex = _activeUsers.length - 1;

        if (index != lastIndex) {
            address lastUser        = _activeUsers[lastIndex];
            _activeUsers[index]     = lastUser;
            _userIndex[lastUser]    = indexPlusOne; // same slot
        }

        _activeUsers.pop();
        delete _userIndex[user];
    }
}
