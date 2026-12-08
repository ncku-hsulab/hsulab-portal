import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Globe, Hash, Mail, Shield, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { CopyRow, NavigationRow, ProfileRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { DRILL_IN_QUERY } from "@ncku-hsulab/ui/section-layout";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { roleText } from "@/lib/roles";
import { UsernameEditor } from "../components/username-editor";
import { EmailEditor } from "../email/email-editor";
import { PrefixEditor } from "../components/prefix-editor";
import { getMyPersonalPrefix } from "../personal-prefix/client";

const prefixSuffix = (suffixes: string[]) =>
  suffixes.find((suffix) => suffix.startsWith("apps.")) ?? suffixes[0] ?? "";

const statusLabels: Record<Me["status"], string> = {
  ACTIVE: "啟用",
  PENDING: "待啟用",
  DISABLED: "停用",
};

/**
 * 個人資料 › 個人資料 (a tab of the account section): profile, identifiers and platform roles.
 * 通知設定 and NAS 帳號 are the section's other tabs.
 */
export function AccountPage({
  me,
  goTo,
  onMeChanged,
}: {
  me: Me;
  goTo: (path: RoutePath) => void;
  onMeChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<"username" | "email" | "prefix" | null>(null);
  const prefixQuery = useQuery({
    queryKey: ["me", "personal-prefix"],
    queryFn: ({ signal }) => getMyPersonalPrefix(signal),
  });
  const wide = useMediaQuery(DRILL_IN_QUERY);
  const settings = useRef<HTMLDivElement>(null);
  function closeEditor() {
    const href = `#${editing}`;
    setEditing(null);
    setTimeout(
      () => settings.current?.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)?.focus(),
      0,
    );
  }
  return (
    <>
      <div ref={settings}>
        <Section label="帳號資料">
          <ProfileRow
            avatar={<InitialAvatar name={me.displayName} className="size-12 text-base" />}
            name={me.displayName}
            subtitle={`@${me.username}`}
            // Active is the normal state: only another state is named.
            value={me.status === "ACTIVE" ? undefined : statusLabels[me.status]}
            tone="warn"
          />
        </Section>
        <Section
          caption="帳號"
          info="帳號 ID 不會變；使用者名稱與 Email 改了，登入方式和 SSO 關聯照舊。"
        >
          <NavigationRow
            icon={UserRound}
            title="使用者名稱"
            value={`@${me.username}`}
            href="#username"
            onNavigate={() => setEditing("username")}
          />
          <NavigationRow
            icon={Mail}
            title="Email"
            value={me.email}
            href="#email"
            onNavigate={() => setEditing("email")}
          />
          <CopyRow icon={Hash} label="帳號 ID" value={me.id} />
        </Section>
        <Section caption="網址" info="個人網址是你的應用的網址開頭；更改後，舊網址立即失效。">
          <NavigationRow
            icon={Globe}
            title="個人網址"
            value={
              prefixQuery.data
                ? `*.${prefixQuery.data.prefix}.${prefixSuffix(prefixQuery.data.suffixes)}`
                : undefined
            }
            href="#prefix"
            onNavigate={() => setEditing("prefix")}
          />
        </Section>
        <Section caption="權限" info="角色由入口平台管理；各應用內的資料權限依該應用設定。">
          <ValueRow
            icon={BadgeCheck}
            label="角色"
            value={me.roles.length ? roleText(me.roles) : "沒有"}
          />
          {/* Phones list 帳號安全 with the section's pages, at the top (AccountSection). */}
          {wide && (
            <NavigationRow
              icon={Shield}
              title="帳號安全"
              href="/security"
              onNavigate={() => goTo("/security")}
            />
          )}
        </Section>
      </div>
      <UsernameEditor
        open={editing === "username"}
        username={me.username}
        onClose={closeEditor}
        onChanged={async () => {
          await onMeChanged();
          closeEditor();
        }}
      />
      {prefixQuery.data && (
        <PrefixEditor
          open={editing === "prefix"}
          prefix={prefixQuery.data.prefix}
          suffix={prefixSuffix(prefixQuery.data.suffixes)}
          onClose={closeEditor}
          onChanged={async () => {
            await prefixQuery.refetch();
          }}
        />
      )}
      <EmailEditor
        open={editing === "email"}
        email={me.email}
        onClose={closeEditor}
        onChanged={onMeChanged}
      />
    </>
  );
}
