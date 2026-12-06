import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionFeatures } from "@ncku-hsulab/ui/lib/motion";
import { AppShell } from "@/app/components/app-shell";
import { Toaster } from "@ncku-hsulab/ui/sonner";
import { TooltipProvider } from "@ncku-hsulab/ui/tooltip";
import "@/styles/globals.css";
import { MailboxPreviewPage } from "@/features/mailbox/pages/mailbox-preview-page";
import { queryClient } from "@/lib/query-client";

// Visual review only: this synthetic identity never becomes a session or an administrator.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionFeatures>
        <TooltipProvider delayDuration={200}>
          <AppShell
            me={{
              id: "00000000-0000-4000-8000-000000000001",
              username: "preview-member",
              displayName: "範例成員",
              email: "member@lab.example",
              roles: ["member"],
              status: "ACTIVE",
            }}
            route="/mailbox"
            pathname="/mailbox"
            context="workspace"
            trail={[]}
            navigate={(path) => {
              window.location.assign(path);
            }}
            onSwitchContext={() => {}}
            onOpenPalette={() => {}}
            onSignOut={() => {
              window.location.assign("/");
            }}
            signingOut={false}
            onOpenSetup={() => {}}
            setupLabel="開始使用"
          >
            <MailboxPreviewPage />
          </AppShell>
          <Toaster position="top-center" />
        </TooltipProvider>
      </MotionFeatures>
    </QueryClientProvider>
  </StrictMode>,
);
