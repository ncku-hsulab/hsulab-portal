import { useState } from "react";
import type { DirectoryApp } from "@/api/contract";

/** The API rechecks visibility on every image read; unavailable icons fall back to the name. */
export function ApplicationIcon({ app }: { app: Pick<DirectoryApp, "id" | "name" | "iconId"> }) {
  const [failed, setFailed] = useState<string | null>(null);
  const source = app.iconId
    ? `/api/v1/apps/${encodeURIComponent(app.id)}/icon?v=${app.iconId}`
    : null;
  return (
    <span
      aria-hidden
      className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-sm font-semibold"
    >
      {source && failed !== source ? (
        <img
          src={source}
          alt=""
          width={128}
          height={128}
          className="size-full object-contain"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(source)}
        />
      ) : (
        app.name.slice(0, 1)
      )}
    </span>
  );
}
