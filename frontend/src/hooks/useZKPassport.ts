"use client";

import { useState, useCallback, useEffect } from "react";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import { keccak256, toHex } from "viem";
import {
  ZK_PASSPORT_VERIFIER_ADDRESS,
  ZK_PASSPORT_VERIFIER_ABI,
} from "@/lib/contracts";
import { rootstock } from "@/lib/chains";

export type VerifyStatus =
  | "idle"
  | "waiting"
  | "generating"
  | "submitting"
  | "verified"
  | "error";

export function useZKPassport() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const [status, setStatus] = useState<VerifyStatus>("idle");
  const [verifyUrl, setVerifyUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Check on-chain verification status on mount
  const { data: onChainVerified, refetch: refetchVerified } = useReadContract({
    address: ZK_PASSPORT_VERIFIER_ADDRESS,
    abi: ZK_PASSPORT_VERIFIER_ABI,
    functionName: "isVerified",
    args: address ? [address] : undefined,
    chainId: rootstock.id,
    query: { enabled: !!address },
  });

  // Sync on-chain status to local state
  useEffect(() => {
    if (onChainVerified) setStatus("verified");
  }, [onChainVerified]);

  const verify = useCallback(async () => {
    if (!address) return;
    setError(null);

    try {
      // Dynamic import — SDK is browser-only
      const { ZKPassport } = await import("@zkpassport/sdk");
      const zkPassport = new ZKPassport();

      const queryBuilder = await zkPassport.request({
        name: "SatoshiLoan",
        logo: "https://loanz.cash/logo.png",
        purpose: "Verify you are 18+ to use the lending protocol",
      });

      const {
        url,
        onRequestReceived,
        onGeneratingProof,
        onProofGenerated,
        onResult,
        onReject,
        onError: onSdkError,
      } = queryBuilder.gte("age", 18).done();

      setVerifyUrl(url);
      setStatus("waiting");

      // Track status via callbacks
      onRequestReceived(() => setStatus("waiting"));
      onGeneratingProof(() => setStatus("generating"));

      onReject(() => {
        setStatus("error");
        setError("Verification rejected by user");
      });

      onSdkError((err: string) => {
        setStatus("error");
        setError(err || "ZK Passport error");
      });

      // Collect proof data when generated
      let proofBytes: `0x${string}` = "0x";
      let vkeyHash: `0x${string}` = "0x";

      onProofGenerated((proofResult) => {
        const p = proofResult.proof ?? "";
        const vk = proofResult.vkeyHash ?? "";
        proofBytes = (p.startsWith("0x") ? p : `0x${p}`) as `0x${string}`;
        vkeyHash = (vk.startsWith("0x") ? vk : `0x${vk}`) as `0x${string}`;
      });

      // Wait for final result
      const result = await new Promise<{
        uniqueIdentifier: string | undefined;
        verified: boolean;
      }>((resolve, reject) => {
        onResult(resolve);
        onReject(() => reject(new Error("Rejected")));
        onSdkError((msg: string) => reject(new Error(msg)));
      });

      if (!result.verified) {
        setStatus("error");
        setError("Proof verification failed");
        return;
      }

      // Map SDK fields to contract parameters
      // uniqueIdentifier → nullifier (bytes32): hash if not already 32 bytes
      const uid = result.uniqueIdentifier ?? "";
      const nullifier: `0x${string}` =
        uid.startsWith("0x") && uid.length === 66
          ? (uid as `0x${string}`)
          : keccak256(toHex(uid));

      // commitment = vkeyHash from the proof
      const commitment: `0x${string}` =
        vkeyHash.length === 66
          ? vkeyHash
          : keccak256(vkeyHash);

      // Submit proof on-chain to ZKPassportVerifier on Rootstock
      setStatus("submitting");

      await writeContractAsync({
        address: ZK_PASSPORT_VERIFIER_ADDRESS,
        abi: ZK_PASSPORT_VERIFIER_ABI,
        functionName: "verify",
        args: [proofBytes, nullifier, commitment],
        chainId: rootstock.id,
      });

      setStatus("verified");
      refetchVerified();
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Unknown error");
    }
  }, [address, writeContractAsync, refetchVerified]);

  return {
    status,
    isVerified: status === "verified" || !!onChainVerified,
    isVerifying: ["waiting", "generating", "submitting"].includes(status),
    verifyUrl,
    error,
    verify,
  };
}
