import { Check, ChevronRight, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { getIdentities, getMfaStatus, getOAuthProviders, getPasskeys } from "@/api/client";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getMailboxes } from "@/features/mailbox/client";
import { getMyNas } from "@/features/nas/client";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/utils";
import { topicsFor } from "./launcher";
import { setupStatus, visibleSetupItems, type SetupFacts, type SetupStatus } from "./model";
import type { TopicId } from "./tour-topics";

const ready = <T,>(resource: { status: string; value?: T }) =>
  resource.status === "ready" ? resource.value : undefined;

/** The first-visit card: an offer, never a wall. Sits above the account menu or tab bar. */
export function TourOffer({
  onStart,
  onPick,
  onDismiss,
}: {
  onStart: () => void;
  onPick: () => void;
  onDismiss: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.section
      aria-label="使用導覽"
      initial={reduced ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1], delay: reduced ? 0 : 0.6 }}
      className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 rounded-3xl bg-card p-4 shadow-float ring-1 ring-border/60 lg:inset-x-auto lg:bottom-20 lg:left-3 lg:w-[232px]"
    >
      <button
        type="button"
        onClick={onDismiss}
        aria-label="之後再說"
        className="absolute top-2 right-2 grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
      <h2 className="pr-8 text-[15px] font-semibold text-balance">第一次使用入口？</h2>
      <p className="mt-1 text-[13.5px] leading-6 text-balance text-muted-foreground">
        跟著畫面，兩分鐘看完常用功能。
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button size="sm" className="rounded-full px-4" onClick={onStart}>
          開始導覽
        </Button>
        <Button size="sm" variant="ghost" className="rounded-full" onClick={onPick}>
          挑主題
        </Button>
      </div>
    </motion.section>
  );
}

const statusText: Record<SetupStatus, string> = {
  done: "已完成",
  todo: "尚未設定",
  unavailable: "尚未開放",
  unknown: "",
};

/** Reopened from the account menu: the whole tour, one topic, and what is left to set up. */
export function TourCenter({
  me,
  open,
  onClose,
  onStart,
  goTo,
}: {
  me: Me;
  open: boolean;
  onClose: () => void;
  onStart: (only?: TopicId[]) => void;
  goTo: (path: RoutePath) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <CenterContent me={me} onStart={onStart} goTo={goTo} onClose={onClose} />}
    </Dialog>
  );
}

function CenterContent({
  me,
  onStart,
  goTo,
  onClose,
}: {
  me: Me;
  onStart: (only?: TopicId[]) => void;
  goTo: (path: RoutePath) => void;
  onClose: () => void;
}) {
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [mfa] = useResource(getMfaStatus, ["account", "mfa"]);
  const [identities] = useResource(getIdentities, ["account", "identities"]);
  const [providers] = useResource(getOAuthProviders, ["oauth-providers"]);
  const [nas] = useResource(getMyNas, ["nas", "me"]);
  const [mailboxes] = useResource(getMailboxes, ["mailbox", "mailboxes"]);
  const nasValue = ready(nas);
  const facts: SetupFacts = {
    passkeys: ready(passkeys)?.length,
    mfa: ready(mfa),
    providers: ready(providers),
    linked: ready(identities)?.map((item) => item.provider),
    nas: nasValue && { configured: nasValue.configured, status: nasValue.account?.status ?? null },
  };
  const topics = topicsFor(me, {
    mailbox: (ready(mailboxes)?.length ?? 0) > 0,
    nas: Boolean(nasValue?.configured && nasValue.account),
  });

  return (
    <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-[28px] border-0 p-0 shadow-float max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)] sm:max-w-md">
      <div className="px-6 pt-6 pb-2">
        <DialogTitle className="text-[20px] font-semibold tracking-tight">使用導覽</DialogTitle>
        <DialogDescription className="mt-1.5 text-[14px] leading-6 text-balance">
          畫面會帶你走過實際的操作，只介紹你有權限使用的功能。
        </DialogDescription>
        <Button className="mt-4 h-11 w-full rounded-full" onClick={() => onStart()}>
          從頭走一遍
        </Button>
      </div>

      <section aria-labelledby="tour-topics" className="px-3 pt-4">
        <h3 id="tour-topics" className="px-3 pb-1.5 text-[13px] font-medium text-muted-foreground">
          只看一個主題
        </h3>
        <ul className="grid">
          {topics.map((topic) => (
            <li key={topic.id}>
              <button
                type="button"
                onClick={() => onStart([topic.id])}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium">{topic.label}</span>
                  <span className="block text-[13px] text-pretty text-muted-foreground">
                    {topic.summary}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="tour-setup" className="px-3 pt-4 pb-5">
        <h3 id="tour-setup" className="px-3 pb-1.5 text-[13px] font-medium text-muted-foreground">
          帳號設定
        </h3>
        <ul className="grid">
          {visibleSetupItems(facts).map((item) => {
            const status = setupStatus(item.key, facts);
            return (
              <li key={item.key}>
                <a
                  href={item.path}
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey)
                      return;
                    event.preventDefault();
                    onClose();
                    goTo(item.path);
                  }}
                  className="flex min-h-12 items-center gap-3 rounded-2xl px-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                >
                  {status === "done" ? (
                    <Check className="size-4 shrink-0 text-success" aria-hidden />
                  ) : (
                    <span
                      className="size-4 shrink-0 rounded-full border-2 border-muted-foreground/35"
                      aria-hidden
                    />
                  )}
                  <span className="min-w-0 flex-1 text-[15px]">{item.label}</span>
                  <span
                    className={cn(
                      "text-[13px]",
                      status === "done" ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {statusText[status]}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </section>
    </DialogContent>
  );
}
