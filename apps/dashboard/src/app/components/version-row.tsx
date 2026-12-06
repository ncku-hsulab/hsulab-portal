import { toast } from "sonner";
import { getPortalVersion } from "@/api/client";
import { DropdownMenuItem } from "@ncku-hsulab/ui/dropdown-menu";
import { useResource } from "@/hooks/use-resource";

/** The release this dashboard was built from; null in development. */
export const dashboardVersion: string | null = import.meta.env.VITE_PORTAL_VERSION || null;

/**
 * The account menu's last row: 「Portal v0.1.91」, quiet. It is the dashboard's own build; while
 * a release rolls out the API may still run another one, shown under it. Choosing it copies.
 */
export function VersionRow() {
  const [api] = useResource(getPortalVersion, ["portal-version"]);
  const apiVersion = api.status === "ready" ? api.value : null;
  const shown = dashboardVersion ?? "開發版";
  const differs =
    apiVersion !== null && dashboardVersion !== null && apiVersion !== dashboardVersion;
  const text = `Portal ${shown}${differs ? `（API ${apiVersion}）` : ""}`;
  return (
    <DropdownMenuItem
      aria-label={`${text}，複製版本`}
      onSelect={() =>
        void navigator.clipboard.writeText(text).then(
          () => toast.success("已複製版本"),
          () => toast.error("無法複製，請長按選取。"),
        )
      }
      className="flex-col items-start gap-0 py-1.5 text-xs text-muted-foreground"
    >
      <span>
        Portal <span className={dashboardVersion ? "font-mono" : undefined}>{shown}</span>
      </span>
      {differs && (
        <span className="text-[11px]">
          API <span className="font-mono">{apiVersion}</span>，更新中
        </span>
      )}
    </DropdownMenuItem>
  );
}
