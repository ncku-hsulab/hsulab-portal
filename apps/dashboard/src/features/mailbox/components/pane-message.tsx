import type { ReactNode } from "react";

/** Empty, no-result or error text placed directly in a pane, without a card around it. */
export function PaneMessage({
  icon,
  title,
  description,
  action,
  alert = false,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  alert?: boolean;
}) {
  return (
    <div
      role={alert ? "alert" : undefined}
      className="flex flex-col items-center px-6 py-16 text-center"
    >
      <span
        className={
          alert
            ? "mb-3 grid size-10 place-items-center rounded-full bg-destructive/10 text-destructive [&_svg]:size-5"
            : "mb-3 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5"
        }
        aria-hidden
      >
        {icon}
      </span>
      <p className="text-sm font-medium">{title}</p>
      {description && (
        <p className="mt-1 max-w-xs text-[13px] text-pretty text-muted-foreground">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
