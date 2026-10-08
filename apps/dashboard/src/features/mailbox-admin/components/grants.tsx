import { Search, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { InitialAvatar } from "@/components/initial-avatar";
import { Group } from "@/components/settings-page";
import { cn } from "@/lib/utils";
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
    <div
      role="radiogroup"
      aria-label={label}
      className="flex shrink-0 rounded-full bg-muted p-0.5 text-[13px]"
    >
      {levels.map((level) => (
        <button
          key={level}
          type="button"
          // A segmented pill; native radios cannot carry this layout.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="radio"
          aria-checked={value === level}
          onClick={() => onChange(level)}
          className={cn(
            "min-h-9 rounded-full px-3 transition-colors",
            value === level
              ? "bg-card font-medium text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {levelLabel[level]}
        </button>
      ))}
    </div>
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

  return (
    <>
      <Group
        title="依角色"
        info="擁有這個角色的人都能使用；之後拿到角色就自動可用，拿掉角色就同時失去存取。"
      >
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {data.roles.map((role) => (
            <li key={role.key} className="flex min-h-16 items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{role.label}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {role.key}
                </span>
              </span>
              <LevelPicker
                label={`${role.label} 的權限`}
                value={levelOf(roles.find((grant) => grant.key === role.key))}
                levels={["none", "read", "manage"]}
                onChange={(level) => setRole(role.key, level)}
              />
            </li>
          ))}
        </ul>
      </Group>

      <Group title={`指定成員 · ${members.length}`} info="不靠角色、個別加入的人。">
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <ul className="divide-y divide-border">
            <AnimatePresence initial={false}>
              {members.map((member) => {
                const person = data.people.find((item) => item.id === member.userId);
                const name = person?.displayName ?? "未知帳號";
                return (
                  <motion.li key={member.userId} {...rowMotion} className="overflow-hidden">
                    <div className="flex min-h-16 items-center gap-3 px-4 py-2.5">
                      <InitialAvatar name={name} className="size-9 text-xs" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {person?.status === "DISABLED" ? "已停用" : person?.username}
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
                        <X className="size-4" aria-hidden />
                      </button>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
          <label
            className={cn(
              "flex min-h-14 items-center gap-3 px-4 text-[15px]",
              members.length > 0 && "border-t border-border",
            )}
          >
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="sr-only">搜尋要加入的成員</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="加入成員…"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-12 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            />
          </label>
          {candidates.length > 0 && (
            <ul aria-label="符合的帳號" className="border-t border-border">
              {candidates.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onMembers([...members, { userId: person.id, canManage: false }]);
                      setQuery("");
                    }}
                    className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-muted"
                  >
                    <InitialAvatar name={person.displayName} className="size-8 text-xs" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {person.displayName}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {person.username}
                      </span>
                    </span>
                    <span className="text-[13px] text-primary">加入</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {needle && candidates.length === 0 && (
            <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
              找不到符合的帳號
            </p>
          )}
        </div>
      </Group>
      {(roles.length > 0 || members.length > 0) &&
        ![...roles, ...members].some((grant) => grant.canManage) && (
          <p className="-mt-2 px-1 text-[13px] text-muted-foreground">
            目前沒有人「可管理」，信件無法移到垃圾桶或永久刪除。
          </p>
        )}
    </>
  );
}
