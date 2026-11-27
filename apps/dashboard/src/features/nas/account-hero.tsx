import { ArrowUpRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { NasAccount } from "./client";
import { CopyButton } from "./copy-button";
import { RisingMark } from "./rising-mark";

/** The NAS tiers in everyday words; the DSM group names stay behind the ⓘ. */
const tiers = {
  MEMBER: {
    label: "實驗室成員",
    info: "在 NAS 上屬於 hsulab_members 群組：可以使用個人的 home 與共享資料夾，實際權限由管理員在 NAS 設定。",
  },
  ADMIN: {
    label: "NAS 管理員",
    info: "在 NAS 上屬於 administrators 群組：可以管理 DSM 與所有共享資料夾。",
  },
} as const;

const sync = {
  ACTIVE: { label: "已同步，可以使用", dot: "bg-marker" },
  APPLYING: { label: "正在同步到 NAS…", dot: "bg-primary-foreground/70 motion-safe:animate-pulse" },
  DISABLED: { label: "已停用", dot: "bg-primary-foreground/40" },
  ERROR: { label: "同步沒有完成，管理員會處理", dot: "bg-[#f2b8a2]" },
} as const;

const tipOnDark =
  "text-primary-foreground/70 hover:bg-white/10 hover:text-primary-foreground data-[state=open]:bg-white/10 data-[state=open]:text-primary-foreground";

/** Fades the hero's lines in after the mark, once; nothing moves with reduced motion. */
function Line({
  order,
  children,
  className,
}: {
  order: number;
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.25 + order * 0.08, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** One calm surface in the lab's moss green; edge to edge on phones. */
function Surface({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section
      aria-label={label}
      className="relative -mx-4 mb-10 overflow-hidden bg-primary px-6 pt-8 pb-7 text-primary-foreground sm:mx-0 sm:rounded-[28px] sm:px-8 sm:pt-9"
    >
      {/* A large, faint mark bleeding off the corner gives the surface depth without a frame. */}
      <RisingMark
        tone="dark"
        delay={0.1}
        className="pointer-events-none absolute -right-10 -bottom-16 size-64 opacity-[0.07] sm:-right-6 sm:size-72"
      />
      <div className="relative">{children}</div>
    </section>
  );
}

/** The account at a glance: name, what it may do, whether DSM matches, and the way in. */
export function NasHero({ account, dsmUrl }: { account: NasAccount; dsmUrl: string }) {
  const tier = tiers[account.tier];
  const state = sync[account.status];
  return (
    <Surface label="NAS 帳號">
      <RisingMark tone="dark" className="size-11" />
      <Line order={0} className="mt-6">
        <p className="text-[13px] text-primary-foreground/65">你的 NAS 帳號</p>
        <div className="mt-1 flex items-center gap-1">
          <p className="min-w-0 font-mono text-[clamp(1.125rem,4.6vw,1.625rem)] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] select-all">
            {account.username}
          </p>
          <CopyButton value={account.username} label="NAS 帳號" className={tipOnDark} />
        </div>
      </Line>
      <Line order={1} className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px]">
        <span className="inline-flex items-center gap-0.5">
          {tier.label}
          <InfoTip label={tier.label} className={tipOnDark}>
            {tier.info}
          </InfoTip>
        </span>
        <span className="inline-flex items-center gap-2 text-primary-foreground/80">
          <span aria-hidden className={cn("size-2 rounded-full", state.dot)} />
          {state.label}
        </span>
      </Line>
      <Line order={2} className="mt-8">
        <Button
          asChild
          data-tour="nas-account"
          className="h-12 w-full rounded-full bg-primary-foreground px-7 text-[15px] text-primary hover:bg-primary-foreground/90 sm:w-auto"
        >
          <a href={dsmUrl} target="_blank" rel="noopener noreferrer">
            開啟 NAS 網頁版
            <ArrowUpRight />
          </a>
        </Button>
        <p className="mt-3 flex items-center gap-0.5 text-[13px] text-primary-foreground/65">
          用 HsuLab 帳號直接登入，不需要另一組密碼
          <InfoTip label="NAS 網頁版" className={tipOnDark}>
            網頁版（DSM）使用單一登入。只有要在電腦上掛載資料夾（SMB）時，才需要下方的 SMB 密碼。
          </InfoTip>
        </p>
      </Line>
    </Surface>
  );
}

/** No account yet, or the service is off: the same surface, quieter, with one sentence. */
export function NasHeroEmpty({ title, text }: { title: string; text: string }) {
  return (
    <Surface label="NAS 帳號">
      <RisingMark tone="dark" className="size-11" />
      <Line order={0} className="mt-6">
        <p className="text-[19px] font-semibold">{title}</p>
        <p className="mt-1.5 text-[14px] text-primary-foreground/70">{text}</p>
      </Line>
    </Surface>
  );
}
