// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app";
import { applyStoredTheme } from "@/lib/theme-mode";
import ShadeProvider from "@/providers/shade-provider";
import "./index.css";

// Before the first render, so a dark preference never flashes light.
applyStoredTheme();

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ShadeProvider>
        <App />
      </ShadeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
