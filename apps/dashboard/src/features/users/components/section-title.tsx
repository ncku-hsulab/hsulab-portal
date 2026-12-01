import type { ReactNode } from "react";
import { InfoTip } from "@/components/info-tip";

/** A heading inside an account's tab: the account's header and tabs sit above it. */
export function SectionTitle({
  title,
  description,
  info,
  actions,
}: {
  title: string;
  description?: ReactNode;
  info?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold tracking-tight">
          {title}
          {info && (
            <InfoTip label={title} className="ml-1.5 -translate-y-0.5">
              {info}
            </InfoTip>
          )}
        </h2>
        {description && (
          <div className="mt-1 max-w-2xl text-sm text-pretty text-muted-foreground">
            {description}
          </div>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
