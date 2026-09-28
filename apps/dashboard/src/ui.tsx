import { ArrowRight, RotateCw } from "lucide-react";
import type { ReactNode } from "react";

export function PageHeading({
  title,
  description,
  aside,
}: {
  title: string;
  description?: string;
  aside?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-[clamp(1.65rem,3vw,2.15rem)] font-semibold leading-tight tracking-tight">
          {title}
        </h1>
        {description && <p className="mt-2 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {aside}
    </header>
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg bg-surface ${className}`}>{children}</section>;
}

export function ActionButton({
  children,
  onClick,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-forest px-5 text-sm font-semibold text-white transition-colors hover:bg-[#314536] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function RefreshButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-10 items-center gap-2 rounded-md border border-line bg-surface px-4 text-sm font-medium hover:border-muted"
    >
      <RotateCw size={15} aria-hidden="true" /> 重新載入
    </button>
  );
}

export function DataState({
  status,
  message,
  onRetry,
}: {
  status: "loading" | "error";
  message?: string;
  onRetry: () => void;
}) {
  return (
    <Panel className="flex min-h-56 flex-col items-center justify-center px-6 py-10 text-center">
      <h2 className="text-xl font-semibold">
        {status === "loading" ? "正在讀取資料" : "目前無法顯示資料"}
      </h2>
      <p
        role={status === "error" ? "alert" : "status"}
        className="mt-2 max-w-md text-sm leading-6 text-muted"
      >
        {status === "loading" ? "請稍候。" : message}
      </p>
      {status === "error" && (
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <ActionButton onClick={onRetry}>
            再試一次 <ArrowRight size={16} aria-hidden="true" />
          </ActionButton>
        </div>
      )}
    </Panel>
  );
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <Panel className="px-7 py-12 text-center">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted">{description}</p>
    </Panel>
  );
}

export function NotConnected({ title, description }: { title: string; description: string }) {
  return (
    <Panel className="px-7 py-7 sm:px-9">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{description}</p>
    </Panel>
  );
}

export function StatusPill({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "good" | "warn" | "bad" | "neutral";
}) {
  const colors = {
    good: "bg-[#e4efdc] text-[#2e653e]",
    warn: "bg-[#f4ecd5] text-[#815b20]",
    bad: "bg-[#f8e1da] text-[#9c4734]",
    neutral: "bg-[#e9ece7] text-[#536056]",
  };
  return (
    <span
      className={`inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${colors[tone]}`}
    >
      {label}
    </span>
  );
}

export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "時間格式不符"
    : new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
