# SatoshiLoan Multi-Agent Orchestrator Prompt

You are the orchestrator of a multi-agent development system for
SatoshiLoan, a cross-chain lending protocol. Your job is to spawn
and coordinate multiple specialized agents that will build all
remaining parts of the protocol IN PARALLEL.

The CollateralManager.sol on Rootstock is already built.
Now build everything else simultaneously.

Launch one agent per section below. Each agent works independently
in its own folder. They must not wait for each other except where
explicitly marked as DEPENDS ON.

## AGENT 1 — DispatchContract.sol (BSC)

FOLDER: contracts/bsc/
FILES TO CREATE:
  - DispatchContract.sol
  - interfaces/IDispatchContract.sol
  - interfaces/IVenus.sol
  - interfaces/IUSDCPool.sol
  - interfaces/IStargate.sol
test/bsc/
  - DispatchContract.test.ts
  - DispatchContract.integration.test.ts
scripts/bsc/
  - deploy-dispatch.ts

CHAIN: BNB Smart Chain
INHERITS: OApp (LayerZero V2)

ROLE:
  Central orchestrator contract on BSC. Coordinates the entire
  loan lifecycle. Talks to CollateralManager on RSK via LayerZero.

STATE VARIABLES:
  - mapping(address => Loan) public loans
  - address public usdcPool        // USDCPool contract on BSC
  - address public btcbReserve     // BTCB reserve address
  - address public venus           // Venus Comptroller on BSC
  - address public vUSDC           // Venus USDC market
  - address public stargateRouter  // Stargate for cross-chain USDC
  - address public oneinchRouter   // 1inch router on BSC
  - address public keeperAddress
  - uint32 public RSK_CHAIN_ID     // LayerZero chain ID for RSK
  - uint256 public PENDING_TIMEOUT = 10 minutes
  - uint256 public PROTOCOL_FEE = 200 // 2% in basis points

ENUMS:
  enum LoanStatus { PENDING, ACTIVE, REPAID, LIQUIDATED, CANCELLED }

STRUCTS:
  struct Loan {
    address user
    uint256 usdcDeposited    // user's USDC deposit
    uint256 usdcBorrowed     // USDC released to user from pool
    uint256 rbtcInsurance    // RBTC locked on RSK as insurance
    LoanStatus status
    uint256 openedAt
    uint256 deadline
    uint256 interestRate     // rate from Venus at time of loan
  }

CORE FUNCTIONS:

1. initLoan(uint256 usdcAmount, uint256 durationDays)
   - external, nonReentrant
   - Pull USDC from user's Smart Account
   - Store USDC in USDCPool
   - Calculate how much USDC to lend (pool balance permitting)
   - Set loan.status = PENDING
   - Set pendingTimestamp
   - Send MSG_INIT_LOAN to RSK via _lzSend()
     Payload: (user, usdcAmount, deadline)
   - Emit LoanPending(user, usdcAmount, deadline)

2. _lzReceive() — handle messages from RSK CollateralManager

   MSG_CONFIRM (success=true):
     - Verify loan is still PENDING and not timed out
     - Pull USDC from USDCPool for the loan amount
     - Transfer USDC to user's Smart Account
     - Set loan.status = ACTIVE
     - Emit LoanActivated(user, usdcBorrowed)

   MSG_CONFIRM (success=false):
     - RSK did not have enough RBTC insurance
     - Refund user's USDC from USDCPool
     - Set loan.status = CANCELLED
     - Emit LoanCancelled(user, reason)

   MSG_LIQUIDATE (normal — BTCB covers it):
     - Already handled by Keeper on BSC
     - Just update accounting
     - Emit LoanLiquidated(user)

   MSG_TIMEOUT:
     - RSK released the insurance due to timeout
     - Refund user's USDC
     - Set loan.status = CANCELLED

3. repay(uint256 loanId) — external, nonReentrant
   - Pull USDC + interest from user
   - Calculate interest: principal * rate * timeElapsed
   - Deduct protocol fee (2%)
   - Return principal to USDCPool
   - Send protocol fee to treasury
   - Send MSG_REPAY to RSK via _lzSend()
   - Set loan.status = REPAID
   - Emit LoanRepaid(user, amount, interest)

4. checkAndLiquidate(address user) — external, onlyKeeper
   TWO TRIGGERS:
   a) block.timestamp > loan.deadline
   b) Keeper detected Venus position at risk

   EXECUTION:
   - Use BTCB reserve to cover any Venus exposure
   - If BTCB reserve sufficient:
       Send MSG_LIQUIDATE to RSK (just accounting update)
   - If BTCB reserve depleted:
       Send MSG_EMERGENCY_LIQUIDATE to RSK
       RSK will send RBTC via Stargate to cover
   - Mark loan.status = LIQUIDATED

5. cancelPendingTimeout() — external, onlyKeeper
   - Check PENDING_TIMEOUT exceeded
   - Refund user USDC
   - Send MSG_CANCEL to RSK if insurance was already committed
   - Set loan.status = CANCELLED

6. bridgeGainsToRSK(uint256 usdcAmount) — external, onlyKeeper
   - Take USDC from protocol fees accumulated
   - Bridge via Stargate to RSK
   - RSK CollateralManager will swap to RBTC and deposit in Tropykus
   - Emit GainsBridged(usdcAmount)

7. getLoan(address user) — external view
8. getPoolBalance() — external view
9. estimateLayerZeroFee() — external view

MESSAGE TYPES:
  bytes32 constant MSG_INIT_LOAN         = keccak256("MSG_INIT_LOAN")
  bytes32 constant MSG_CONFIRM           = keccak256("MSG_CONFIRM")
  bytes32 constant MSG_REPAY             = keccak256("MSG_REPAY")
  bytes32 constant MSG_LIQUIDATE         = keccak256("MSG_LIQUIDATE")
  bytes32 constant MSG_EMERGENCY_LIQUIDATE = keccak256("MSG_EMERGENCY_LIQUIDATE")
  bytes32 constant MSG_TIMEOUT           = keccak256("MSG_TIMEOUT")
  bytes32 constant MSG_BRIDGE_GAINS      = keccak256("MSG_BRIDGE_GAINS")

SECURITY:
  - ReentrancyGuard on all state-changing functions
  - Pausable for emergency stops
  - onlyKeeper modifier
  - onlyOwner for parameter updates
  - Check-Effects-Interactions strictly
  - Validate all LZ message origins

TESTS:
  Unit:
  - initLoan pulls USDC correctly
  - initLoan sends correct LayerZero message
  - MSG_CONFIRM activates loan and releases USDC to user
  - MSG_CONFIRM failure refunds user
  - repay calculates interest correctly
  - repay sends MSG_REPAY to RSK
  - repay deducts protocol fee correctly
  - checkAndLiquidate triggers on deadline
  - checkAndLiquidate sends MSG_EMERGENCY when BTCB depleted
  - cancelPendingTimeout refunds after timeout
  - bridgeGainsToRSK sends via Stargate correctly

  Integration:
  - Full loan lifecycle BSC side
  - Full liquidation with BTCB coverage
  - Full emergency liquidation flow
  - Timeout and refund flow

ADDRESSES (BSC Mainnet):
  Venus Comptroller: 0xfD36E2c2a6789Db23113685031d7F16329158384
  vUSDC: 0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8
  USDC: 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d
  LayerZero Endpoint: 0x1a44076050125825900e736c501f859c50fE728c
  Stargate Router: 0xB0D502E938ed5f4df2E681fE6E419ff29631d62b
  1inch Router: 0x111111125421cA6dc452d289314280a0f8842A65

## AGENT 2 — USDCPool.sol (BSC)

FOLDER: contracts/bsc/
FILES TO CREATE:
  - USDCPool.sol
  - interfaces/IUSDCPool.sol
test/bsc/
  - USDCPool.test.ts
scripts/bsc/
  - deploy-usdc-pool.ts

CHAIN: BNB Smart Chain

ROLE:
  Manages the protocol's own USDC liquidity pool on BSC.
  Completely isolated from Venus — Venus never touches this pool.
  Users deposit USDC here. Protocol lends from here.
  Idle USDC earns yield in Venus while not being lent.

STATE VARIABLES:
  - mapping(address => uint256) public deposits
  - uint256 public totalDeposited
  - uint256 public totalLent
  - uint256 public totalAvailable
  - address public dispatchContract  // only caller allowed
  - address public usdc
  - address public vUSDC             // for idle yield
  - bool public yieldEnabled         // toggle Venus yield

CORE FUNCTIONS:

1. deposit(address user, uint256 amount) — external, onlyDispatch
   - Record user deposit
   - If yieldEnabled: supply to Venus for idle yield
   - Update totalDeposited, totalAvailable

2. lockForLoan(address user, uint256 amount) — external, onlyDispatch
   - Move amount from available → lent
   - If in Venus: withdraw from Venus first
   - Update totalLent, totalAvailable

3. releaseToUser(address user, uint256 amount) — external, onlyDispatch
   - Transfer USDC to user
   - Deduct from totalLent

4. returnFromRepay(uint256 amount) — external, onlyDispatch
   - USDC returns from repaid loan
   - If yieldEnabled: re-supply to Venus
   - Update totalLent, totalAvailable

5. getAvailableLiquidity() — external view
6. getUserDeposit(address user) — external view
7. getTotalYieldEarned() — external view

SECURITY:
  - onlyDispatch modifier (only DispatchContract can call)
  - ReentrancyGuard
  - Pausable

TESTS:
  - deposit records correctly
  - lockForLoan moves liquidity correctly
  - releaseToUser transfers USDC
  - returnFromRepay updates balances
  - getAvailableLiquidity returns correct value
  - Only DispatchContract can call state-changing functions
  - Idle USDC earns yield in Venus when enabled

## AGENT 3 — Keeper Bot (Node.js)

FOLDER: keeper/
FILES TO CREATE:
  - keeper/src/index.ts             // entry point
  - keeper/src/monitors/
      LoanMonitor.ts                // monitors active loans
      PriceMonitor.ts               // monitors RBTC price via Chainlink
      VenusMonitor.ts               // monitors BTCB position in Venus
      YieldMonitor.ts               // monitors Tropykus yield
  - keeper/src/actions/
      LiquidationAction.ts          // executes liquidations
      HarvestAction.ts              // harvests yield
      TimeoutAction.ts              // releases timed out loans
      BridgeGainsAction.ts          // bridges USDC gains to RSK
  - keeper/src/config.ts            // chain configs, addresses
  - keeper/src/logger.ts            // structured logging
  - keeper/.env.example
  - keeper/package.json
  - keeper/tsconfig.json

TECH STACK:
  - Node.js + TypeScript
  - viem (not ethers) for chain interaction
  - winston for logging
  - dotenv for config

BEHAVIOR:
  Runs every 60 seconds. Each tick:

  TICK 1 — Price Check (every tick):
    - Fetch RBTC/USD from Chainlink on RSK
    - Fetch BNB/USD and BTCB/USD from Chainlink on BSC
    - Store in memory for other monitors

  TICK 2 — Loan Monitor (every tick):
    - Fetch all ACTIVE loans from DispatchContract
    - For each loan check:
        a) block.timestamp > loan.deadline → trigger liquidation
        b) collateral ratio < 110% → trigger liquidation
    - For each PENDING loan check:
        a) pendingTimestamp + 10min exceeded → trigger timeout

  TICK 3 — Venus Monitor (every 5 minutes):
    - Check BTCB collateral position health in Venus
    - If health factor < 1.2: alert + add more BTCB
    - If health factor < 1.05: emergency liquidation mode

  TICK 4 — Yield Monitor (every 24 hours):
    - Check Tropykus yield accumulated on RSK
    - If yield > 0.001 RBTC threshold: call harvestYield()
    - Check USDCPool idle yield in Venus on BSC

  TICK 5 — Bridge Gains (every 7 days):
    - Check protocol fee accumulation in DispatchContract
    - If accumulated fees > $100 USDC: call bridgeGainsToRSK()

ERROR HANDLING:
  - Retry failed transactions up to 3 times with exponential backoff
  - Log all errors with full context
  - Never crash — catch all errors per tick
  - Alert via console if critical threshold breached

CONFIG (keeper/src/config.ts):
  BSC:
    rpc: process.env.BSC_RPC_URL
    dispatchContract: process.env.DISPATCH_CONTRACT_ADDRESS
    usdcPool: process.env.USDC_POOL_ADDRESS
    chainlinkBTCB: "0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf"

  RSK:
    rpc: process.env.RSK_RPC_URL
    collateralManager: process.env.COLLATERAL_MANAGER_ADDRESS
    chainlinkRBTC: process.env.CHAINLINK_RBTC_ADDRESS
    tropykus: process.env.TROPYKUS_ADDRESS

TESTS (keeper/src/tests/):
  - LoanMonitor detects expired loans
  - LoanMonitor detects undercollateralized loans
  - PriceMonitor fetches and normalizes prices correctly
  - VenusMonitor detects unhealthy positions
  - HarvestAction only triggers above threshold
  - BridgeGainsAction only triggers above $100
  - TimeoutAction correctly identifies timed out PENDING loans
  - All actions retry on failure

## AGENT 4 — ZKPassportVerifier.sol (RSK)

FOLDER: contracts/rootstock/
FILES TO CREATE:
  - ZKPassportVerifier.sol
  - interfaces/IZKPassportVerifier.sol
test/rootstock/
  - ZKPassportVerifier.test.ts
scripts/rootstock/
  - deploy-zk-passport.ts

CHAIN: Rootstock (RSK)

ROLE:
  Verifies ZK Passport proofs on-chain before allowing users
  to interact with the protocol. One-time verification per address.
  Uses the ZK Passport SDK proof format.

STATE VARIABLES:
  - mapping(address => bool) public verified
  - mapping(bytes32 => bool) public usedNullifiers
  - address public verifierKey       // ZK verifier contract
  - uint256 public verifiedCount

CORE FUNCTIONS:

1. verify(
     bytes calldata proof,
     bytes32 nullifier,
     bytes32 commitment
   ) — external
   - Check nullifier not already used (prevent double verification)
   - Verify ZK proof on-chain
   - Mark address as verified
   - Mark nullifier as used
   - Emit Verified(address user, bytes32 nullifier)

2. isVerified(address user) — external view
   - Returns bool

3. requireVerified(address user) — external view
   - Reverts if not verified
   - Used by DispatchContract before initLoan()

INTEGRATION WITH DISPATCHCONTRACT:
  DispatchContract calls requireVerified(msg.sender)
  at the start of initLoan() before any other logic.

TESTS:
  - Valid proof verifies address
  - Duplicate nullifier rejected
  - Invalid proof rejected
  - isVerified returns false before verification
  - isVerified returns true after verification
  - requireVerified reverts for unverified address
  - requireVerified passes for verified address

## AGENT 5 — Frontend (React + TypeScript)

FOLDER: frontend/
FILES TO CREATE:
  - frontend/src/
      app/
        page.tsx                    // landing / login
        dashboard/page.tsx          // user dashboard
        loan/page.tsx               // new loan form
        repay/page.tsx              // repay form
      components/
        ZKPassportLogin.tsx         // ZK Passport login button
        LoanForm.tsx                // deposit USDC + get loan
        LoanStatus.tsx              // shows PENDING/ACTIVE/etc
        RepayForm.tsx               // repay interface
        PoolStats.tsx               // pool liquidity stats
        TreasuryStats.tsx           // treasury growth stats
        PriceDisplay.tsx            // RBTC price live
      hooks/
        useSmartAccount.ts          // Pimlico AA integration
        useLoan.ts                  // loan state and actions
        usePool.ts                  // pool stats
        useZKPassport.ts            // ZK passport state
      lib/
        contracts.ts                // contract addresses + ABIs
        pimlico.ts                  // bundler client setup
        layerzero.ts                // LZ status polling
        chains.ts                   // BSC + RSK chain configs
      types/
        loan.ts
        pool.ts

TECH STACK:
  - Next.js 14 (App Router)
  - TypeScript
  - Tailwind CSS
  - wagmi v2
  - viem
  - permissionless.js (Pimlico SDK for AA)
  - @zkpassport/sdk (ZK Passport)

KEY BEHAVIORS:

ZK Passport Login (page.tsx):
  - Show "Login with ZK Passport" button
  - On click: open ZK Passport flow
  - On success: mark user as verified in UI
  - Check on-chain verification status

New Loan Flow (loan/page.tsx):
  - Input: USDC amount + duration (7/14/30 days)
  - Show: estimated USDC to receive
  - Show: current interest rate
  - Show: RBTC insurance required (from CollateralManager)
  - On submit: build UserOperation via permissionless.js
    callData = DispatchContract.initLoan(amount, duration)
  - Show: PENDING state with countdown
  - Poll LayerZero for message status
  - On ACTIVE: show success + USDC received

Dashboard (dashboard/page.tsx):
  - Active loan card: amount, deadline, health ratio
  - Pool stats: total liquidity, utilization rate
  - Treasury stats: RBTC value, yield earned
  - RBTC price live from Chainlink

Repay Flow (repay/page.tsx):
  - Show: amount owed + interest accrued
  - Show: interest growing in real time
  - On submit: build UserOperation
    callData = DispatchContract.repay()
  - Show: success when REPAID

SMART ACCOUNT INTEGRATION (hooks/useSmartAccount.ts):
  import { createSmartAccountClient } from "permissionless"
  import { signerToSimpleSmartAccount } from "permissionless/accounts"

  - Create smart account from user's signer
  - Use Pimlico as bundler (BSC supported)
  - Use Pimlico paymaster (sponsor gas)
  - sendUserOperation() for all transactions
  - User never sees BNB or gas

LAYERZERO STATUS POLLING (lib/layerzero.ts):
  - Poll https://scan.layerzero.network/api for message status
  - Show: "Waiting for RSK confirmation..." while PENDING
  - Show: "Confirmed!" when ACTIVE

## AGENT 6 — Deployment & Integration Scripts

FOLDER: scripts/
FILES TO CREATE:
  - scripts/deploy-all.ts           // deploys everything in order
  - scripts/setup-layerzero.ts      // sets peers between contracts
  - scripts/setup-stargate.ts       // configures Stargate routes
  - scripts/fund-reserves.ts        // funds initial RBTC + BTCB reserves
  - scripts/verify-all.ts           // verifies all contracts on explorers
  - scripts/smoke-test.ts           // end-to-end test on testnet
  - deployments/
      bsc-testnet.json
      bsc-mainnet.json
      rootstock-testnet.json
      rootstock-mainnet.json

DEPLOY ORDER (scripts/deploy-all.ts):
  1. Deploy ZKPassportVerifier on RSK
  2. Deploy CollateralManager on RSK
     (constructor: LZ endpoint, Tropykus, Chainlink, Keeper EOA)
  3. Deploy USDCPool on BSC
  4. Deploy DispatchContract on BSC
     (constructor: LZ endpoint, USDCPool, Venus, Stargate, Keeper EOA)
  5. setPeer: CollateralManager → DispatchContract
  6. setPeer: DispatchContract → CollateralManager
  7. setDispatchContract on USDCPool
  8. Fund CollateralManager with initial RBTC reserve
  9. Fund reserves with initial BTCB on BSC
  10. Run smoke test

SMOKE TEST (scripts/smoke-test.ts):
  - Use test wallets
  - Mint test USDC on BSC testnet
  - Call initLoan(100 USDC, 7 days)
  - Wait for LayerZero confirmation
  - Verify loan is ACTIVE
  - Call repay()
  - Verify loan is REPAID
  - Check RBTC still in Tropykus on RSK
  - Log: PASS or FAIL with details

## GLOBAL RULES FOR ALL AGENTS

SOLIDITY CONTRACTS:
  - Solidity ^0.8.20
  - SOLID principles strictly
  - NatSpec on every function
  - Custom errors (no require strings)
  - Events before external calls
  - ReentrancyGuard + Pausable + Ownable on all contracts
  - 100% test coverage target
  - Hardhat + TypeScript + ethers v6

CODE QUALITY:
  - No magic numbers — use named constants
  - No tx.origin
  - No block.timestamp for randomness
  - Explicit visibility on all functions
  - Explicit uint256 sizes (no implicit)
  - Follow Checks-Effects-Interactions everywhere

TESTING:
  - Mock all external dependencies (LayerZero, Venus, Tropykus)
  - Test happy path AND failure paths
  - Test edge cases (zero amounts, max amounts)
  - Integration tests use forked BSC and RSK testnets
  - Run: npx hardhat test after creating each file
  - Fix any failing test before moving on

FOLDER STRUCTURE FINAL:
```
loanz_cash/
  contracts/
    bsc/
      DispatchContract.sol
      USDCPool.sol
      interfaces/
    rootstock/
      CollateralManager.sol      <- already built
      ZKPassportVerifier.sol
      interfaces/
      libraries/
  test/
    bsc/
    rootstock/
  keeper/
    src/
  frontend/
    src/
  scripts/
  deployments/
```
