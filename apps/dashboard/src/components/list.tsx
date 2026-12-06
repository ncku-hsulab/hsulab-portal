import { Check, ChevronRight, Copy, Loader2, type LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import { InfoTip } from "./info-tip";
import { row, sectionGap, type } from "./tokens";

/*
 * The list family (docs/UI-PATTERNS.md §3), SwiftUI style:
 *
 *   <List>
 *     <Section caption="登入方式" info="…" footer="…">
 *       <NavigationRow href=… icon={KeyRound} title="Passkey" value="2 把" />
 *       <ToggleRow label="…" checked=… onChange=… />
 *       <CopyRow label="Client ID" value=… />
 *     </Section>
 *   </List>
 *
 * Every row is 44 px or taller, adapts from phone to desktop on its own and takes its ⓘ through
 * `info`. Feature code never draws its own row, group surface or hairline.
 */

const InSection = createContext(false);

/** Whether rows render inside a Section (choice rows wrap themselves otherwise). */
export const useInGroup = () => useContext(InSection);

/** Sections inside a dialog or sheet: rounded and inset by default, never edge to edge. */
const InsetDefault = createContext(false);

/** Makes every Section below it inset (a page's flow hosted in a dialog). */
export function InsetSections({ children }: { children: ReactNode }) {
  return <InsetDefault.Provider value>{children}</InsetDefault.Provider>;
}

/** The surface a Section draws, for an element that cannot be a Section (a virtual list). */
export const sectionSurface = "-mx-4 overflow-hidden bg-card sm:mx-0 sm:rounded-2xl";

/** Stacks a page's sections with one rhythm. Optional: a page of Sections is a List already. */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className}>{children}</div>;
}

type Caption =
  | {
      /** A few words above the group (「登入方式」). */
      caption: ReactNode;
      /** Longer explanation of the group, behind an ⓘ right after the caption. */
      info?: ReactNode;
    }
  | {
      caption?: undefined;
      /**
       * Never without a caption: an ⓘ always follows a visible label. Give the group a caption,
       * put the explanation behind the page's ⓘ, or use the one-line footer.
       */
      info?: undefined;
    };

/**
 * One group of rows on one surface, a short caption above, at most one footer line below. Edge
 * to edge on phones (the page padding is cancelled), inset and rounded from `sm` up. No
 * borders: the surface and the hairlines between rows do the grouping.
 */
export function Section({
  caption,
  info,
  action,
  footer,
  label,
  inset: insetProp,
  children,
  className,
  tour,
}: Caption & {
  /** A text action at the caption's right (「新增」): `GroupAction`. */
  action?: ReactNode;
  /** One line under the group. */
  footer?: ReactNode;
  /** Accessible name when there is no caption. */
  label?: string;
  /** Always rounded and inset, never edge to edge (inside a sheet or a dialog). */
  inset?: boolean;
  children: ReactNode;
  className?: string;
  /** A `data-tour` anchor on the group. */
  tour?: string;
}) {
  const inset = useContext(InsetDefault) || Boolean(insetProp);
  const captionText = typeof caption === "string" ? caption : label;
  return (
    <section aria-label={captionText} data-tour={tour} className={cn(sectionGap, className)}>
      {(caption || action) && (
        <div
          className={cn(
            "mb-1.5 flex min-h-7 items-end justify-between gap-3",
            inset ? "px-4" : "px-0 sm:px-4",
          )}
        >
          <h2 className={cn("min-w-0", type.caption)}>
            {caption}
            {caption && info && <InfoTip label={captionText ?? "這一組"}>{info}</InfoTip>}
          </h2>
          {action && <div className="flex shrink-0 items-center gap-1 text-[13px]">{action}</div>}
        </div>
      )}
      <ul className={cn("overflow-hidden bg-card", inset ? "rounded-2xl" : sectionSurface)}>
        <InSection.Provider value>{children}</InSection.Provider>
      </ul>
      {footer && <Footnote className={inset ? "px-4" : undefined}>{footer}</Footnote>}
    </section>
  );
}

/** One line under a group. Longer text belongs behind an ⓘ. */
export function Footnote({
  children,
  info,
  infoLabel = "這一行",
  className,
}: {
  children: ReactNode;
  /** The line's ⓘ, after its last word. */
  info?: ReactNode;
  /** What the ⓘ is about, for screen readers. */
  infoLabel?: string;
  className?: string;
}) {
  return (
    <p className={cn("mt-1.5 sm:px-4", type.secondary, className)}>
      {children}
      {info && <InfoTip label={infoLabel}>{info}</InfoTip>}
    </p>
  );
}

export type RowTone = "default" | "good" | "warn" | "bad" | "muted";

const toneClass: Record<RowTone, string> = {
  default: "text-muted-foreground",
  good: "text-success",
  warn: "text-warning",
  bad: "text-destructive",
  muted: "text-muted-foreground",
};

/** The usual leading tile: an icon on a soft square. */
export function RowIcon({
  icon: Icon,
  tone,
}: {
  icon: LucideIcon;
  tone?: "default" | "destructive" | "action";
}) {
  return (
    <span
      className={cn(
        row.iconTile,
        tone === "destructive" && "bg-destructive/10 text-destructive",
        tone === "action" && "bg-accent text-link",
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
    </span>
  );
}

type RowProps = {
  icon?: LucideIcon;
  /** Instead of `icon`: an avatar or an app's own icon. */
  leading?: ReactNode;
  label: ReactNode;
  /** The ⓘ after the label. */
  info?: ReactNode;
  /** Small chips right after the label (a state, a role). */
  badges?: ReactNode;
  /** A short second line under the label. */
  detail?: ReactNode;
  value?: ReactNode;
  tone?: RowTone;
  /**
   * Phones put a long value under the label instead of squeezing it: `"auto"` does so for text
   * values longer than a few words; `true` always; `false` never.
   */
  stack?: "auto" | boolean;
  /** Mono value (an address, an ID). */
  mono?: boolean;
  trailing?: ReactNode;
  href?: string;
  /** With `href`: a section's own router instead of the app's. */
  onNavigate?: () => void;
  onClick?: () => void;
  destructive?: boolean;
  /** An action row (「新增 Passkey」): the label reads as a button. */
  action?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** Greyed (switched off), still interactive. */
  muted?: boolean;
  /** Force the chevron on or off (default: on for links). */
  chevron?: boolean;
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
  /** Opens elsewhere (another app); a plain link in a new tab. */
  external?: boolean;
  /** `div` inside a list that already draws the `li` (VirtualList). */
  as?: "li" | "div";
  /** Rises in once on a first load (lists); `index` staggers it. */
  appear?: boolean;
  index?: number;
};

const LONG_VALUE = 16;

/**
 * The one row every variant draws: leading · label (ⓘ, chips, second line) · value · trailing
 * · chevron. Use the named variants below in feature code.
 */
export function Row({
  icon,
  leading,
  label,
  info,
  badges,
  detail,
  value,
  tone = "default",
  stack = "auto",
  mono,
  trailing,
  href,
  onNavigate,
  onClick,
  destructive,
  action,
  busy,
  disabled,
  muted,
  chevron,
  tour,
  external,
  as = "li",
  appear = false,
  index = 0,
}: RowProps) {
  const reduced = useReducedMotion();
  const showChevron = chevron ?? (href !== undefined && !external);
  const hasValue = value !== undefined && value !== null && value !== false;
  const stacked =
    hasValue &&
    (stack === true ||
      (stack === "auto" && typeof value === "string" && [...value].length > LONG_VALUE));
  const labelText = typeof label === "string" ? label : "這一列";
  const body = (
    <>
      {(icon || leading) && (
        <span className={cn("shrink-0", muted && "opacity-50")}>
          {leading ??
            (icon && (
              <RowIcon
                icon={icon}
                tone={destructive ? "destructive" : action ? "action" : undefined}
              />
            ))}
        </span>
      )}
      <span className={cn(row.body, stacked && "max-sm:flex-wrap max-sm:gap-y-0.5")}>
        <span className={cn("min-w-0 flex-1", stacked && "max-sm:basis-full")}>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cn(
                "min-w-0 break-words",
                type.rowLabel,
                destructive ? "text-destructive" : action ? "text-link" : "text-foreground",
                (disabled || muted) && "text-muted-foreground",
              )}
            >
              {label}
              {info && <InfoTip label={labelText}>{info}</InfoTip>}
            </span>
            {badges}
          </span>
          {detail && (
            <span className={cn("mt-0.5 block [overflow-wrap:anywhere]", type.secondary)}>
              {detail}
            </span>
          )}
        </span>
        {hasValue && (
          <span
            className={cn(
              "min-w-0 shrink-0 text-right",
              type.rowLabel,
              toneClass[tone],
              mono && "font-mono text-[13px]",
              stacked
                ? "max-sm:basis-full max-sm:text-left max-sm:[overflow-wrap:anywhere] sm:max-w-[55%] sm:truncate"
                : "max-w-[55%] truncate",
            )}
          >
            {value}
          </span>
        )}
        {busy && (
          <Loader2
            className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-label="處理中"
          />
        )}
        {trailing}
        {showChevron && (
          <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground/70" aria-hidden />
        )}
      </span>
    </>
  );
  const rowClass = cn("group flex w-full items-center gap-3 text-left", row.pad);
  let content: ReactNode;
  if (href !== undefined)
    content = external ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-tour={tour}
        className={cn(rowClass, row.interactive)}
      >
        {body}
      </a>
    ) : (
      <AppLink
        href={href}
        onNavigate={onNavigate}
        data-tour={tour}
        aria-disabled={disabled || undefined}
        className={cn(rowClass, row.interactive)}
      >
        {body}
      </AppLink>
    );
  else if (onClick)
    content = (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || busy}
        data-tour={tour}
        className={cn(rowClass, row.interactive, "disabled:cursor-default")}
      >
        {body}
      </button>
    );
  else
    content = (
      <div data-tour={tour} className={rowClass}>
        {body}
      </div>
    );
  const Item = as === "div" ? m.div : m.li;
  return (
    <Item
      initial={reduced || !appear ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
    >
      {content}
    </Item>
  );
}

/**
 * A row that opens a page: icon · title (chips) · subtitle · value · chevron. With `onClick`
 * instead of `href` it opens something that is not a page (a sheet, a step) and still shows the
 * chevron.
 */
export function NavigationRow({
  title,
  subtitle,
  ...props
}: Omit<RowProps, "label" | "detail" | "onClick" | "href"> & {
  title: ReactNode;
  subtitle?: ReactNode;
} & ({ href: string; onClick?: undefined } | { onClick: () => void; href?: undefined })) {
  return (
    <Row label={title} detail={subtitle} {...props} chevron={props.chevron ?? !props.external} />
  );
}

/** A value to read: label · value. A long value goes under the label on phones. */
export function ValueRow(
  props: Omit<RowProps, "href" | "onClick" | "onNavigate" | "external" | "chevron" | "action">,
) {
  return <Row {...props} />;
}

/** A row that does something: tinted (`action` look by default), or red with `destructive`. */
export function ActionRow({
  destructive,
  ...props
}: Omit<RowProps, "href" | "onNavigate" | "external" | "action"> & { onClick: () => void }) {
  return <Row {...props} destructive={destructive} action={!destructive} />;
}

/** A value to copy: the whole row copies, with one confirmation (✓ 已複製) everywhere. */
export function CopyRow({
  label,
  value,
  display,
  mono = true,
  icon,
  info,
  detail,
}: {
  label: ReactNode;
  /** What is copied. */
  value: string;
  /** What is shown, when not `value` itself. */
  display?: ReactNode;
  mono?: boolean;
  icon?: LucideIcon;
  info?: ReactNode;
  detail?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const name = typeof label === "string" ? label : "內容";
  const Mark = copied ? Check : Copy;
  return (
    <li>
      <div className={cn("group relative flex w-full items-center gap-3", row.pad)}>
        {icon && <RowIcon icon={icon} />}
        <span className={cn(row.body, "max-sm:flex-wrap max-sm:gap-y-0.5")}>
          <span className="min-w-0 flex-1 max-sm:basis-full">
            <span className={cn("block", type.rowLabel)}>
              {label}
              {info && <InfoTip label={name}>{info}</InfoTip>}
            </span>
            {detail && <span className={cn("mt-0.5 block", type.secondary)}>{detail}</span>}
          </span>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard.writeText(value).then(
                () => setCopied(true),
                () => toast.error("無法複製，請長按選取。"),
              )
            }
            aria-label={copied ? `已複製${name}` : `複製${name}`}
            className="flex min-h-9 min-w-0 items-center gap-2 rounded-lg text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none max-sm:basis-full sm:max-w-[60%]"
          >
            <span
              className={cn(
                "min-w-0 flex-1 [overflow-wrap:anywhere] sm:text-right",
                mono ? "font-mono text-[13px]" : type.rowLabel,
              )}
            >
              {display ?? value}
            </span>
            <Mark
              className={cn("size-4 shrink-0", copied ? "text-success" : "opacity-70")}
              aria-hidden
            />
          </button>
          <output className="sr-only">{copied ? "已複製" : ""}</output>
        </span>
      </div>
    </li>
  );
}

/** A person or an account: avatar · name (chips) · one line · chevron or a button. */
export function ProfileRow({
  avatar,
  name,
  subtitle,
  ...props
}: Omit<RowProps, "label" | "detail" | "leading" | "icon"> & {
  avatar: ReactNode;
  name: ReactNode;
  subtitle?: ReactNode;
}) {
  return <Row leading={avatar} label={name} detail={subtitle} {...props} />;
}

/** A text button at a row's end (「登出」, 「連結」), iOS style: no frame, tinted text. */
export function RowButton({
  children,
  onClick,
  destructive,
  busy,
  disabled,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  destructive?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** A fuller accessible name (「登出 iPhone」). */
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      aria-label={label}
      className={cn(
        "-mr-2 inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[15px] transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-50",
        destructive ? "text-destructive" : "text-link",
      )}
    >
      {busy && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
      {children}
    </button>
  );
}

/** A setting that applies at once: label (a short second line) · switch. The row toggles. */
export function ToggleRow({
  icon,
  label,
  info,
  detail,
  checked,
  disabled,
  busy,
  onChange,
}: {
  icon?: LucideIcon;
  label: ReactNode;
  info?: ReactNode;
  /** A few words; longer explanations go behind `info`. */
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  const name = typeof label === "string" ? label : "這個設定";
  return (
    <li>
      <div className={cn("flex w-full items-center gap-3", row.pad)}>
        {icon && <RowIcon icon={icon} />}
        <span className={row.body}>
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block",
                type.rowLabel,
                disabled && !checked && "text-muted-foreground",
              )}
            >
              {/* The label toggles; the ⓘ beside it opens without toggling. */}
              <label htmlFor={id} className="cursor-pointer">
                {label}
              </label>
              {info && <InfoTip label={name}>{info}</InfoTip>}
            </span>
            {detail && (
              <label
                htmlFor={id}
                className={cn("mt-0.5 block cursor-pointer text-pretty", type.secondary)}
              >
                {detail}
              </label>
            )}
          </span>
          {busy && (
            <Loader2
              className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-label="處理中"
            />
          )}
          <Switch
            id={id}
            checked={checked}
            disabled={disabled || busy}
            onCheckedChange={onChange}
          />
        </span>
      </div>
    </li>
  );
}

/** One choice of a few: label · check mark on the chosen one. Prefer `ChoiceRows` for a set. */
export function ChoiceRow({
  label,
  detail,
  icon,
  selected,
  onSelect,
  disabled,
}: {
  label: ReactNode;
  detail?: ReactNode;
  icon?: LucideIcon;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        disabled={disabled}
        onClick={onSelect}
        className={cn(
          "flex w-full items-center gap-3 text-left",
          row.pad,
          row.interactive,
          "disabled:opacity-50",
        )}
      >
        {icon && <RowIcon icon={icon} />}
        <span className={row.body}>
          <span className="min-w-0 flex-1">
            <span className={cn("block break-words", type.rowLabel)}>{label}</span>
            {detail && <span className={cn("mt-0.5 block", type.secondary)}>{detail}</span>}
          </span>
          <Check
            className={cn("size-5 shrink-0 text-link", !selected && "invisible")}
            aria-hidden
            strokeWidth={2.5}
          />
        </span>
      </button>
    </li>
  );
}

/**
 * A form field as a row (docs/UI-PATTERNS.md §1c): the label on the left, the control on the
 * right, iOS style. `stacked` puts the label above (a long text, a picker). Give the control
 * `insetControl` so it has no frame of its own.
 */
export function FieldRow({
  id,
  label,
  info,
  stacked = false,
  hint,
  children,
}: {
  /** The control's id, for the label. */
  id?: string;
  label: ReactNode;
  info?: ReactNode;
  stacked?: boolean;
  /** A few words under the control (a format, an error). */
  hint?: ReactNode;
  children: ReactNode;
}) {
  const name = typeof label === "string" ? label : "這個欄位";
  return (
    <li className="pl-4">
      <div
        className={cn(
          "min-w-0 pr-4 [li+li_&]:border-t [li+li_&]:border-border/80",
          stacked ? "grid gap-1 py-2.5" : "flex min-h-12 items-center gap-3",
        )}
      >
        <span
          className={cn(
            "shrink-0",
            stacked ? type.secondary : cn("w-[6.5rem] sm:w-32", type.rowLabel),
          )}
        >
          <label htmlFor={id}>{label}</label>
          {info && <InfoTip label={name}>{info}</InfoTip>}
        </span>
        <div className="min-w-0 flex-1">
          {children}
          {hint && <p className={cn("pb-2", type.secondary)}>{hint}</p>}
        </div>
      </div>
    </li>
  );
}

/** A control inside a FieldRow: no frame, no fill; the row is the field. */
export const insetControl =
  "h-12 w-full min-w-0 rounded-none border-0 bg-transparent px-0 text-[15px] shadow-none outline-none placeholder:text-muted-foreground/70 focus-visible:ring-0 disabled:opacity-60 md:text-[15px] dark:bg-transparent";

/** A text action in a group's caption line (「分享」, 「新增」): tinted, no frame. */
export function GroupAction({
  children,
  onClick,
  icon: Icon,
  disabled,
  tour,
}: {
  children: ReactNode;
  onClick: () => void;
  icon?: LucideIcon;
  disabled?: boolean;
  /** A `data-tour` anchor. */
  tour?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-tour={tour}
      className="-mr-2 inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-[15px] text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:text-muted-foreground"
    >
      {Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * A row of a log or table on a wide page (a machine's 活動): from `lg` up its cells line up
 * in `template`'s columns under a `ColumnsHeader`; below that it is an ordinary row, label ·
 * second line · value, since columns do not fit a phone.
 */
export function ColumnsRow({
  template,
  cells,
  label,
  detail,
  value,
}: {
  /** CSS grid columns, shared with the `ColumnsHeader`. */
  template: string;
  cells: ReactNode[];
  label: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
}) {
  return (
    <li className={cn("flex", row.pad)}>
      <span className={cn(row.body, "lg:hidden")}>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", type.rowLabel)}>{label}</span>
          {detail && <span className={cn("mt-0.5 block", type.secondary)}>{detail}</span>}
        </span>
        {value !== undefined && (
          <span className={cn("shrink-0 text-right text-muted-foreground", type.rowLabel)}>
            {value}
          </span>
        )}
      </span>
      <span
        className={cn(row.body, "hidden gap-4 lg:grid lg:items-center", type.rowLabel)}
        style={{ gridTemplateColumns: template }}
      >
        {cells.map((cell, index) => (
          <span key={index} className="min-w-0 truncate">
            {cell}
          </span>
        ))}
      </span>
    </li>
  );
}

/** The column names above `ColumnsRow`s, from `lg` up (in a sticky bar or a caption). */
export function ColumnsHeader({
  template,
  columns,
  className,
}: {
  template: string;
  columns: { label: string; align?: "end" }[];
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn("hidden gap-4 px-4 lg:grid", type.caption, className)}
      style={{ gridTemplateColumns: template }}
    >
      {columns.map((column) => (
        <span key={column.label} className={cn("truncate", column.align === "end" && "text-right")}>
          {column.label}
        </span>
      ))}
    </div>
  );
}
