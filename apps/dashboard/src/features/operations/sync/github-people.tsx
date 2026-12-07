import { GitBranch } from "lucide-react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Footnote, ProfileRow, sectionSurface } from "@ncku-hsulab/ui/list";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { VirtualList } from "@ncku-hsulab/ui/virtual-list";
import { useResource } from "@/hooks/use-resource";
import { loadGithubPeople, type GithubPeople, type GithubPerson } from "../client";
import {
  describePerson,
  filterPeople,
  inGroup,
  peopleGroups,
  shownTone,
  type SyncQuery,
} from "./model";
import { StatusText } from "@ncku-hsulab/ui/status-text";

/** Everyone Portal knows in the GitHub organization, the ones needing attention first. */
export function GithubPeopleSection({
  query,
  onQuery,
}: {
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  const [resource, reload] = useResource(loadGithubPeople, ["admin", "sync", "github-people"]);
  const rows = useRememberedCount(
    "github-people",
    resource.status === "ready" ? resource.value.people.length : undefined,
    8,
  );
  // One PageState for both states: a placeholder that showed keeps its minimum and fades.
  return (
    <PageState
      status={resource.status}
      message={resource.status === "error" ? resource.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="profile" rows={rows} />}
    >
      {resource.status === "ready" && (
        <People value={resource.value} query={query} onQuery={onQuery} />
      )}
    </PageState>
  );
}

function People({
  value,
  query,
  onQuery,
}: {
  value: GithubPeople;
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  const options = peopleGroups
    .map((option) => ({
      ...option,
      count: value.people.filter((person) => inGroup(person, option.value)).length,
    }))
    .filter((option) => option.value === "all" || option.count > 0);
  const current = options.some((option) => option.value === query.group) ? query.group : "all";
  const rows = filterPeople(value.people, { q: query.q, group: current });
  if (value.people.length === 0)
    return (
      <EmptyState
        icon={<GitBranch />}
        title={
          value.observedAt
            ? "還沒有人。成員綁定 GitHub 後會出現在這裡。"
            : "還沒有同步過，成員狀態會在第一次同步後出現。"
        }
      />
    );
  return (
    <>
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => onQuery({ q }),
          placeholder: "搜尋姓名、GitHub 帳號或 Email",
        }}
        filters={[
          {
            label: "成員狀態",
            value: current,
            onChange: (group) => onQuery({ group }),
            options: options.map((option) => ({
              value: option.value,
              label: `${option.label} ${option.count}`,
            })),
          },
        ]}
      />
      {rows.length === 0 ? (
        <EmptyState title="沒有符合的人。" />
      ) : (
        <VirtualList
          items={rows}
          getKey={(person) => person.githubId}
          estimateSize={64}
          label="GitHub 成員"
          className={sectionSurface}
          itemClassName="min-w-0"
          renderItem={(person) => <PersonRow person={person} mode={value.mode} />}
        />
      )}
      <Footnote>
        {value.mode === "membership"
          ? "本人綁定 GitHub 後由 Portal 邀請；停用或解除綁定時只撤除 Portal 加入的資格。"
          : "目前只讀取名單，Portal 不會邀請或移除任何人。"}
      </Footnote>
    </>
  );
}

function PersonRow({ person, mode }: { person: GithubPerson; mode: GithubPeople["mode"] }) {
  const state = describePerson(person, mode);
  const name = person.account?.displayName ?? person.login;
  return (
    <ProfileRow
      as="div"
      avatar={<InitialAvatar name={name} className="size-8 text-xs" />}
      name={name}
      subtitle={
        <>
          <a
            href={person.profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm underline-offset-4 hover:underline focus-inset"
          >
            @{person.login}
          </a>
          {person.account && <span> · {person.account.email}</span>}
          {state.detail && <span className="block text-pretty">{state.detail}</span>}
        </>
      }
      trailing={<StatusText label={state.label} tone={shownTone(state.tone)} />}
    />
  );
}
