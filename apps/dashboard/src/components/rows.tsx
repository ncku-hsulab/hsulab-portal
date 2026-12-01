import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Rows separated by hairlines between them only (no outer frame), edge to edge on phones: the
 * page's side padding is cancelled below `sm`, so each row's own padding lines up with the
 * text around it. The shared list for every page (the model is /cli/devices and Connect).
 * Inside a sheet, pass `bleed="sheet"` (its body is padded 20 px, not 16 px).
 */
/** The same frameless list on an element that cannot be `Rows` (a virtual list, a `dl` const). */
export const rowsClass = "-mx-4 divide-y divide-border sm:mx-0";

export function Rows({
  label,
  children,
  as: Tag = "ul",
  bleed = "page",
  className,
}: {
  label?: string;
  children: ReactNode;
  as?: "ul" | "ol" | "dl" | "div";
  bleed?: "page" | "sheet";
  className?: string;
}) {
  return (
    <Tag
      aria-label={label}
      className={cn(bleed === "sheet" ? "-mx-5 divide-y divide-border" : rowsClass, className)}
    >
      {children}
    </Tag>
  );
}
