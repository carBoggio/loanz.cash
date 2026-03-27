"use client";

import { WagmiProvider, createConfig, http } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { injected } from "wagmi/connectors";
import { bscMainnet, rootstock } from "@/lib/chains";
import { type ReactNode, useState } from "react";

const wagmiConfig = createConfig({
  chains: [bscMainnet, rootstock],
  connectors: [injected()],
  transports: {
    [bscMainnet.id]: http(),
    [rootstock.id]: http(),
  },
});

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </WagmiProvider>
  );
}
