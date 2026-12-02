import { MinusCircle, Search } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useState } from "react";
import { InitialAvatar } from "@/components/initial-avatar";
import { Segmented } from "@/components/segmented";
import { InsetGroup, Row, RowButton } from "@/components/inset-group";
import type { MailboxAdminOverview, MemberGrant, RoleGrant } from "../client";

type Level = "none" | "read" | "manage";
const levelLabel: Record<Level, string> = { none: "不可用", read: "可讀", manage: "可管理" };
const levelOf = (grant: { canManage: boolean } | undefined): Level =>
  grant ? (grant.canManage ? "manage" : "read") : "none";

/** Three (or two) small choices in one pill, sized for a thumb. */
function LevelPicker({
  label,
  value,
  levels,
  onChange,
}: {
  label: string;
  value: Level;
  levels: Level[];
  onChange: (level: Level) => void;
}) {
  return (
    <Segmented
      label={label}
      value={value}
      options={levels.map((level) => ({ value: level, label: levelLabel[level] }))}
      onChange={onChange}
    />
  );
}

/** "Member 可讀 · Admin 可管理 · 2 位成員" */
export function grantSummary(
  box: { roles: RoleGrant[]; members: MemberGrant[] },
  data: Pick<MailboxAdminOverview, "roles">,
): string {
  const parts = box.roles.map(
    (grant) =>
      `${data.roles.find((role) => role.key === grant.key)?.label ?? grant.key} ${
        grant.canManage ? "可管理" : "可讀"
      }`,
  );
  if (box.members.length) parts.push(`${box.members.length} 位成員`);
  return parts.join(" · ") || "沒有人可以使用";
}

/** Who may use a shared mailbox: whole roles, plus individual people. */
export function GrantsEditor({
  data,
  roles,
  members,
  onRoles,
  onMembers,
}: {
  data: MailboxAdminOverview;
  roles: RoleGrant[];
  members: MemberGrant[];
  onRoles: (roles: RoleGrant[]) => void;
  onMembers: (members: MemberGrant[]) => void;
}) {
  const reduced = useReducedMotion();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const candidates = needle
    ? data.people
        .filter(
          (person) =>
            person.status !== "DISABLED" &&
            !members.some((member) => member.userId === person.id) &&
            `${person.displayName} ${person.username}`.toLowerCase().includes(needle),
        )
        .slice(0, 6)
    : [];
  const setRole = (key: string, level: Level) =>
    onRoles(
      level === "none"
        ? roles.filter((grant) => grant.key !== key)
        : roles.some((grant) => grant.key === key)
          ? roles.map((grant) =>
              grant.key === key ? { key, canManage: level === "manage" } : grant,
            )
          : [...roles, { key, canManage: level === "manage" }],
    );
  const rowMotion = {
    initial: reduced ? false : { opacity: 0, height: 0 },
    animate: { opacity: 1, height: "auto" },
    exit: reduced ? { opacity: 0 } : { opacity: 0, height: 0 },
    transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const },
  };

  const noManager =
    (roles.length > 0 || members.length > 0) &&
    ![...roles, ...members].some((grant) => grant.canManage);

  return (
    <>
      <InsetGroup
        caption="角色"
        info="有這個角色的人都能使用；拿到角色就自動可用，拿掉就失去存取。"
      >
        {data.roles.map((role) => (
          <li key={role.key} className={rowClass}>
            <span className={bodyClass}>
              <span className="min-w-0 flex-1 truncate text-[15px]">{role.label}</span>
              <LevelPicker
                label={`${role.label} 的權限`}
                value={levelOf(roles.find((grant) => grant.key === role.key))}
                levels={["none", "read", "manage"]}
                onChange={(level) => setRole(role.key, level)}
              />
            </span>
          </li>
        ))}
      </InsetGroup>

      <InsetGroup
        caption="成員"
        info="不靠角色、個別加入的人。"
        footnote={noManager ? "沒有人可管理時，信件無法移到垃圾桶或刪除。" : undefined}
      >
        <AnimatePresence initial={false}>
          {members.map((member) => {
            const person = data.people.find((item) => item.id === member.userId);
            const name = person?.displayName ?? "未知帳號";
            return (
              <m.li key={member.userId} {...rowMotion} className="overflow-hidden">
                <div className={rowClass}>
                  <InitialAvatar name={name} className="size-8 shrink-0 text-xs" />
                  <span className={bodyClass}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{name}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">
                        {person?.status === "DISABLED" ? "已停用" : `@${person?.username ?? ""}`}
                      </span>
                    </span>
                    <LevelPicker
                      label={`${name} 的權限`}
                      value={levelOf(member)}
                      levels={["read", "manage"]}
                      onChange={(level) =>
                        onMembers(
                          members.map((item) =>
                            item.userId === member.userId
                              ? { ...item, canManage: level === "manage" }
                              : item,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      aria-label={`移除 ${name}`}
                      onClick={() =>
                        onMembers(members.filter((item) => item.userId !== member.userId))
                      }
                      className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                    >
                      <MinusCircle className="size-5" aria-hidden />
                    </button>
                  </span>
                </div>
              </m.li>
            );
          })}
        </AnimatePresence>
        <li className={rowClass}>
          <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-accent text-link">
            <Search className="size-[18px]" aria-hidden />
          </span>
          <span className={bodyClass}>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="搜尋要加入的成員"
              placeholder="加入成員"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-link"
            />
          </span>
        </li>
        {candidates.map((person) => (
          <Row
            key={person.id}
            leading={<InitialAvatar name={person.displayName} className="size-8 text-xs" />}
            label={person.displayName}
            detail={`@${person.username}`}
            trailing={
              <RowButton
                label={`加入 ${person.displayName}`}
                onClick={() => {
                  onMembers([...members, { userId: person.id, canManage: false }]);
                  setQuery("");
                }}
              >
                加入
              </RowButton>
            }
          />
        ))}
        {needle && candidates.length === 0 && <Row label="找不到符合的帳號" disabled />}
      </InsetGroup>
    </>
  );
}

const rowClass = "flex w-full items-center gap-3 pr-4 pl-4";
const bodyClass =
  "flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 [li+li_&]:border-t [li+li_&]:border-border/80";
