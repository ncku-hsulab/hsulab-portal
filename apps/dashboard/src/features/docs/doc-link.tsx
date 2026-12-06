import { BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import { NavigationRow } from "@ncku-hsulab/ui/list";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { docPath } from "./links";
import type { DocTarget } from "./model";

/**
 * The one way feature pages point into 說明: `<DocLink topic="tokens" section="compare">`.
 * `docs.test.ts` reads every use in src/ and fails when a topic or section does not exist.
 *
 * - `inline` (default): a text link in a sentence or a footnote, 「了解更多」 by default.
 * - `info`: inside an ⓘ popover (light text on dark).
 * - `row`: a NavigationRow with the book icon, for a Section of related reading.
 *
 * `newTab` opens the topic in a new tab: for ceremony screens, which a link must not leave.
 */
export function DocLink({
  topic,
  section,
  variant = "inline",
  children = "了解更多",
  className,
  newTab = false,
}: DocTarget & {
  variant?: "inline" | "info" | "row";
  children?: ReactNode;
  className?: string;
  newTab?: boolean;
}) {
  const href = docPath({ topic, section });
  if (variant === "row") return <NavigationRow href={href} icon={BookOpen} title={children} />;
  const look = cn(
    "underline-offset-4",
    variant === "info"
      ? "font-medium text-inherit underline decoration-current/40 hover:decoration-current"
      : "text-link hover:underline",
    className,
  );
  if (newTab)
    return (
      <a href={href} target="_blank" rel="noreferrer" className={look}>
        {children}
      </a>
    );
  return (
    <AppLink href={href} className={look}>
      {children}
    </AppLink>
  );
}
