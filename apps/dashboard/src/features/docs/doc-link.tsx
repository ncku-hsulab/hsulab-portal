import { BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import { NavigationRow } from "@ncku-hsulab/ui/list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { docPath, type DocTarget } from "./links";

/**
 * The one way feature pages point into the docs site: `<DocLink topic="tokens" section="compare">`.
 * It always opens in a new tab (the docs are another site). `docs.test.ts` reads every use in
 * src/ and fails when a topic or section is not in topics.json.
 *
 * - `inline` (default): a text link in a sentence or a footnote, 「了解更多」 by default.
 * - `info`: inside an ⓘ popover (light text on dark).
 * - `row`: an external NavigationRow with the book icon, for a Section of related reading.
 */
export function DocLink({
  topic,
  section,
  variant = "inline",
  children = "了解更多",
  className,
}: DocTarget & {
  variant?: "inline" | "info" | "row";
  children?: ReactNode;
  className?: string;
}) {
  const href = docPath({ topic, section });
  if (variant === "row")
    return <NavigationRow href={href} external icon={BookOpen} title={children} />;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "underline-offset-4",
        variant === "info"
          ? "font-medium text-inherit underline decoration-current/40 hover:decoration-current"
          : "text-link underline decoration-current/30 hover:decoration-current",
        className,
      )}
    >
      {children}
    </a>
  );
}
