import dynamic from "next/dynamic";

const ZKPassportLogin = dynamic(() => import("@/components/ZKPassportLogin").then(m => ({ default: m.ZKPassportLogin })), { ssr: false });
const PriceDisplay = dynamic(() => import("@/components/PriceDisplay").then(m => ({ default: m.PriceDisplay })), { ssr: false });

export default function Home() {
  return (
    <div className="flex flex-col items-center justify-center py-20">
      <h1 className="mb-4 text-5xl font-bold tracking-tight">
        Borrow <span className="text-indigo-400">USDC</span> with{" "}
        <span className="text-orange-400">BTC</span> insurance
      </h1>
      <p className="mb-12 max-w-2xl text-center text-lg text-gray-400">
        SatoshiLoan is a cross-chain lending protocol. Deposit USDC on BSC,
        get a loan backed by RBTC insurance on Rootstock. Earn yield on idle
        funds. No liquidation risk for borrowers.
      </p>

      <div className="mb-8">
        <PriceDisplay />
      </div>

      <div className="flex flex-col items-center gap-4">
        <ZKPassportLogin />
        <a
          href="/loan"
          className="rounded-lg border border-gray-700 px-6 py-3 text-gray-300 transition hover:border-gray-500 hover:text-white"
        >
          Start Borrowing
        </a>
      </div>

      <div className="mt-20 grid grid-cols-1 gap-8 md:grid-cols-3">
        <div className="rounded-xl border border-gray-800 p-6">
          <h3 className="mb-2 text-lg font-semibold text-indigo-400">Cross-Chain</h3>
          <p className="text-sm text-gray-400">
            Deposit USDC on BSC, collateral managed on Rootstock via LayerZero.
          </p>
        </div>
        <div className="rounded-xl border border-gray-800 p-6">
          <h3 className="mb-2 text-lg font-semibold text-orange-400">BTC-Backed</h3>
          <p className="text-sm text-gray-400">
            Loans insured by RBTC locked in Tropykus, generating yield for the treasury.
          </p>
        </div>
        <div className="rounded-xl border border-gray-800 p-6">
          <h3 className="mb-2 text-lg font-semibold text-green-400">Gasless</h3>
          <p className="text-sm text-gray-400">
            Account Abstraction via Pimlico. No BNB needed. Just USDC.
          </p>
        </div>
      </div>
    </div>
  );
}
