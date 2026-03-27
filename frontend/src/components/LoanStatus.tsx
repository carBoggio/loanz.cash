"use client";

import { useLoan } from "@/hooks/useLoan";
import { LoanStatus as LoanStatusEnum } from "@/types/loan";
import { formatUnits } from "viem";

const STATUS_LABELS: Record<number, string> = {
  0: "PENDING",
  1: "ACTIVE",
  2: "REPAID",
  3: "LIQUIDATED",
  4: "CANCELLED",
};

const STATUS_COLORS: Record<number, string> = {
  0: "text-yellow-400",
  1: "text-green-400",
  2: "text-blue-400",
  3: "text-red-400",
  4: "text-gray-400",
};

export function LoanStatusCard() {
  const { loan } = useLoan();

  if (!loan || loan.openedAt === BigInt(0)) {
    return (
      <div className="rounded-xl border border-gray-700 bg-gray-800/50 p-6">
        <p className="text-gray-400">No active loan</p>
      </div>
    );
  }

  const status = Number(loan.status);
  const deposited = formatUnits(loan.usdcDeposited, 6);
  const deadline = new Date(Number(loan.deadline) * 1000);
  const daysLeft = Math.max(0, Math.ceil((deadline.getTime() - Date.now()) / 86400000));

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-800/50 p-6">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-lg font-semibold text-white">Your Loan</h3>
        <span className={`text-sm font-medium ${STATUS_COLORS[status]}`}>
          {STATUS_LABELS[status]}
        </span>
      </div>

      <div className="space-y-3 text-sm">
        <div className="flex justify-between">
          <span className="text-gray-400">Deposited</span>
          <span className="text-white">{deposited} USDC</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-400">RBTC Insurance</span>
          <span className="text-white">{formatUnits(loan.rbtcInsurance, 18)} RBTC</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-400">Deadline</span>
          <span className="text-white">
            {deadline.toLocaleDateString()} ({daysLeft}d left)
          </span>
        </div>
      </div>
    </div>
  );
}
