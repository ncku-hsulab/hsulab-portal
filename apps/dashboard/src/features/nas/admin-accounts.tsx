import { HardDrive } from "lucide-react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { ProfileRow, Section } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { Button } from "@ncku-hsulab/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import {
  filterNasItems,
  isNasQueryNarrowed,
  nasQueryDefaults,
  nasTone,
  nasViewPath,
  needsAttention,
  normalizeNasQuery,
  type NasItem,
  type NasQuery,
} from "./admin-model";
import { nasStatus } from "./client";

const tierWord = { MEMBER: "NAS 成員", ADMIN: "NAS 管理員" } as const;

/** Everyone with a Portal-made NAS account: find one, see who needs a look. */
export function NasAccountList({
  items,
  onOpen,
}: {
  items: readonly NasItem[];
  onOpen: (id: string) => void;
}) {
  const [raw, setQuery] = useListQuery(nasQueryDefaults);
  const query = normalizeNasQuery(raw);
  const problems = items.filter(needsAttention).length;
  const rows = filterNasItems(items, query);
  if (items.length === 0)
    return (
      <EmptyState
        icon={<HardDrive />}
        title="還沒有由 Portal 開通的 NAS 帳號"
        info="在成員的「NAS」分頁開通 NAS 存取後，帳號會出現在這裡。"
      />
    );
  return (
    <section aria-label="NAS 帳號">
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: "搜尋姓名或帳號",
        }}
        filters={[
          {
            label: "身分",
            value: query.tier,
            onChange: (tier) => setQuery({ tier: tier as NasQuery["tier"] }),
            options: [
              { value: "all", label: "全部" },
              { value: "ADMIN", label: "管理員" },
              { value: "MEMBER", label: "成員" },
            ],
          },
          {
            label: "狀態",
            value: query.state,
            onChange: (state) => setQuery({ state: state as NasQuery["state"] }),
            options: [
              { value: "all", label: "所有狀態" },
              { value: "ERROR", label: problems ? `設定失敗 ${problems}` : "設定失敗" },
              { value: "APPLYING", label: "套用中" },
              { value: "ACTIVE", label: "已啟用" },
              { value: "DISABLED", label: "已停用" },
            ],
          },
        ]}
        sort={{
          value: query.sort,
          onChange: (sort) => setQuery({ sort: sort as NasQuery["sort"] }),
          options: [
            { value: "attention", label: "需處理優先" },
            { value: "name", label: "名稱" },
          ],
        }}
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={<HardDrive />}
          title="沒有符合的帳號"
          info="換個關鍵字、身分或狀態看看。"
          action={
            isNasQueryNarrowed(query) && (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", tier: "all", state: "all" })}
              >
                清除篩選
              </Button>
            )
          }
        />
      ) : (
        <Section label="NAS 帳號">
          {rows.map((item, index) => {
            const href = nasViewPath({ name: "account", id: item.userId });
            return (
              <ProfileRow
                key={item.userId}
                index={index}
                href={href}
                onNavigate={() => onOpen(item.userId)}
                muted={item.status === "DISABLED"}
                avatar={<InitialAvatar name={item.displayName} className="size-10" />}
                name={item.displayName}
                value={<StatusText label={nasStatus[item.status]} tone={nasTone[item.status]} />}
                subtitle={
                  <>
                    <span className="font-mono text-[12.5px]">{item.username}</span>
                    {" · "}
                    {tierWord[item.tier]}
                  </>
                }
              />
            );
          })}
        </Section>
      )}
    </section>
  );
}
