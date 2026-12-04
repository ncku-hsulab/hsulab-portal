import { CircleAlert, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { InfoTip } from "./info-tip";
import { sectionSurface } from "./list";

export { PageHeader, SectionCrumbs } from "./page-header";

/** One line and at most one action (docs/UI-PATTERNS.md §1e); detail sits behind an ⓘ. */
export function EmptyState({
  icon,
  title,
  info,
  description,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  /** Behind an ⓘ after the line. */
  info?: ReactNode;
  /** The same as `info` (older name), for pages another branch is still changing. */
  description?: ReactNode;
  action?: ReactNode;
}) {
  const more = info ?? description;
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 grid size-11 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {icon}
        </div>
      )}
      <p className="text-[15px] text-muted-foreground">
        {title}
        {more && <InfoTip label="這裡">{more}</InfoTip>}
      </p>
      {action && <div className="mt-4">{action}</div>}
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
      <output aria-label="正在讀取資料" className={cn("block", sectionSurface)}>
        {Array.from({ length: rows }, (_, index) => (
          <span key={index} className="flex items-center gap-3 px-4">
            <Skeleton className="size-8 shrink-0 rounded-[9px]" />
            <span className="grid min-h-14 flex-1 content-center gap-2 py-3 [span+span>&]:border-t [span+span>&]:border-border/60">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-3/5" />
            </span>
          </span>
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

/**
 * @deprecated Refresh is automatic (docs/UI-PATTERNS.md §2). Kept only for 應用路由, which another
 * branch is still changing; remove with it.
 */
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

/**
 * A text action on the nav bar's line (docs/UI-PATTERNS.md §1c): 儲存, 完成, 編輯. A form page
 * puts its submit here (`type="submit"` with `form`), not in a box at the bottom.
 */
export function NavButton({
  children,
  onClick,
  type = "button",
  form,
  busy,
  disabled,
  strong = true,
  tour,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  /** The form's id, for a submit outside the form element. */
  form?: string;
  busy?: boolean;
  disabled?: boolean;
  /** The confirming action (儲存, 完成) is bold; 取消 and 編輯 are not. */
  strong?: boolean;
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
}) {
  return (
    <button
      type={type}
      form={form}
      onClick={onClick}
      disabled={disabled || busy}
      data-tour={tour}
      className={cn(
        "-mr-2 inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[17px] text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:text-muted-foreground/60",
        strong && "font-semibold",
      )}
    >
      {busy && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
      {children}
    </button>
  );
}
