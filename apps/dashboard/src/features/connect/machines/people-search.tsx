import { UsersRound } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Input } from "@ncku-hsulab/ui/input";
import { FieldRow, ProfileRow, RowIcon, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { searchPeople } from "../api/client";
import type { Grantee } from "../api/types";
import { NoSigningDevice } from "../lib/no-signing-device";
import { useConnect } from "../lib/query";

export type Pick = { who: Grantee; name: string; username: string };

/**
 * Finds a person or a role by typing. To share, a person needs a signing chain; `anyone` only looks
 * people up (檢查存取), so it takes everybody and no roles.
 */
export function PeopleSearch({
  onPick,
  anyone = false,
}: {
  onPick: (pick: Pick) => void;
  anyone?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  /** A person without a signing device whose explanation is open. */
  const [unready, setUnready] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [query]);
  const [results] = useConnect(["people", search], (signal) => searchPeople(search, signal), {
    enabled: search.length > 0,
  });
  const roles = results.status === "ready" && !anyone ? results.value.roles : [];
  return (
    <>
      <FieldRow id="share-who" label="搜尋">
        <Input
          id="share-who"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={anyone ? "名字、@帳號或 email" : "名字、@帳號、email 或角色"}
          className={insetControl}
          autoComplete="off"
        />
      </FieldRow>
      {search && results.status === "error" && <ValueRow label={results.message} disabled />}
      {search && results.status === "ready" && (
        <>
          {roles.map((role) => (
            <ProfileRow
              key={`role-${role.id}`}
              avatar={<RowIcon icon={UsersRound} />}
              name={`角色 ${role.name}`}
              onClick={() =>
                onPick({
                  who: { type: "role", id: role.id },
                  name: role.name,
                  username: "",
                })
              }
            />
          ))}
          {results.value.people.map((person) => {
            // A grant pins the person's chain root (S6): without a chain there is none yet, so
            // the row explains how they make one instead of picking them.
            const root = person.chainRootKeyId;
            const explaining = !root && unready === person.id;
            return (
              <Fragment key={person.id}>
                <ProfileRow
                  avatar={<InitialAvatar name={person.name} className="size-8 text-[13px]" />}
                  name={person.name}
                  subtitle={
                    root || anyone ? `@${person.username}` : `@${person.username} · 還沒開啟簽署`
                  }
                  onClick={() =>
                    root || anyone
                      ? onPick({
                          who: {
                            type: "user",
                            id: person.id,
                            ...(root && { chainRootKeyId: root }),
                          },
                          name: person.name,
                          username: person.username,
                        })
                      : setUnready(explaining ? null : person.id)
                  }
                />
                {explaining && (
                  <li className="px-4 pb-3">
                    <NoSigningDevice name={person.name} after="開啟後再回來分享。" />
                  </li>
                )}
              </Fragment>
            );
          })}
          {roles.length + results.value.people.length === 0 && (
            <ValueRow label="找不到符合的成員" disabled />
          )}
        </>
      )}
    </>
  );
}
