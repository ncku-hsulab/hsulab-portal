import { Check, CircleAlert, Copy, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Breadcrumbs, type Crumb } from "./breadcrumbs";

/**
 * The top of every page (docs/CONSOLE-IA.md §3): breadcrumbs, then the title with a one-line
 * description, primary and secondary actions on the right (below on phones). Resource pages
 * add a status pill and a copyable id. A refetch shows a small spinner next to the title
 * instead of a skeleton.
 *
 * - `breadcrumbs`: from the shell's trail plus the page's own levels; phones show the parent.
 * - `status`: a pill or StatusText beside the title.
 * - `resourceId`: `{ value, label? }`, shown in mono with a copy button.
 * - `refreshing`: a background read is running.
 */
export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  breadcrumbs,
  status,
  resourceId,
  refreshing,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  status?: ReactNode;
  resourceId?: { value: string; label?: string };
  refreshing?: boolean;
  className?: string;
}) {
  return (
    <header className={cn("mb-6 lg:mb-8", className)}>
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-4 sm:items-end">
        <div className="min-w-0">
          {eyebrow && <p className="mb-1.5 text-xs font-medium text-muted-foreground">{eyebrow}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-balance break-words lg:text-[28px]">
              {title}
            </h1>
            {status}
            {refreshing && (
              <Loader2
                className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-label="正在更新"
              />
            )}
          </div>
          {description && (
            <div className="mt-1.5 max-w-2xl text-sm text-pretty text-muted-foreground">
              {description}
            </div>
          )}
          {resourceId && <CopyId {...resourceId} />}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

function CopyId({ value, label = "ID" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `已複製${label}` : `複製${label}：${value}`}
      onClick={() =>
        navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          () => undefined,
        )
      }
      className="group mt-1.5 -ml-1 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full px-1 font-mono text-[12px] text-muted-foreground hover:text-foreground"
    >
      <span className="truncate">{value}</span>
      {copied ? (
        <Check className="size-3.5 shrink-0 text-success" aria-hidden />
      ) : (
        <Copy className="size-3.5 shrink-0 opacity-60 group-hover:opacity-100" aria-hidden />
      )}
    </button>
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
    <div className="flex flex-col items-center px-6 py-12 text-center">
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
      className="flex flex-col items-center rounded-2xl bg-destructive/[0.04] px-6 py-12 text-center"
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

/** Re-reads the page's data in place (no reload); an icon-only ghost button that spins briefly. */
export function RefreshButton({
  onClick,
  refreshing,
}: {
  onClick: () => void;
  refreshing?: boolean;
}) {
  const [spinning, setSpinning] = useState(false);
  useEffect(() => {
    if (!spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), 700);
    return () => window.clearTimeout(timer);
  }, [spinning]);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="rounded-full text-muted-foreground hover:text-foreground"
      onClick={() => {
        setSpinning(true);
        onClick();
      }}
      aria-label="重新整理"
      title="重新整理"
    >
      <RefreshCw
        className={cn(
          "size-4",
          (spinning || refreshing) && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
    </Button>
  );
}
