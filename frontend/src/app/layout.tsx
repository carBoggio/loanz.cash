import type { Metadata } from "next";
import { Inter } from "next/font/google";
import dynamic from "next/dynamic";
import "./globals.css";
import { Providers } from "./providers";

const ConnectButton = dynamic(
  () => import("@/components/ConnectButton").then((m) => ({ default: m.ConnectButton })),
  { ssr: false }
);

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "SatoshiLoan — Cross-Chain Lending",
  description: "Borrow USDC using RBTC insurance. Cross-chain lending on BSC + Rootstock.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`${inter.className} min-h-screen bg-gray-950 text-white`}>
        <Providers>
          <nav className="border-b border-gray-800 px-6 py-4">
            <div className="mx-auto flex max-w-6xl items-center justify-between">
              <a href="/" className="text-xl font-bold text-white">
                SatoshiLoan
              </a>
              <div className="flex items-center gap-6 text-sm text-gray-400">
                <a href="/dashboard" className="hover:text-white transition">Dashboard</a>
                <a href="/loan" className="hover:text-white transition">New Loan</a>
                <a href="/repay" className="hover:text-white transition">Repay</a>
                <ConnectButton />
              </div>
            </div>
          </nav>
          <main className="mx-auto max-w-6xl px-6 py-10">
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
