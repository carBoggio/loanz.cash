"use client";

import { useState } from "react";
import { useLoan } from "@/hooks/useLoan";
import { formatUnits } from "viem";

export function RepayForm() {
  const { loan, repayLoan, refetchLoan } = useLoan();
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!loan || Number(loan.status) !== 1) {
    return null;
  }

  const principal = formatUnits(loan.usdcBorrowed, 6);
  const elapsed = BigInt(Math.floor(Date.now() / 1000)) - loan.openedAt;
  const interest = (loan.usdcBorrowed * loan.interestRate * elapsed) / (BigInt(365) * BigInt(86400) * BigInt(10) ** BigInt(18));
  const totalOwed = loan.usdcBorrowed + interest;

  async function handleRepay() {
    setIsSubmitting(true);
    try {
      await repayLoan();
      refetchLoan();
    } catch (err) {
      console.error("Repay failed:", err);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-gray-700 bg-gray-800/50 p-4 text-sm">
        <div className="flex justify-between text-gray-400">
          <span>Principal</span>
          <span className="text-white">{principal} USDC</span>
        </div>
        <div className="mt-2 flex justify-between text-gray-400">
          <span>Interest accrued</span>
          <span className="text-yellow-400">{formatUnits(interest, 6)} USDC</span>
        </div>
        <div className="mt-3 border-t border-gray-700 pt-3 flex justify-between font-semibold">
          <span className="text-gray-300">Total owed</span>
          <span className="text-white">{formatUnits(totalOwed, 6)} USDC</span>
        </div>
      </div>

      <button
        onClick={handleRepay}
        disabled={isSubmitting}
        className="w-full rounded-lg bg-green-600 py-3 font-semibold text-white transition hover:bg-green-500 disabled:opacity-50"
      >
        {isSubmitting ? "Processing..." : "Repay Loan"}
      </button>
    </div>
  );
}
