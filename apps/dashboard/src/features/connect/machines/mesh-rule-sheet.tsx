import { Network, Plus } from "lucide-react";
import { useState } from "react";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { Input } from "@ncku-hsulab/ui/input";
import {
  ActionRow,
  FieldRow,
  NavigationRow,
  Section,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { list, obj, str } from "../api/parse";
import { connectRequest } from "../api/request";
import type { MachineDetail } from "../api/types";
import { useConnect } from "../lib/query";
import { groupIdPattern, type MeshGrant } from "../signing/mesh";
import type { MeshState } from "./mesh-read";
import {
  ingressChoices,
  newGrant,
  portInputs,
  portText,
  readPortInputs,
  withAccounts,
  withPorts,
  type PortInputs,
} from "./mesh-rules";
import { ownerMachines } from "./access-sign";
import { PortFields } from "./port-fields";
import { ruleEdit } from "./share";
import { useAccessEdit } from "./use-sharing";

/*
 * 進階 of 分享: connections that are not a person's, one rule each. 我的其他機器 are the owner's own
 * computers; a machine group connects its members to each other.
 */

type Rule = { grant: MeshGrant; title: string; name?: string; exists: boolean };

export function MachineRules({
  machine,
  mesh,
  isAdmin,
}: {
  machine: MachineDetail;
  mesh: MeshState;
  isAdmin: boolean;
}) {
  const [rule, setRule] = useState<Rule | null>(null);
  const [picking, setPicking] = useState(false);
  const [signing, setSigning] = useState(false);
  const access = useAccessEdit(machine);
  const [loaded] = useConnect(["mesh-groups", "options"], loadGroups, { enabled: isAdmin });
  const groups = loaded.status === "ready" ? loaded.value : [];
  // Before the machine joined, the rules are only what Connect proposes.
  const grants = mesh.joined ? mesh.grants : [];
  const own = ownerMachines(grants);
  const grouped = grants.flatMap((grant) =>
    grant.grantee.type === "group" ? [{ grant, id: grant.grantee.id }] : [],
  );
  const groupName = (id: string) => groups.find((group) => group.id === id)?.name ?? id;
  const words = (grant: MeshGrant) =>
    [portText(grant.ports), grant.sshAccounts?.length && `SSH（${grant.sshAccounts.join("、")}）`]
      .filter(Boolean)
      .join("、");
  function sign({ grant, title, name }: Rule, remove: boolean) {
    setSigning(true);
    access.start({
      title,
      edit: () => ruleEdit(grant, { remove, name }),
      onDone: () => setRule(null),
      onCancel: () => setSigning(false),
    });
  }
  const open = (next: Rule) => {
    setSigning(false);
    setPicking(false);
    setRule(next);
  };
  return (
    <>
      <Section
        caption="進階"
        info="我的其他機器是你自己加入 Connect 的電腦。機器群組裡的兩台機器都開放後，才能互連。"
      >
        {machine.kind === "PERSONAL" && (
          <NavigationRow
            icon={Network}
            title="我的其他機器"
            subtitle={own ? words(own) : "不能連線"}
            onClick={() =>
              open({
                grant: own ?? newGrant({ type: "owner-machines" }),
                title: "我的其他機器",
                exists: Boolean(own),
              })
            }
          />
        )}
        {grouped.map(({ grant, id }) => (
          <NavigationRow
            key={grant.id}
            icon={Network}
            title={`群組 ${groupName(id)}`}
            subtitle={words(grant)}
            onClick={() =>
              open({ grant, title: `群組 ${groupName(id)}`, name: groupName(id), exists: true })
            }
          />
        ))}
        <ActionRow icon={Plus} label="開放給機器群組" onClick={() => setPicking(true)} />
      </Section>
      {picking && (
        <GroupPicker
          groups={groups.map((group) => ({
            ...group,
            state: !group.members.includes(machine.id)
              ? "這台機器不在群組內"
              : grouped.some((item) => item.id === group.id)
                ? "已開放"
                : undefined,
          }))}
          onClose={() => setPicking(false)}
          onPick={(id, name) =>
            open({
              grant: newGrant({ type: "group", id }),
              title: `群組 ${name}`,
              name,
              exists: false,
            })
          }
        />
      )}
      {rule && (
        <RuleSheet
          key={rule.grant.id}
          rule={rule}
          accounts={
            rule.grant.grantee.type === "owner-machines" ? ingressChoices(machine).owner : []
          }
          open={!signing}
          onClose={() => setRule(null)}
          onSubmit={(grant) => sign({ ...rule, grant }, false)}
          onRemove={() => sign(rule, true)}
        />
      )}
      {access.sheet}
    </>
  );
}

async function loadGroups(signal: AbortSignal) {
  return list(obj(await connectRequest("/mesh-groups", { signal })).items, (item) => {
    const row = obj(item);
    return { id: str(row.groupId), name: str(row.name), members: list(row.members, str) };
  });
}

type Mode = "all" | "custom" | "view";

function RuleSheet({
  rule: { grant, title, exists },
  accounts: eligible,
  open,
  onClose,
  onSubmit,
  onRemove,
}: {
  rule: Rule;
  /** The accounts this rule may name for SSH. */
  accounts: string[];
  open: boolean;
  onClose: () => void;
  onSubmit: (grant: MeshGrant) => void;
  onRemove: () => void;
}) {
  const [mode, setMode] = useState<Mode>(
    grant.ports === "all" ? "all" : grant.ports.length ? "custom" : "view",
  );
  const [ports, setPorts] = useState<PortInputs>(portInputs(grant.ports));
  const [accounts, setAccounts] = useState(grant.sshAccounts ?? []);
  const [error, setError] = useState("");
  const options = [...new Set([...eligible, ...(grant.sshAccounts ?? [])])];
  function submit() {
    try {
      onSubmit(
        withPorts(
          withAccounts(grant, accounts),
          mode === "all" ? "all" : mode === "view" ? [] : readPortInputs(ports, grant.ports),
        ),
      );
    } catch (failure) {
      setError(errorMessage(failure, "請檢查連接埠。"));
    }
  }
  return (
    <EditSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={title}
      submitLabel="繼續"
      error={error || undefined}
      onSubmit={submit}
    >
      <Section caption="可以連到">
        <ChoiceRows<Mode>
          name="rule-ports"
          value={mode}
          options={[
            { value: "all", label: "全部連接埠", hint: "所有 TCP、UDP 和 ping" },
            { value: "custom", label: "指定連接埠" },
            { value: "view", label: "只看狀態" },
          ]}
          onChange={(value) => {
            setError("");
            setMode(value);
          }}
        />
        {mode === "custom" && <PortFields value={ports} onChange={setPorts} />}
      </Section>
      {options.length > 0 && (
        <Section caption="SSH 帳號" footer="登入需同時開放 TCP 22。">
          <CheckRows
            options={options.map((key) => ({ key, label: key }))}
            value={accounts}
            onChange={setAccounts}
          />
        </Section>
      )}
      {exists && (
        <Section>
          <ActionRow destructive label="停止開放" onClick={onRemove} />
        </Section>
      )}
    </EditSheet>
  );
}

function GroupPicker({
  groups,
  onClose,
  onPick,
}: {
  groups: { id: string; name: string; state: string | undefined }[];
  onClose: () => void;
  onPick: (id: string, name: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const id = typed.trim();
  return (
    <EditSheet open onOpenChange={(next) => !next && onClose()} title="機器群組">
      <Section footer="同群組的兩台機器都要開放，才能互連。">
        {groups.map((group) => (
          <ActionRow
            key={group.id}
            label={group.name}
            disabled={Boolean(group.state)}
            value={group.state}
            onClick={() => onPick(group.id, group.name)}
          />
        ))}
        {!groups.length && (
          <>
            <FieldRow id="mesh-group-id" label="群組 ID" stacked>
              <Input
                id="mesh-group-id"
                className={insetControl}
                placeholder="貼上管理員提供的群組 ID"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
              />
            </FieldRow>
            <ActionRow
              label="繼續"
              disabled={!groupIdPattern.test(id)}
              onClick={() => onPick(id, id)}
            />
          </>
        )}
      </Section>
    </EditSheet>
  );
}

/** The ports the URL gateway may reach; each service's 「允許使用對外網址」 decides them. */
export function GatewayPorts({
  mesh,
  machine,
  href,
  onOpen,
}: {
  mesh: MeshState;
  machine: MachineDetail;
  href: (service: string) => string;
  onOpen: (service: string) => void;
}) {
  const ports = mesh.joined
    ? mesh.grants.find((grant) => grant.grantee.type === "gateway")?.ports
    : undefined;
  if (!ports || ports === "all") return null;
  const { gateway } = ingressChoices(machine);
  return (
    <Section caption="網址閘道" info="每個服務的「允許使用對外網址」決定這裡有哪些連接埠。">
      {ports.map(({ from }) => {
        const service = gateway.get(String(from));
        return service ? (
          <NavigationRow
            key={from}
            title={service}
            value={`TCP ${from}`}
            href={href(service)}
            onNavigate={() => onOpen(service)}
          />
        ) : (
          <ValueRow key={from} label="HTTP 服務" value={`TCP ${from}`} />
        );
      })}
    </Section>
  );
}
