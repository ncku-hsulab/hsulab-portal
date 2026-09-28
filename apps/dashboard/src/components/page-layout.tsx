import { CircleAlert, Plug, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Page title row: title and description on the left, actions on the right. */
export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between lg:mb-8">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1.5 text-xs font-medium text-muted-foreground">{eyebrow}</p>}
        <h1 className="text-2xl font-semibold tracking-tight text-balance lg:text-[28px]">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-sm text-pretty text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card shadow-soft", className)}>
      {children}
    </section>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card/60 px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 grid size-11 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {icon}
        </div>
      )}
      <p className="font-medium">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-pretty text-muted-foreground">{description}</p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** Loading skeleton or a load error with retry, for one resource. */
export function DataState({
  status,
  message,
  onRetry,
  rows = 3,
}: {
  status: "loading" | "error";
  message?: string;
  onRetry: () => void;
  rows?: number;
}) {
  if (status === "loading")
    return (
      <output className="grid gap-3" aria-label="正在讀取資料">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-20 rounded-2xl" />
        ))}
      </output>
    );
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-2xl border border-destructive/20 bg-destructive/[0.03] px-6 py-12 text-center"
    >
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-destructive/10 text-destructive">
        <CircleAlert className="size-5" />
      </div>
      <p className="font-medium">目前無法顯示資料</p>
      {message && (
        <p className="mt-1 max-w-md text-sm text-pretty text-muted-foreground">{message}</p>
      )}
      <Button variant="outline" className="mt-5 rounded-full" onClick={onRetry}>
        <RefreshCw />
        再試一次
      </Button>
    </div>
  );
}

/** A capability the API does not offer yet; says so instead of faking it. */
export function NotConnected({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex items-start gap-4 rounded-2xl border border-dashed border-border bg-card/60 p-5">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
        <Plug className="size-[18px]" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

/** Inline result or error message that stays on the page. */
export function Notice({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: "info" | "success" | "error" | "warning";
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const content = (
    <>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </>
  );
  const style = cn(
    "flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm leading-6",
    tone === "info" && "bg-muted text-foreground",
    tone === "success" && "bg-success-soft text-success",
    tone === "warning" && "bg-warning-soft text-warning",
    tone === "error" && "bg-destructive/10 text-destructive",
    className,
  );
  return tone === "error" ? (
    <div role="alert" className={style}>
      {content}
    </div>
  ) : (
    <output className={style}>{content}</output>
  );
}

export function RefreshButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="outline"
      className="rounded-full max-sm:size-10 max-sm:px-0"
      onClick={onClick}
      aria-label="重新載入"
    >
      <RefreshCw />
      <span className="max-sm:hidden">重新載入</span>
    </Button>
  );
}
