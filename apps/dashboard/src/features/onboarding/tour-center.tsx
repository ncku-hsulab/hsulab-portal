import { Check, ChevronRight, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Fragment } from "react";
import { getIdentities, getMfaStatus, getOAuthProviders, getPasskeys } from "@/api/client";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { getMailboxes } from "@/features/mailbox/client";
import { getMyNas } from "@/features/nas/client";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/utils";
import { topicsFor } from "./launcher";
import { setupStatus, visibleSetupItems, type SetupFacts, type SetupStatus } from "./model";
import type { TourMemory } from "./tour-plan";
import type { TopicId } from "./tour-topics";

const ready = <T,>(resource: { status: string; value?: T }) =>
  resource.status === "ready" ? resource.value : undefined;

/** "我的應用、帳號安全和應用目錄等": the first few, each kept on one line. */
function coverage(labels: string[]) {
  const named = labels.slice(0, 3);
  return named.map((label, index) => (
    <Fragment key={label}>
      {index === 0 ? "" : index === named.length - 1 ? "和" : "、"}
      <span className="whitespace-nowrap">{label}</span>
      {index === named.length - 1 && labels.length > named.length ? "等" : ""}
    </Fragment>
  ));
}

/**
 * The first-visit card: an offer, never a wall. Above the account menu on wide screens and
 * above the tab bar on phones; it steps aside while a menu or sheet is open.
 */
export function TourOffer({
  me,
  onStart,
  onPick,
  onDismiss,
}: {
  me: Me;
  onStart: () => void;
  onPick: () => void;
  onDismiss: () => void;
}) {
  const reduced = useReducedMotion();
  const labels = topicsFor(me).map((topic) => topic.label);
  return (
    <motion.section
      aria-labelledby="tour-offer-title"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, transition: { duration: 0.16 } }}
      transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1], delay: reduced ? 0 : 0.6 }}
      className={cn(
        "fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 rounded-3xl bg-card px-5 pt-4 pb-4 shadow-float",
        "lg:inset-x-auto lg:bottom-[4.75rem] lg:left-3 lg:w-[300px]",
        // A menu or sheet opened on top takes the place; the card waits behind nothing.
        "[body:has([role=dialog][data-state=open])_&]:hidden [body:has([role=menu][data-state=open])_&]:hidden",
      )}
    >
      <button
        type="button"
        onClick={onDismiss}
        aria-label="之後再說"
        className="absolute top-2.5 right-2.5 grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
      <p className="text-[12px] font-medium text-muted-foreground">使用導覽</p>
      <h2 id="tour-offer-title" className="mt-1 pr-8 text-[16px] font-semibold text-balance">
        第一次用單一入口？
      </h2>
      {/* Phrases stay whole, so lines break between them rather than inside a word. */}
      <p className="mt-1.5 text-[14px] leading-[1.65] text-pretty text-muted-foreground">
        在實際畫面上帶你看一遍{coverage(labels)}。
        <span className="whitespace-nowrap">隨時可以關掉，</span>
        <span className="whitespace-nowrap">之後從帳號選單再開。</span>
      </p>
      <div className="mt-4 flex items-center gap-1.5">
        <Button className="h-10 rounded-full px-5 pointer-coarse:h-11" onClick={onStart}>
          開始導覽
        </Button>
        <Button
          variant="ghost"
          className="h-10 rounded-full px-4 pointer-coarse:h-11"
          onClick={onPick}
        >
          選擇單元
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

/** Reopened from the account menu: the whole tour, one unit, and what is left to set up. */
export function TourCenter({
  me,
  open,
  memory,
  onClose,
  onStart,
  onResume,
  goTo,
}: {
  me: Me;
  open: boolean;
  memory: TourMemory;
  onClose: () => void;
  onStart: (only?: TopicId[]) => void;
  onResume: () => void;
  goTo: (path: RoutePath) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <CenterContent
          me={me}
          memory={memory}
          onStart={onStart}
          onResume={onResume}
          goTo={goTo}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function CenterContent({
  me,
  memory,
  onStart,
  onResume,
  goTo,
  onClose,
}: {
  me: Me;
  memory: TourMemory;
  onStart: (only?: TopicId[]) => void;
  onResume: () => void;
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
  const resumeAt = memory.resume && topics.find((topic) => topic.id === memory.resume?.topic);

  return (
    <DialogContent
      showCloseButton={false}
      className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-[28px] border-0 p-0 shadow-float max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92dvh] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)] sm:max-w-[26rem]"
    >
      <div className="relative px-6 pt-6">
        <DialogClose
          aria-label="關閉"
          className="absolute top-3.5 right-3.5 grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </DialogClose>
        <DialogTitle className="text-[20px] font-semibold">使用導覽</DialogTitle>
        <DialogDescription className="mt-1.5 pr-6 text-[14px] leading-[1.65] text-balance">
          在實際畫面上一步步指給你看，只介紹你的權限用得到的功能。
        </DialogDescription>
      </div>

      <section aria-labelledby="tour-whole" className="px-6 pt-6">
        <h3 id="tour-whole" className="text-[13px] font-medium text-muted-foreground">
          完整導覽
        </h3>
        {resumeAt ? (
          <>
            <p className="mt-1 text-[14px] leading-6 text-pretty">
              上次停在「{resumeAt.label}」的第 {memory.resume?.position} 步。
            </p>
            <div className="mt-3 flex gap-2">
              <Button className="h-11 flex-1 rounded-full" onClick={onResume}>
                接著看
              </Button>
              <Button
                variant="secondary"
                className="h-11 rounded-full px-5"
                onClick={() => onStart()}
              >
                從頭開始
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-[14px] leading-6 text-pretty">
              {topics.length} 個單元依序走一遍。中途離開的話，下次可以接著看。
            </p>
            <Button className="mt-3 h-11 w-full rounded-full" onClick={() => onStart()}>
              從頭開始
            </Button>
          </>
        )}
      </section>

      <section aria-labelledby="tour-topics" className="px-3 pt-6">
        <h3 id="tour-topics" className="px-3 pb-1 text-[13px] font-medium text-muted-foreground">
          單元
        </h3>
        <ul className="grid">
          {topics.map((topic) => {
            const seen = memory.seen.includes(topic.id);
            return (
              <li key={topic.id}>
                <button
                  type="button"
                  onClick={() => onStart([topic.id])}
                  className="group flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium">{topic.label}</span>
                    <span className="block text-[13px] leading-5 text-pretty text-muted-foreground">
                      {topic.summary}
                    </span>
                  </span>
                  {seen && (
                    <span className="flex shrink-0 items-center gap-1 text-[12px] text-success">
                      <Check className="size-3.5" aria-hidden />
                      看過
                    </span>
                  )}
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="tour-setup" className="px-3 pt-5 pb-5">
        <h3 id="tour-setup" className="px-3 pb-1 text-[13px] font-medium text-muted-foreground">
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
                  className="flex min-h-12 items-center gap-3 rounded-2xl px-3 transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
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
