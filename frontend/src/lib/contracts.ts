export const DISPATCH_CONTRACT_ADDRESS =
  (process.env.NEXT_PUBLIC_DISPATCH_CONTRACT || "0x0000000000000000000000000000000000000000") as `0x${string}`;

export const USDC_ADDRESS =
  (process.env.NEXT_PUBLIC_USDC_ADDRESS || "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d") as `0x${string}`;

export const COLLATERAL_MANAGER_ADDRESS =
  (process.env.NEXT_PUBLIC_COLLATERAL_MANAGER || "0x0000000000000000000000000000000000000000") as `0x${string}`;

export const DISPATCH_ABI = [
  {
    name: "initLoan",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "usdcAmount", type: "uint256" },
      { name: "durationDays", type: "uint256" },
    ],
    outputs: [],
  },
  {
    name: "repay",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "user", type: "address" }],
    outputs: [],
  },
  {
    name: "getLoan",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "user", type: "address" },
          { name: "usdcDeposited", type: "uint256" },
          { name: "usdcBorrowed", type: "uint256" },
          { name: "rbtcInsurance", type: "uint256" },
          { name: "status", type: "uint8" },
          { name: "openedAt", type: "uint256" },
          { name: "deadline", type: "uint256" },
          { name: "interestRate", type: "uint256" },
        ],
      },
    ],
  },
  {
    name: "getPoolBalance",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "estimateLayerZeroFee",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const ERC20_ABI = [
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "allowance",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const ZK_PASSPORT_VERIFIER_ADDRESS =
  (process.env.NEXT_PUBLIC_ZK_PASSPORT_VERIFIER || "0x0000000000000000000000000000000000000000") as `0x${string}`;

export const ZK_PASSPORT_VERIFIER_ABI = [
  {
    name: "verify",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "proof", type: "bytes" },
      { name: "nullifier", type: "bytes32" },
      { name: "commitment", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    name: "isVerified",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    name: "requireVerified",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [],
  },
] as const;

export const COLLATERAL_MANAGER_ABI = [
  {
    name: "getPriceRBTC",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "getTreasuryValue",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "getRequiredCollateral",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "usdcAmount", type: "uint256" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;
