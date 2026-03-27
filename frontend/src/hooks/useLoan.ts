"use client";

import { useReadContract, useWriteContract, useAccount } from "wagmi";
import { DISPATCH_CONTRACT_ADDRESS, DISPATCH_ABI, ERC20_ABI, USDC_ADDRESS } from "@/lib/contracts";
import { LoanStatus, type Loan } from "@/types/loan";
import { parseUnits } from "viem";

export function useLoan() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();

  const { data: loanData, refetch: refetchLoan } = useReadContract({
    address: DISPATCH_CONTRACT_ADDRESS,
    abi: DISPATCH_ABI,
    functionName: "getLoan",
    args: address ? [address] : undefined,
    query: { enabled: !!address },
  });

  const loan = loanData as Loan | undefined;
  const hasActiveLoan = loan && (loan.status === LoanStatus.ACTIVE || loan.status === LoanStatus.PENDING);

  async function initLoan(usdcAmount: number, durationDays: number) {
    if (!address) throw new Error("Not connected");

    const amount = parseUnits(usdcAmount.toString(), 6);

    // Approve USDC
    await writeContractAsync({
      address: USDC_ADDRESS,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [DISPATCH_CONTRACT_ADDRESS, amount],
    });

    // Init loan
    const hash = await writeContractAsync({
      address: DISPATCH_CONTRACT_ADDRESS,
      abi: DISPATCH_ABI,
      functionName: "initLoan",
      args: [amount, BigInt(durationDays)],
    });

    return hash;
  }

  async function repayLoan() {
    if (!address) throw new Error("Not connected");
    if (!loan) throw new Error("No loan found");

    // Approve max USDC for repayment (principal + interest)
    const maxApproval = loan.usdcBorrowed * BigInt(2);
    await writeContractAsync({
      address: USDC_ADDRESS,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [DISPATCH_CONTRACT_ADDRESS, maxApproval],
    });

    const hash = await writeContractAsync({
      address: DISPATCH_CONTRACT_ADDRESS,
      abi: DISPATCH_ABI,
      functionName: "repay",
      args: [address],
    });

    return hash;
  }

  return { loan, hasActiveLoan, initLoan, repayLoan, refetchLoan };
}
