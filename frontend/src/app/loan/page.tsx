import dynamic from "next/dynamic";

const LoanForm = dynamic(() => import("@/components/LoanForm").then(m => ({ default: m.LoanForm })), { ssr: false });

export default function LoanPage() {
  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-2 text-3xl font-bold">New Loan</h1>
      <p className="mb-8 text-gray-400">
        Deposit USDC and receive a loan backed by RBTC insurance on Rootstock.
      </p>
      <div className="rounded-xl border border-gray-700 bg-gray-900 p-6">
        <LoanForm />
      </div>
    </div>
  );
}
