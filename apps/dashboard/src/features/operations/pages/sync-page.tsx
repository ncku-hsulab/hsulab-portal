import { useEffect, useRef, useState } from "react";
import { getSyncOverview } from "@/api/client";
import { DataState, PageHeader } from "@/components/page-layout";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { SyncDetails } from "../sync/details";
import { GithubPeopleSection } from "../sync/github-people";
import { isActive } from "../sync/model";
import { SyncSources } from "../sync/sources";

const reread = () => queryClient.invalidateQueries({ queryKey: ["admin", "sync"] });

/** Cached observations and durable work only; provider calls run outside the identity API. */
export function SyncPage() {
  const [resource, reload] = useResource(getSyncOverview, ["admin", "sync"]);
  const [now, setNow] = useState(() => Date.now());
  const active = resource.status === "ready" && resource.value.jobs.some(isActive);
  const wasActive = useRef(active);

  // "3 分鐘前" stays true while the page is open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // Follow queued work until it finishes, then re-read the people it may have changed.
  useEffect(() => {
    if (wasActive.current && !active) void reread();
    wasActive.current = active;
    if (!active) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reread();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [active]);

  return (
    <>
      <PageHeader title="同步中心" />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <>
          <SyncSources overview={resource.value} now={now} onQueued={() => void reread()} />
          <GithubPeopleSection now={now} />
          <SyncDetails overview={resource.value} />
        </>
      )}
    </>
  );
}
