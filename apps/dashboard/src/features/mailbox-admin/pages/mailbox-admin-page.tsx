import { MailX } from "lucide-react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { Button } from "@ncku-hsulab/ui/button";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { loadMailboxAdmin } from "../client";
import { MailboxList, MailboxScreen, type MailboxNav } from "../components/mailbox-views";
import { NewMailboxView } from "../components/new-mailbox-view";
import { useMailboxPages, viewDepth, viewPath } from "../lib/views";

const root: Crumb = { label: "管理主控台", href: "/admin" };

/**
 * 信箱管理: a list with search, kind and state filters, one page per mailbox with tabs, and a
 * stepped new mailbox. Each has its own URL below /admin/mailboxes.
 */
export function MailboxAdminPage() {
  const [resource, reload] = useResource(loadMailboxAdmin, ["admin", "mailboxes"], true, true);
  const { view, go, replace, back } = useMailboxPages();
  const rows = useRememberedCount(
    "admin-mailboxes",
    resource.status === "ready" ? resource.value.mailboxes.length : undefined,
    5,
  );
  const nav: MailboxNav = {
    go,
    replace,
    back,
    crumbs: (levels) =>
      levels.length
        ? [
            root,
            {
              label: "信箱管理",
              href: "/admin/mailboxes",
              onNavigate: () => back({ name: "overview" }),
            },
            ...levels,
          ]
        : [root, { label: "信箱管理", href: "/admin/mailboxes" }],
  };

  let content: React.ReactNode;
  if (resource.status !== "ready")
    content = (
      <>
        <PageHeader phoneTitle="bar" breadcrumbs={nav.crumbs([])} title="信箱管理" />
        <PageState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          skeleton={<ListSkeleton variant="navigation" rows={rows} />}
        />
      </>
    );
  else {
    const data = resource.value;
    const refreshing = resource.refreshing;
    const box =
      view.name === "mailbox" ? data.mailboxes.find((item) => item.id === view.id) : undefined;
    if (view.name === "mailbox" && !box)
      content = (
        <>
          <PageHeader
            phoneTitle="bar"
            breadcrumbs={nav.crumbs([{ label: "信箱", href: "" }])}
            title="信箱"
          />
          <EmptyState
            icon={<MailX />}
            title="找不到這個信箱"
            info="它可能已被移除，或網址不完整。"
            action={
              <Button
                variant="outline"
                className="rounded-full"
                onClick={() => replace({ name: "overview" })}
              >
                回到信箱管理
              </Button>
            }
          />
        </>
      );
    else if (view.name === "mailbox" && box)
      content = (
        <MailboxScreen
          data={data}
          box={box}
          tab={view.tab}
          nav={nav}
          reload={reload}
          refreshing={refreshing}
        />
      );
    else if (view.name === "new")
      content = (
        <>
          <PageHeader
            phoneTitle="bar"
            breadcrumbs={nav.crumbs([{ label: "新增信箱", href: "" }])}
            title="新增信箱"
            info="選擇類型、地址與名稱、誰可以使用，確認後立即生效。"
          />
          <NewMailboxView data={data} replace={replace} reload={reload} />
        </>
      );
    else content = <MailboxList data={data} nav={nav} refreshing={refreshing} />;
  }

  // One key per mailbox: its tabs keep the header mounted.
  const viewKey = view.name === "mailbox" ? `mailbox/${view.id}` : viewPath(view);
  return (
    <ViewTransition viewKey={viewKey} depth={viewDepth(view)}>
      {content}
    </ViewTransition>
  );
}
