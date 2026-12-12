"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { useFileDropGuard } from "@/lib/media-upload";
import { ToastProvider } from "./ui/toast";
import { CommandMenuProvider } from "./command-menu";

export function AdminProviders({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } } }));
  // A file dropped outside a drop zone would make the browser open it and leave the admin.
  useFileDropGuard();
  return <QueryClientProvider client={client}><ToastProvider><CommandMenuProvider>{children}</CommandMenuProvider></ToastProvider></QueryClientProvider>;
}
