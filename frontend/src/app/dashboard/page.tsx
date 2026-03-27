import dynamic from "next/dynamic";

const LoanStatusCard = dynamic(() => import("@/components/LoanStatus").then(m => ({ default: m.LoanStatusCard })), { ssr: false });
const PoolStats = dynamic(() => import("@/components/PoolStats").then(m => ({ default: m.PoolStats })), { ssr: false });
const TreasuryStats = dynamic(() => import("@/components/TreasuryStats").then(m => ({ default: m.TreasuryStats })), { ssr: false });
const PriceDisplay = dynamic(() => import("@/components/PriceDisplay").then(m => ({ default: m.PriceDisplay })), { ssr: false });

export default function DashboardPage() {
  return (
    <div>
      <div className="mb-8 flex items-center justify-between">
        <h1 className="text-3xl font-bold">Dashboard</h1>
        <PriceDisplay />
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        <LoanStatusCard />
        <PoolStats />
        <TreasuryStats />
      </div>
    </div>
  );
}
