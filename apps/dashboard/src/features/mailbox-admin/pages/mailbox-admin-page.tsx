import { MailX } from "lucide-react";
import { DataState, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { loadMailboxAdmin } from "../client";
import { MailboxView, OverviewView, SectionView } from "../components/mailbox-views";
import { NewMailboxView } from "../components/new-mailbox-view";
import { parentView, useMailboxPages, viewDepth, viewPath } from "../lib/views";

/**
 * 信箱管理: an overview grouped by kind, one page per mailbox, one page per setting and a
 * step-by-step new mailbox. Each has its own URL below /admin/mailboxes.
 */
export function MailboxAdminPage() {
  const [resource, reload] = useResource(loadMailboxAdmin, ["admin", "mailboxes"], true, true);
  const { view, go, replace, back } = useMailboxPages();
  const up = () => back(parentView(view) ?? { name: "overview" });

  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="信箱管理" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          rows={4}
        />
      </div>
    );
  const data = resource.value;
  const box =
    view.name === "mailbox" || view.name === "section"
      ? data.mailboxes.find((item) => item.id === view.id)
      : undefined;

  let content: React.ReactNode;
  if ((view.name === "mailbox" || view.name === "section") && !box)
    content = (
      <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
        <MailX className="mb-3 size-8 text-muted-foreground" aria-hidden />
        <p className="mb-5 font-medium">找不到這個信箱</p>
        <Button
          variant="outline"
          className="rounded-full"
          onClick={() => replace({ name: "overview" })}
        >
          回到信箱管理
        </Button>
      </div>
    );
  else if (view.name === "mailbox" && box)
    content = <MailboxView data={data} box={box} go={go} reload={reload} />;
  else if (view.name === "section" && box)
    content = (
      <SectionView
        key={`${box.id}:${view.section}:${box.revision}`}
        data={data}
        box={box}
        section={view.section}
        back={up}
        reload={reload}
      />
    );
  else if (view.name === "new")
    content = <NewMailboxView data={data} back={up} replace={replace} reload={reload} />;
  else content = <OverviewView data={data} go={go} reload={reload} />;

  return (
    <ViewTransition viewKey={viewPath(view)} depth={viewDepth(view)} className="max-w-3xl">
      {content}
    </ViewTransition>
  );
}
