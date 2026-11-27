import { useEffect, useRef, useState } from "react";
import { getSyncOverview } from "@/api/client";
import type { SyncOverview } from "@/api/contract";
import { DataState, PageHeader } from "@/components/page-layout";
import { Segmented, segmentedPanelId, segmentedTabId } from "@/components/segmented";
import { StatusText } from "@/components/status-text";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { loadGithubPeople } from "../client";
import { CloudflareResources, SyncHistory } from "../sync/details";
import { GithubPeopleSection } from "../sync/github-people";
import { isActive, needingAction, overallHealth, parseSyncTab, type SyncTab } from "../sync/model";
import { SourceLine } from "../sync/sources";

const reread = () => queryClient.invalidateQueries({ queryKey: ["admin", "sync"] });
const TABS_ID = "sync-tabs";

/** The tab in ?tab=, following back/forward; switching replaces the entry (siblings). */
function useSyncTab(): [SyncTab, (tab: SyncTab) => void] {
  const [tab, setTab] = useState(() => parseSyncTab(window.location.search));
  useEffect(() => {
    const sync = () => setTab(parseSyncTab(window.location.search));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  return [
    tab,
    (next) => {
      const url = new URL(window.location.href);
      if (next === "github") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(window.history.state, "", url);
      setTab(next);
    },
  ];
}

/** Cached observations and durable work only; provider calls run outside the identity API. */
export function SyncPage() {
  const [resource, reload] = useResource(getSyncOverview, ["admin", "sync"]);
  const [people] = useResource(loadGithubPeople, ["admin", "sync", "github-people"]);
  const [tab, setTab] = useSyncTab();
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

  if (resource.status !== "ready")
    return (
      <>
        <PageHeader title="同步中心" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      </>
    );
  const overview = resource.value;
  const pending = people.status === "ready" ? needingAction(people.value.people) : 0;
  return (
    <>
      <PageHeader title="同步中心" description={<Overall overview={overview} now={now} />} />
      <Segmented
        kind="tabs"
        id={TABS_ID}
        label="同步來源"
        value={tab}
        onChange={setTab}
        className="mb-5"
        options={[
          {
            value: "github",
            label: (
              <>
                GitHub
                {pending > 0 && (
                  <span className="text-destructive tabular-nums">
                    <span aria-hidden>· </span>
                    {pending}
                    <span className="sr-only"> 人需處理</span>
                  </span>
                )}
              </>
            ),
          },
          { value: "cloudflare", label: "Cloudflare" },
          { value: "log", label: "紀錄" },
        ]}
      />
      <div
        role="tabpanel"
        id={segmentedPanelId(TABS_ID, tab)}
        aria-labelledby={segmentedTabId(TABS_ID, tab)}
        className="outline-none"
      >
        {tab === "log" ? (
          <SyncHistory jobs={overview.jobs} />
        ) : (
          <SourceTab provider={tab} overview={overview} now={now} />
        )}
      </div>
    </>
  );
}

function Overall({ overview, now }: { overview: SyncOverview; now: number }) {
  const health = overallHealth(overview, now);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <StatusText label={health.label} tone={health.tone} className="font-normal" />
      {health.when && <span className="before:mr-1.5 before:content-['·']">{health.when}</span>}
    </span>
  );
}

function SourceTab({
  provider,
  overview,
  now,
}: {
  provider: "github" | "cloudflare";
  overview: SyncOverview;
  now: number;
}) {
  const source = overview.sources.find((item) => item.provider === provider);
  if (!source)
    return <p className="py-10 text-center text-sm text-muted-foreground">沒有這個同步來源。</p>;
  return (
    <>
      <SourceLine
        key={provider}
        source={source}
        overview={overview}
        now={now}
        onQueued={() => void reread()}
      />
      <div className="mt-5">
        {provider === "github" ? <GithubPeopleSection /> : <CloudflareResources source={source} />}
      </div>
    </>
  );
}
