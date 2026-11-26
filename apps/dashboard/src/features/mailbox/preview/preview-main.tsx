import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppShell } from "@/app/components/app-shell";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/styles/globals.css";
import { MailboxPreviewPage } from "@/features/mailbox/pages/mailbox-preview-page";

// Visual review only: this synthetic identity never becomes a session or an administrator.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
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
        goTo={(path) => {
          window.location.assign(path);
        }}
        onSignOut={() => {
          window.location.assign("/");
        }}
        signingOut={false}
        onOpenGuide={() => {}}
      >
        <MailboxPreviewPage />
      </AppShell>
      <Toaster position="top-center" />
    </TooltipProvider>
  </StrictMode>,
);
