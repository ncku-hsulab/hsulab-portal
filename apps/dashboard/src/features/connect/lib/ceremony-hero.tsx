import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import type { StagePhase } from "@ncku-hsulab/ui/full-screen";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { KeyRound, Laptop, Server, UserRound } from "lucide-react";

/*
 * The heroes of Connect's full-screen screens (the screens themselves are `@ncku-hsulab/ui/
 * full-screen`): who gets what, and the fingerprint of what was signed.
 */

/**
 * The fingerprint of a signed document, labelled for what it is. `notice`: a new grant, whose
 * words the owner's other machines show in their system notice; nothing else raises one.
 */
export function SignedFingerprint({
  words,
  notice = false,
}: {
  words: string[];
  notice?: boolean;
}) {
  return (
    <>
      <p>
        {notice ? "這次簽署的指紋，你的其他機器會在系統通知顯示同樣的字：" : "這次簽署的指紋："}
      </p>
      <p className="font-mono text-[13px] tracking-wide text-foreground/70">{words.join(" ")}</p>
    </>
  );
}

export type HeroNode =
  | { kind: "person"; label: string }
  | { kind: "machine" | "computer" | "passkey" | "account" | "chain"; label: string };

const heroIcon = {
  machine: Server,
  computer: Laptop,
  passkey: PasskeyIcon,
  account: UserRound,
  chain: KeyRound,
} as const;

/**
 * Who → what: two nodes and a quiet link carrying a short label (SSH, 分享, 加入). It stays still
 * while a signature is pending (the Passkey glyph is the one thing that moves, 2026-12-06); once
 * done the link turns green; a removal draws the link broken.
 */
export function FlowHero({
  from,
  to,
  link,
  phase,
  severed = false,
}: {
  from: HeroNode;
  to: HeroNode;
  link: string;
  phase: StagePhase;
  severed?: boolean;
}) {
  return (
    <div aria-hidden className="flex w-full max-w-[22rem] items-start justify-center">
      <HeroFigure node={from} />
      <div className="relative mt-7 h-px flex-1">
        <span
          className={cn(
            "absolute inset-0 transition-colors duration-500",
            severed
              ? "bg-[repeating-linear-gradient(90deg,currentColor_0_6px,transparent_6px_12px)] text-destructive/40"
              : phase === "done"
                ? "bg-success"
                : "bg-foreground/15",
          )}
        />
        <span
          className={cn(
            "absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-background px-2.5 py-0.5 text-[12px] font-medium tracking-wide whitespace-nowrap ring-1",
            severed
              ? "text-destructive ring-destructive/25"
              : "text-foreground/75 ring-foreground/10",
          )}
        >
          {link}
        </span>
      </div>
      <HeroFigure node={to} />
    </div>
  );
}

function HeroFigure({ node }: { node: HeroNode }) {
  const Icon = node.kind === "person" ? null : heroIcon[node.kind];
  return (
    <figure className="grid w-28 shrink-0 justify-items-center gap-2">
      {Icon ? (
        <span className="grid size-14 place-items-center rounded-2xl bg-foreground/[0.06] text-foreground/80">
          <Icon className="size-6" strokeWidth={1.6} />
        </span>
      ) : (
        <InitialAvatar name={node.label} className="size-14 text-[20px]" />
      )}
      <figcaption
        className={cn(
          // Two lines that break between words (「iCloud 鑰匙圈」), never 「Apple 密碼（i…」.
          "line-clamp-2 max-w-full text-center text-[13px] leading-snug text-balance text-muted-foreground [word-break:keep-all]",
          node.kind === "machine" && "font-mono",
        )}
      >
        {node.label}
      </figcaption>
    </figure>
  );
}
