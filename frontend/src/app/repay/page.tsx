import dynamic from "next/dynamic";

const RepayForm = dynamic(() => import("@/components/RepayForm").then(m => ({ default: m.RepayForm })), { ssr: false });
const LoanStatusCard = dynamic(() => import("@/components/LoanStatus").then(m => ({ default: m.LoanStatusCard })), { ssr: false });

export default function RepayPage() {
  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-2 text-3xl font-bold">Repay Loan</h1>
      <p className="mb-8 text-gray-400">
        Repay your loan principal plus accrued interest to release your RBTC insurance.
      </p>
      <div className="space-y-6">
        <LoanStatusCard />
        <div className="rounded-xl border border-gray-700 bg-gray-900 p-6">
          <RepayForm />
        </div>
      </div>
    </div>
  );
}
