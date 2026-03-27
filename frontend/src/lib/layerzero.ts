"use client";

const LZ_SCAN_API = "https://scan.layerzero.network/api";

export interface LzMessageStatus {
  status: "INFLIGHT" | "DELIVERED" | "FAILED" | "BLOCKED";
  srcTxHash?: string;
  dstTxHash?: string;
}

export async function pollLayerZeroStatus(
  srcTxHash: string,
  maxAttempts = 30,
  intervalMs = 10_000
): Promise<LzMessageStatus> {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(
        `${LZ_SCAN_API}/tracing/message/tx/${srcTxHash}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.messages?.[0]) {
          const msg = data.messages[0];
          if (msg.status === "DELIVERED") {
            return { status: "DELIVERED", srcTxHash, dstTxHash: msg.dstTxHash };
          }
          if (msg.status === "FAILED" || msg.status === "BLOCKED") {
            return { status: msg.status, srcTxHash };
          }
        }
      }
    } catch {
      // Continue polling
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { status: "INFLIGHT", srcTxHash };
}
