import { Globe } from "lucide-react";
import type { ReactNode } from "react";
import type { AdminUser } from "@/api/contract";
import { NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { PrefixEditor } from "@/features/account/components/prefix-editor";
import { appsSuffix, getPersonalPrefix } from "@/features/account/personal-prefix/client";
import { useResource } from "@/hooks/use-resource";

/** 帳號 › 個人網址: the member's current address, and a two-step change (check, then review). */
export function UserPrefixRow({
  user,
  href,
  onNavigate,
}: {
  user: AdminUser;
  href: string;
  onNavigate: () => void;
}) {
  const [resource] = useResource(
    (signal) => getPersonalPrefix(user.id, signal),
    ["admin", "personal-prefix", user.id],
    true,
    true,
  );
  const data = resource.status === "ready" ? resource.value : null;
  return (
    <NavigationRow
      icon={Globe}
      title="個人網址"
      value={data ? `*.${data.prefix}.${appsSuffix(data.suffixes)}` : undefined}
      href={href}
      onNavigate={onNavigate}
    />
  );
}

/** The change page for an administrator: the same sheet a member uses, for this member. */
export function UserPrefixSection({
  user,
  header,
  onBack,
  onChanged,
}: {
  user: AdminUser;
  header: () => ReactNode;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [resource, reload] = useResource(
    (signal) => getPersonalPrefix(user.id, signal),
    ["admin", "personal-prefix", user.id],
    true,
    true,
  );
  return (
    <>
      {header()}
      <PageState
        status={resource.status}
        message="暫時無法讀取個人網址。"
        onRetry={reload}
        skeleton={<ListSkeleton />}
      >
        {resource.status === "ready" && (
          <>
            <Section
              label="目前"
              footer="更改後，舊網址立即失效；應用的網址會一起搬到新名稱下。"
              className="mb-0"
            >
              <ValueRow
                icon={Globe}
                label="個人網址"
                value={`*.${resource.value.prefix}.${appsSuffix(resource.value.suffixes)}`}
              />
            </Section>
            <PrefixEditor
              open
              userId={user.id}
              prefix={resource.value.prefix}
              suffix={appsSuffix(resource.value.suffixes)}
              onClose={onBack}
              onChanged={async () => {
                await reload();
                onChanged();
              }}
            />
          </>
        )}
      </PageState>
    </>
  );
}
