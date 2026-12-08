import { useState } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/** Where a link's icon is read; the API rechecks who may see the link on every read. */
export const linkIconSource = (appId: string, link: { id: string; iconId: string | null }) =>
  link.iconId
    ? `/api/v1/apps/${encodeURIComponent(appId)}/links/${encodeURIComponent(link.id)}/icon?v=${link.iconId}`
    : null;

/**
 * A link's own icon (uploaded or from 圖示庫), drawn from the stored image; nothing when the link
 * has none or the image cannot be read. Size from `className` (16 px on a 我的應用 chip).
 */
export function LinkIcon({
  appId,
  link,
  className,
}: {
  appId: string;
  link: { id: string; iconId: string | null };
  className?: string;
}) {
  const source = linkIconSource(appId, link);
  const [failed, setFailed] = useState<string | null>(null);
  if (!source || failed === source) return null;
  return (
    <img
      src={source}
      alt=""
      aria-hidden
      width={128}
      height={128}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(source)}
      className={cn(
        "size-4 shrink-0 rounded-[24%] object-contain ring-1 ring-foreground/8",
        className,
      )}
    />
  );
}
