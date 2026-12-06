import { Button } from "@ncku-hsulab/ui/button";
import { isStandalone } from "@/lib/display-mode";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/**
 * The way into the portal from a page outside it (an email link, a sign-in step). Installed,
 * this page is the app window itself, so the way back is the main action; in a browser tab
 * it stays a quiet link.
 */
export function BackToPortal({
  className,
  quiet = false,
}: {
  className?: string;
  /** Beside another main action: always the quiet link. */
  quiet?: boolean;
}) {
  const installed = !quiet && isStandalone();
  return (
    <Button
      asChild
      variant={installed ? "default" : "ghost"}
      className={cn("rounded-full", installed && "h-12 w-full text-[15px]", className)}
    >
      <a href="/">回到單一入口</a>
    </Button>
  );
}
