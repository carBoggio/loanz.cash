"use client";

import { useZKPassport } from "@/hooks/useZKPassport";
import { useAccount } from "wagmi";

export function ZKPassportLogin() {
  const { address } = useAccount();
  const { status, isVerified, verifyUrl, error, verify } = useZKPassport();

  if (!address) {
    return (
      <p className="text-sm text-gray-500">Connect wallet to verify identity</p>
    );
  }

  if (isVerified) {
    return (
      <div className="flex items-center gap-2 text-green-400">
        <span className="h-2 w-2 rounded-full bg-green-400" />
        Identity Verified
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      {(status === "idle" || status === "error") && (
        <button
          onClick={verify}
          className="rounded-lg bg-indigo-600 px-6 py-3 font-semibold text-white transition hover:bg-indigo-500"
        >
          Login with ZK Passport
        </button>
      )}

      {status === "waiting" && verifyUrl && (
        <div className="text-center">
          <p className="mb-2 text-sm text-gray-400">
            Open with ZK Passport app:
          </p>
          <a
            href={verifyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded-lg border border-indigo-500 px-6 py-3 text-indigo-400 transition hover:bg-indigo-500/10"
          >
            Open ZK Passport
          </a>
          <p className="mt-2 text-xs text-gray-500">Waiting for scan...</p>
        </div>
      )}

      {status === "generating" && (
        <div className="flex items-center gap-2 text-yellow-400">
          <span className="h-2 w-2 animate-pulse rounded-full bg-yellow-400" />
          Generating ZK proof...
        </div>
      )}

      {status === "submitting" && (
        <div className="flex items-center gap-2 text-blue-400">
          <span className="h-2 w-2 animate-pulse rounded-full bg-blue-400" />
          Submitting proof on-chain...
        </div>
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
