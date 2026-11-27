import { Users } from "lucide-react";
import { useState } from "react";
import { FilterTabs } from "@/components/filter-tabs";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState, EmptyState } from "@/components/page-layout";
import { VirtualList } from "@/components/virtual-list";
import { useResource } from "@/hooks/use-resource";
import { loadGithubPeople, type GithubPeople, type GithubPerson } from "../client";
import { describePerson, inGroup, peopleGroups, relativeTime, type PeopleGroup } from "./model";
import { StatusText } from "./status-text";

/** Everyone Portal knows in the GitHub organization, the ones needing attention first. */
export function GithubPeopleSection({ now }: { now: number }) {
  const [resource, reload] = useResource(loadGithubPeople, ["admin", "sync", "github-people"]);
  const [group, setGroup] = useState<PeopleGroup>("all");
  return (
    <section aria-labelledby="github-people" className="mt-10">
      <h2 id="github-people" className="text-[15px] font-semibold">
        GitHub 成員
      </h2>
      {resource.status !== "ready" ? (
        <div className="mt-3">
          <DataState
            status={resource.status}
            message={resource.status === "error" ? resource.message : undefined}
            onRetry={reload}
          />
        </div>
      ) : (
        <People value={resource.value} group={group} onGroup={setGroup} now={now} />
      )}
    </section>
  );
}

function People({
  value,
  group,
  onGroup,
  now,
}: {
  value: GithubPeople;
  group: PeopleGroup;
  onGroup: (group: PeopleGroup) => void;
  now: number;
}) {
  const options = peopleGroups
    .map((option) => ({
      ...option,
      count: value.people.filter((person) => inGroup(person, option.value)).length,
    }))
    .filter((option) => option.value === "all" || option.count > 0);
  const current = options.some((option) => option.value === group) ? group : "all";
  const rows = value.people.filter((person) => inGroup(person, current));
  return (
    <>
      <p className="mt-1 text-[13px] text-pretty text-muted-foreground">
        {value.mode === "membership"
          ? "本人綁定 GitHub 後由 Portal 邀請；停用或解除綁定時只撤除 Portal 加入的資格。"
          : "目前只讀取名單，Portal 不會邀請或移除任何人。"}
        {value.observedAt
          ? ` 名單來自 ${relativeTime(value.observedAt, now)}的同步。`
          : " 還沒有同步過，成員狀態會在第一次同步後出現。"}
      </p>
      {value.people.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            icon={<Users />}
            title="還沒有人"
            description="成員綁定 GitHub 或同步組織名單後會出現在這裡。"
          />
        </div>
      ) : (
        <>
          <FilterTabs
            label="成員狀態"
            className="mt-4"
            value={current}
            options={options.map((option) => ({
              value: option.value,
              label: `${option.label} ${option.count}`,
            }))}
            onChange={onGroup}
          />
          <VirtualList
            items={rows}
            getKey={(person) => person.githubId}
            estimateSize={64}
            label="GitHub 成員"
            className="-mx-4 mt-2 sm:mx-0"
            renderItem={(person) => <PersonRow person={person} mode={value.mode} />}
          />
        </>
      )}
    </>
  );
}

function PersonRow({ person, mode }: { person: GithubPerson; mode: GithubPeople["mode"] }) {
  const state = describePerson(person, mode);
  const name = person.account?.displayName ?? person.login;
  return (
    <div className="relative flex items-start gap-3 px-4 py-3 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 sm:px-0 sm:before:inset-x-0 [li:first-child>&]:before:hidden">
      <InitialAvatar name={name} className="mt-0.5 size-8 text-xs" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] leading-snug font-medium">{name}</p>
        <p className="truncate text-[12.5px] leading-snug text-muted-foreground">
          <a
            href={person.profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            @{person.login}
          </a>
          {person.account && <span> · {person.account.email}</span>}
        </p>
        {state.detail && (
          <p className="mt-0.5 text-[12.5px] leading-snug text-pretty text-muted-foreground sm:hidden">
            {state.detail}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right sm:w-64 sm:items-start sm:text-left">
        <StatusText label={state.label} tone={state.tone} />
        {state.detail && (
          <span className="hidden text-[12.5px] leading-snug text-pretty text-muted-foreground sm:block">
            {state.detail}
          </span>
        )}
      </div>
    </div>
  );
}
