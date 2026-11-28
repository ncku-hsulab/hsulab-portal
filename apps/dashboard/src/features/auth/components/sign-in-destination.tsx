import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { getSignInDestination, signInDestinationIcon } from "@/api/client";

/**
 * Where this sign-in continues: the portal itself without a `returnTo`; otherwise the app the
 * API names for it (with its icon), "lookup" while that is on its way, or "unnamed" when the
 * API cannot name it (unknown, disabled or too long to ask about).
 */
export type Destination =
  | { state: "portal" }
  | { state: "lookup" }
  | { state: "app"; name: string; icon: string | null }
  | { state: "unnamed" };

export function useSignInDestination(returnTo: string | null): Destination {
  const [found, setFound] = useState<{ for: string; value: Destination } | null>(null);
  useEffect(() => {
    if (!returnTo) return;
    const controller = new AbortController();
    getSignInDestination(returnTo, controller.signal)
      .then((destination) =>
        setFound({
          for: returnTo,
          value: destination?.name
            ? {
                state: "app",
                name: destination.name,
                icon: destination.icon ? signInDestinationIcon(returnTo) : null,
              }
            : { state: "unnamed" },
        }),
      )
      .catch(() => {
        if (!controller.signal.aborted) setFound({ for: returnTo, value: { state: "unnamed" } });
      });
    return () => controller.abort();
  }, [returnTo]);
  if (!returnTo) return { state: "portal" };
  return found?.for === returnTo ? found.value : { state: "lookup" };
}

/** The ceremony's last line: where the browser is going now. */
export function leavingFor(destination: Destination): string {
  if (destination.state === "app") return `正在前往 ${destination.name}…`;
  if (destination.state === "portal") return "正在進入單一入口…";
  return "正在返回應用…";
}

/** One quiet line under the heading that says where signing in leads. */
export function DestinationLine({ destination }: { destination: Destination }) {
  const reduced = useReducedMotion() ?? false;
  if (destination.state === "portal")
    return <p className="mt-1.5 text-sm text-muted-foreground">登入以前往 HsuLab 單一入口</p>;
  if (destination.state !== "app")
    return (
      <p className="mt-1.5 text-sm text-muted-foreground">
        {/* Kept as tall as the named line, so the form does not move when the name arrives. */}
        <span className={destination.state === "lookup" ? "invisible" : undefined}>
          登入後會返回原本的應用。
        </span>
      </p>
    );
  return (
    <motion.p
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25 }}
      className="mt-1.5 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"
    >
      <span className="shrink-0">登入以繼續前往</span>
      <DestinationIcon name={destination.name} source={destination.icon} />
      <span className="truncate font-medium text-foreground">{destination.name}</span>
    </motion.p>
  );
}

function DestinationIcon({ name, source }: { name: string; source: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      aria-hidden
      className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-[6px] bg-muted text-[11px] font-semibold text-foreground"
    >
      {source && !failed ? (
        <img
          src={source}
          alt=""
          width={20}
          height={20}
          className="size-full object-contain"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        name.slice(0, 1)
      )}
    </span>
  );
}
