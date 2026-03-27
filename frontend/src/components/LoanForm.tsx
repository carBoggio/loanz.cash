"use client";

import { useState } from "react";
import { useLoan } from "@/hooks/useLoan";

const DURATIONS = [
  { label: "7 days", value: 7 },
  { label: "14 days", value: 14 },
  { label: "30 days", value: 30 },
];

export function LoanForm() {
  const [amount, setAmount] = useState("");
  const [duration, setDuration] = useState(7);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const { initLoan, hasActiveLoan } = useLoan();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!amount || hasActiveLoan) return;

    setIsSubmitting(true);
    try {
      const hash = await initLoan(Number(amount), duration);
      setTxHash(hash);
    } catch (err) {
      console.error("initLoan failed:", err);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <label className="mb-2 block text-sm text-gray-400">USDC Amount</label>
        <input
          type="number"
          min="1"
          step="1"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="1000"
          className="w-full rounded-lg border border-gray-700 bg-gray-800 px-4 py-3 text-white placeholder-gray-500 focus:border-indigo-500 focus:outline-none"
        />
      </div>

      <div>
        <label className="mb-2 block text-sm text-gray-400">Duration</label>
        <div className="flex gap-3">
          {DURATIONS.map((d) => (
            <button
              key={d.value}
              type="button"
              onClick={() => setDuration(d.value)}
              className={`flex-1 rounded-lg border px-4 py-2 text-sm transition ${
                duration === d.value
                  ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                  : "border-gray-700 text-gray-400 hover:border-gray-500"
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-gray-700 bg-gray-800/50 p-4 text-sm">
        <div className="flex justify-between text-gray-400">
          <span>Interest rate</span>
          <span className="text-white">5% APR</span>
        </div>
        <div className="mt-2 flex justify-between text-gray-400">
          <span>You receive</span>
          <span className="text-white">{amount || "0"} USDC</span>
        </div>
      </div>

      <button
        type="submit"
        disabled={isSubmitting || !amount || hasActiveLoan}
        className="w-full rounded-lg bg-indigo-600 py-3 font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
      >
        {isSubmitting ? "Processing..." : hasActiveLoan ? "Loan Already Active" : "Get Loan"}
      </button>

      {txHash && (
        <p className="text-center text-sm text-gray-400">
          TX: <span className="font-mono text-indigo-400">{txHash.slice(0, 10)}...</span>
          <br />Waiting for RSK confirmation...
        </p>
      )}
    </form>
  );
}
