import { request } from "@/api/client";
import { record, text, items, choice } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export async function loadServiceStatus(
  signal: AbortSignal,
): Promise<components["schemas"]["ServiceStatus"]> {
  const value = record(await request("/admin/status", { signal }));
  return {
    checkedAt: text(value.checkedAt),
    services: items(value.services, (item) => {
      const service = record(item);
      return {
        key: text(service.key),
        label: text(service.label),
        status: choice(service.status, ["operational", "unavailable", "disabled"]),
      };
    }),
  };
}

export type GithubPeople = components["schemas"]["GithubPeople"];
export type GithubPerson = GithubPeople["people"][number];
export const githubPersonStatuses = [
  "review",
  "unfinished",
  "expired",
  "invited",
  "waiting",
  "leaving",
  "member",
  "unmanaged",
  "inactive",
  "outside",
  "removed",
] as const satisfies readonly GithubPerson["status"][];

const nullableText = (value: unknown) => (value === null ? null : text(value));

/** Who is a member, invited, held for review or unmanaged in the GitHub organization. */
export async function loadGithubPeople(signal: AbortSignal): Promise<GithubPeople> {
  const value = record(await request("/admin/sync/github/people", { signal }));
  return {
    organization: text(value.organization),
    mode: choice(value.mode, ["inventory", "membership"]),
    observedAt: nullableText(value.observedAt),
    people: items(value.people, (item) => {
      const person = record(item);
      const account = person.account === null ? null : record(person.account);
      return {
        githubId: text(person.githubId),
        login: text(person.login),
        profileUrl: text(person.profileUrl),
        account: account
          ? {
              id: text(account.id),
              displayName: text(account.displayName),
              email: text(account.email),
            }
          : null,
        status: choice(person.status, githubPersonStatuses),
        teams: items(person.teams, text),
        since: nullableText(person.since),
        expiresAt: nullableText(person.expiresAt),
      };
    }),
  };
}
