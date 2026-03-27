export enum LoanStatus {
  PENDING = 0,
  ACTIVE = 1,
  REPAID = 2,
  LIQUIDATED = 3,
  CANCELLED = 4,
}

export interface Loan {
  user: `0x${string}`;
  usdcDeposited: bigint;
  usdcBorrowed: bigint;
  rbtcInsurance: bigint;
  status: LoanStatus;
  openedAt: bigint;
  deadline: bigint;
  interestRate: bigint;
}

export interface LoanDisplay {
  user: string;
  usdcDeposited: string;
  usdcBorrowed: string;
  rbtcInsurance: string;
  status: LoanStatus;
  statusLabel: string;
  openedAt: Date;
  deadline: Date;
  interestRate: number;
  interestAccrued: string;
  totalOwed: string;
}
