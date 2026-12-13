import { useState, useEffect } from "react";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, FieldRow, Section, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { Input } from "@ncku-hsulab/ui/input";
import { searchPeople } from "../api/client";
import { useConnect } from "../lib/query";
import { groupIdPattern, type MeshGrant, type MeshSource } from "../signing/mesh";
import { newGrant, parseRanges, portText, sourceKey, withAccounts, withPorts } from "./mesh-rules";

export type GrantFields = {
  grant: MeshGrant;
  mode: "all" | "custom" | "view";
  text: string;
  accounts: string[];
};

export function editGrant(grant: MeshGrant): GrantFields {
  const { ports } = grant;
  return {
    grant,
    mode: ports === "all" ? "all" : ports.length ? "custom" : "view",
    text: ports === "all" || !ports.length ? "" : portText(ports),
    accounts: grant.sshAccounts ?? [],
  };
}

export function commitFields({ grant, mode, text, accounts }: GrantFields) {
  return withPorts(
    withAccounts(grant, accounts),
    mode === "all" ? "all" : mode === "view" ? [] : parseRanges(text),
  );
}

export function GrantForm({
  fields,
  onChange,
  eligible,
  remove,
}: {
  fields: GrantFields;
  onChange: (f: GrantFields) => void;
  eligible: string[];
  remove?: () => void;
}) {
  const { grant, mode, accounts, text } = fields;
  const options = [...new Set([...eligible, ...(grant.sshAccounts ?? [])])];
  return (
    <>
      <Section
        caption="可連入的範圍"
        footer={grant.idleExpiry ? "閒置 30 天後需重新授權。" : undefined}
      >
        <ChoiceRows
          name="mesh-permission"
          value={mode}
          options={[
            {
              value: "all",
              label: "全部連接埠",
              hint: "所有 TCP、UDP 和 ping。SSH 仍須指定帳號。",
            },
            { value: "custom", label: "指定連接埠" },
            { value: "view", label: "只看狀態", hint: "不允許連線。" },
          ]}
          onChange={(mode) => onChange({ ...fields, mode })}
        />
        {mode === "custom" && (
          <FieldRow stacked label="連接埠" id="mesh-ports" hint="可用逗號分隔多個連接埠或範圍。">
            <Input
              id="mesh-ports"
              className={insetControl}
              placeholder="TCP 443, UDP 5000-5010"
              value={text}
              autoComplete="off"
              onChange={(e) => onChange({ ...fields, text: e.target.value })}
            />
          </FieldRow>
        )}
      </Section>
      {options.length > 0 && (
        <Section caption="SSH 帳號" footer="登入需同時允許 TCP 22。">
          <CheckRows
            options={options.map((k) => ({ key: k, label: k }))}
            value={accounts}
            onChange={(accounts) => onChange({ ...fields, accounts })}
          />
        </Section>
      )}
      {remove && (
        <Section>
          <ActionRow destructive label="移除這條規則" onClick={remove} />
        </Section>
      )}
    </>
  );
}

export type GroupOption = { id: string; name: string; member: boolean };

export function AddSource({
  allowed,
  groups,
  add,
}: {
  allowed: ReadonlySet<string>;
  groups: GroupOption[];
  add: (grant: MeshGrant, name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const [results] = useConnect(["people", search], (signal) => searchPeople(search, signal), {
    enabled: !!search,
  });
  const used = (s: MeshSource) => allowed.has(sourceKey(s));
  const addGroup = (id: string, name: string) => add(newGrant({ type: "group", id }), name);
  const groupId = group.trim();
  return (
    <>
      <Section caption="成員或角色">
        <FieldRow id="mesh-person" label="搜尋">
          <Input
            id="mesh-person"
            className={insetControl}
            placeholder="姓名、帳號或角色"
            value={query}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
          />
        </FieldRow>
        {search &&
          search === query.trim() &&
          (results.status === "ready" ? (
            <>
              {results.value.people.map((person) => {
                const root = person.chainRootKeyId;
                const grantee: MeshSource = {
                  type: "user",
                  id: person.id,
                  chainRootKeyId: root ?? "",
                };
                return (
                  <ActionRow
                    key={person.id}
                    label={person.name}
                    detail={"@" + person.username}
                    disabled={!root || used(grantee)}
                    value={!root ? "尚未開啟簽署" : used(grantee) ? "已加入" : undefined}
                    onClick={() => add(newGrant(grantee), person.name + " · @" + person.username)}
                  />
                );
              })}
              {results.value.roles.map((role) => {
                const grantee: MeshSource = { type: "role", id: role.id };
                return (
                  <ActionRow
                    key={role.id}
                    label={role.name}
                    detail="角色"
                    disabled={used(grantee)}
                    value={used(grantee) ? "已加入" : undefined}
                    onClick={() => add(newGrant(grantee), role.name)}
                  />
                );
              })}
              {!results.value.people.length && !results.value.roles.length && (
                <ValueRow label="找不到成員或角色" />
              )}
            </>
          ) : (
            <ValueRow label={results.status === "loading" ? "搜尋中…" : results.message} />
          ))}
      </Section>
      <Section caption="機器群組" footer="同群組的兩台機器都要允許，才能互連。">
        {groups.map((g) => (
          <ActionRow
            key={g.id}
            label={g.name}
            disabled={!g.member || allowed.has("group/" + g.id)}
            value={
              !g.member ? "這台機器不在群組內" : allowed.has("group/" + g.id) ? "已加入" : undefined
            }
            onClick={() => addGroup(g.id, g.name)}
          />
        ))}
        {!groups.length && (
          <>
            <FieldRow id="mesh-group-id" label="群組 ID" stacked>
              <Input
                id="mesh-group-id"
                className={insetControl}
                placeholder="貼上管理員提供的群組 ID"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                autoComplete="off"
              />
            </FieldRow>
            <ActionRow
              label="加入規則"
              disabled={!groupIdPattern.test(groupId) || allowed.has("group/" + groupId)}
              onClick={() => addGroup(groupId, groupId)}
            />
          </>
        )}
      </Section>
    </>
  );
}
