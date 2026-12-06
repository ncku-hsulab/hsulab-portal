import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SegmentedOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean };

/**
 * A few choices in one pill, sized for a thumb. `radio` picks a value (a setting); `tabs`
 * switches what the page shows below it, whose panels carry `segmentedPanelId(id, value)`.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  kind = "radio",
  id,
  disabled,
  size = "md",
  className,
}: {
  label: string;
  value: T | null;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  kind?: "radio" | "tabs";
  /** Tabs: the prefix linking each tab to its panel. */
  id?: string;
  disabled?: boolean;
  /** "sm": 28 px, for a control beside a group's title (使用狀況's 即時 | 24 小時). Its tap
   * area still reaches 44 px. */
  size?: "md" | "sm";
  className?: string;
}) {
  const tabs = kind === "tabs";
  // Arrow keys move between the choices, as in a native radio group or tab list.
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const enabled = options.filter((option) => !option.disabled && !disabled);
    if (!enabled.length) return;
    const index = enabled.findIndex((option) => option.value === value);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? enabled.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length;
    event.preventDefault();
    const target = enabled[next]!;
    onChange(target.value);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(target.value)}"]`)
      ?.focus();
  }
  return (
    <div
      role={tabs ? "tablist" : "radiogroup"}
      aria-label={label}
      className={cn("inline-flex max-w-full shrink-0 rounded-full bg-muted p-0.5", className)}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            data-value={option.value}
            // A segmented pill; native radios and tabs cannot carry this layout.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            role={tabs ? "tab" : "radio"}
            aria-checked={tabs ? undefined : on}
            aria-selected={tabs ? on : undefined}
            aria-controls={tabs && id ? segmentedPanelId(id, option.value) : undefined}
            id={tabs && id ? segmentedTabId(id, option.value) : undefined}
            tabIndex={on || (value === null && option === options[0]) ? 0 : -1}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={onKeyDown}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50",
              size === "sm"
                ? "relative h-7 px-2.5 text-[12px] before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 before:content-['']"
                : "min-h-9 px-3.5 text-[13px] pointer-coarse:min-h-10",
              on
                ? "bg-card font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export const segmentedPanelId = (id: string, value: string) => `${id}-panel-${value}`;
export const segmentedTabId = (id: string, value: string) => `${id}-tab-${value}`;
