import { Settings2 } from "lucide-react";
import { useState } from "react";
import { DataState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import { NasAccountDetail } from "./admin-account-detail";
import { NasAccountList } from "./admin-accounts";
import {
  nasDepth,
  nasNotice,
  nasParent,
  nasStatusLine,
  nasViewPath,
  parseNasView,
  type NasFilter,
} from "./admin-model";
import { NasMissing, NasSettingsView, NasSso } from "./admin-settings";
import { getNasOverview, type NasOverview } from "./client";

/**
 * NAS: the accounts Portal manages, as a list beside the selected one (one level down on
 * phones); the connection, single sign-on and group mapping sit behind 設定.
 */
export function NasAdminPage({ currentUserId = "" }: { currentUserId?: string }) {
  const [resource, reload] = useResource(getNasOverview, ["nas", "admin"], true, true);
  const { view, go, replace, back } = useNestedPages(parseNasView, nasViewPath);
  const desktop = useMediaQuery("(min-width: 1024px)");
  const [filter, setFilter] = useState<NasFilter>("all");
  const [query, setQuery] = useState("");

  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-5xl">
        <PageHeader title="NAS" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      </div>
    );
  const data = resource.value;
  const up = () => back(nasParent(view));

  if (view.name === "settings" || view.name === "sso" || view.name === "sso-edit") {
    const content =
      view.name === "settings" ? (
        <NasSettingsView data={data} back={up} goSso={() => go({ name: "sso" })} reload={reload} />
      ) : data.app ? (
        <NasSso
          appId={data.app.id}
          editing={view.name === "sso-edit"}
          back={up}
          goEdit={() => go({ name: "sso-edit" })}
          onChange={reload}
        />
      ) : (
        <NasMissing text="尚未設定 NAS 單一登入" back={() => replace({ name: "settings" })} />
      );
    return (
      <ViewTransition viewKey={nasViewPath(view)} depth={nasDepth(view)} className="max-w-3xl">
        {content}
      </ViewTransition>
    );
  }

  const selectedId = view.name === "account" ? view.id : null;
  const selected = selectedId ? data.items.find((item) => item.userId === selectedId) : undefined;
  const open = (id: string) =>
    view.name === "account" && desktop
      ? replace({ name: "account", id })
      : go({ name: "account", id });
  const detail = selectedId ? (
    selected ? (
      <NasAccountDetail
        item={selected}
        data={data}
        currentUserId={currentUserId}
        onBack={desktop ? undefined : up}
      />
    ) : (
      <NasMissing text="找不到這個 NAS 帳號" back={() => replace({ name: "list" })} />
    )
  ) : null;

  // Phones: the account is its own level, entered from the right.
  if (!desktop && detail)
    return (
      <ViewTransition viewKey={nasViewPath(view)} depth={1} className="max-w-3xl">
        {detail}
      </ViewTransition>
    );

  const list = (
    <NasAccountList
      items={data.items}
      selectedId={desktop ? selectedId : null}
      filter={filter}
      query={query}
      onFilter={setFilter}
      onQuery={setQuery}
      onOpen={open}
    />
  );
  return (
    <ViewTransition viewKey={NAS_LIST_KEY} depth={0} className="max-w-5xl">
      <Header data={data} reload={reload} openSettings={() => go({ name: "settings" })} />
      <PageNotice
        data={data}
        openSettings={() => go({ name: "settings" })}
        showProblems={() => setFilter("problem")}
      />
      {desktop ? (
        <div className="grid grid-cols-[minmax(260px,320px)_minmax(0,1fr)] gap-x-10">
          {list}
          <div className="min-h-[60vh] border-l border-border/70 pl-10">
            <div className="sticky top-4">
              {detail ? (
                <ViewTransition viewKey={selectedId ?? ""} depth={0}>
                  {detail}
                </ViewTransition>
              ) : (
                <p className="grid min-h-[40vh] place-items-center text-center text-sm text-muted-foreground">
                  {data.items.length ? "選擇一個帳號查看詳細資料" : ""}
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        list
      )}
    </ViewTransition>
  );
}

const NAS_LIST_KEY = "/admin/nas";

function Header({
  data,
  reload,
  openSettings,
}: {
  data: NasOverview;
  reload: () => void;
  openSettings: () => void;
}) {
  const status = nasStatusLine(data);
  return (
    <PageHeader
      title="NAS"
      description={
        <span className="inline-flex flex-wrap items-center gap-x-1.5">
          <StatusText label={status.parts[0]} tone={status.tone} className="font-normal" />
          {status.parts.slice(1).map((part) => (
            <span key={part} className="before:mr-1.5 before:content-['·']">
              {part}
            </span>
          ))}
        </span>
      }
      actions={
        <>
          <RefreshButton onClick={reload} />
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full text-muted-foreground hover:text-foreground"
            aria-label="NAS 設定"
            title="NAS 設定"
            onClick={openSettings}
          >
            <Settings2 className="size-[18px]" aria-hidden />
          </Button>
        </>
      }
    />
  );
}

/** The one thing that needs doing, if anything. */
function PageNotice({
  data,
  openSettings,
  showProblems,
}: {
  data: NasOverview;
  openSettings: () => void;
  showProblems: () => void;
}) {
  const notice = nasNotice(data);
  if (!notice) return null;
  return (
    <Notice
      tone="warning"
      className="mb-5"
      action={
        <button
          type="button"
          onClick={notice.action === "settings" ? openSettings : showProblems}
          className="shrink-0 font-medium underline underline-offset-4"
        >
          {notice.action === "settings" ? "前往設定" : "查看"}
        </button>
      }
    >
      {notice.text}
    </Notice>
  );
}
