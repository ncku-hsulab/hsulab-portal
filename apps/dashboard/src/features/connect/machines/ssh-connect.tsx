import { BadgeCheck, Laptop, Network, UserRound } from "lucide-react";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { DocLink } from "@/features/docs/doc-link";
import type { Machine, MachineDetail } from "../api/types";
import { sshExample } from "../lib/cli-commands";
import { meshAddress } from "../lib/format";
import { useConnect } from "../lib/query";
import { Terminal } from "../lib/ui";
import { sshRule, useNetwork, type NetworkSnapshot } from "../network/model";
import type { MachineProps } from "./machine-screen";
import { loadMachines, machinesKey } from "./machines-query";
import type { AccessEdit } from "./access-sign";
import type { usePolicySigner } from "./policy-signer";
import { effectivePolicy } from "./reductions";
import { sshPeople } from "./ssh-people";
import { ownComputers } from "./shared-access";
import { canSignMesh } from "./mesh-read";
import { ownerSshEdit } from "./share";
import { useAccessEdit } from "./use-sharing";

/** The one thing still missing before a computer can log in with SSH, in the order to fix it. */
export type SshStep =
  | "windows"
  | "certificate"
  | "account"
  | "browser"
  | "computer"
  | "address"
  | "rule";

export function sshStep(
  machine: Pick<MachineDetail, "id" | "os" | "portalCertSupported" | "kind" | "mine">,
  {
    portalCert,
    account,
    machines,
    network,
  }: {
    portalCert: boolean;
    account: string | undefined;
    /** The viewer's machines and the network; null while unknown, which blames nothing. */
    machines: readonly Pick<Machine, "id" | "kind" | "mine">[] | null;
    network: NetworkSnapshot | null;
  },
): SshStep | null {
  if (machine.portalCertSupported === false || /windows/i.test(machine.os ?? "")) return "windows";
  if (!portalCert) return "certificate";
  if (!account) return "account";
  // hsulabd takes SSH over the network only from the owner's own computers (ownerAccounts in
  // hsulab-cli's mesh/ssh_owner.go): everyone else logs in through the web terminal.
  if (machine.kind !== "PERSONAL" || !machine.mine) return "browser";
  if (!machines) return null;
  const own = new Set(
    ownComputers(machines)
      .filter((item) => item.id !== machine.id)
      .map((item) => item.id),
  );
  if (!own.size) return "computer";
  if (!network) return null;
  if (!network.nodes.find((node) => node.id === machine.id)?.address) return "address";
  const sources = new Set(
    network.selectors
      .filter(
        (source) => source.type === "owner-machines" && source.members.some((id) => own.has(id)),
      )
      .map((source) => source.id),
  );
  return network.grants.some(
    (grant) => grant.to === machine.id && sources.has(grant.selector) && sshRule(grant) === "open",
  )
    ? null
    : "rule";
}

/** The account to log in as: one the machine has, before one hsulabd would create first. */
export function sshAccount(
  machine: Pick<MachineDetail, "sshLogins" | "sshd" | "kind">,
): string | undefined {
  const accounts = machine.sshLogins.flatMap((login) => login.accounts);
  const missing = new Set(
    machine.sshd?.accounts.filter((entry) => !entry.exists).map((entry) => entry.username),
  );
  return (
    accounts.find((account) => !missing.has(account)) ??
    (machine.kind === "LAB" ? accounts[0] : undefined)
  );
}

/**
 * 從電腦連線: a normal terminal or VS Code on the person's own computer. Shown to everyone who can
 * log in (and to who can turn that on): the commands, and above them the one missing thing. Where
 * only the web terminal works it says so, and shows no command that would be refused.
 */
export function SshConnect({
  machine,
  access,
  viewer,
  nav,
  signer,
}: MachineProps & { signer: ReturnType<typeof usePolicySigner> }) {
  const [network] = useNetwork();
  const [machines] = useConnect(machinesKey("mine"), loadMachines("mine"));
  const editing = useAccessEdit(machine);
  const account = sshAccount(machine);
  const canSign = access.can("sign");
  if (!account && !canSign) return null;
  const effective = effectivePolicy(machine);
  // An administrator who is not on the people list logs in through 管理員 SSH instead.
  const listed =
    (machine.kind === "PERSONAL" && machine.mine) ||
    sshPeople(machine, effective).some((person) => person.userId === viewer.id);
  const step = sshStep(machine, {
    portalCert: effective.portalCert,
    account,
    machines: machines.status === "ready" ? machines.value.items : null,
    network: network.status === "ready" ? network.value : null,
  });
  const commands =
    step !== null ||
    !account ||
    network.status !== "ready" ||
    machines.status !== "ready" ||
    machine.kind !== "PERSONAL" ||
    !machine.mine
      ? undefined
      : sshExample(machine.name, account);
  const owner = machine.kind === "LAB" ? "管理員" : "擁有者";
  const allow = (label: string, edit: () => AccessEdit) =>
    canSign ? (
      <ActionRow
        icon={Network}
        label={label}
        detail="檢查連線規則，簽署後等待機器套用"
        onClick={() => editing.start({ title: label, edit })}
      />
    ) : null;
  const together =
    account && machine.kind === "PERSONAL" && machine.mine && canSignMesh(machine)
      ? allow("設定帳號登入與 Mesh 連線", () => ({
          ...ownerSshEdit(account),
          policy: () => [{ kind: "set-portal-cert", enabled: true }],
        }))
      : null;
  const steps: Record<SshStep, React.ReactNode> = {
    windows: <ValueRow label="Windows 機器不支援" tone="muted" />,
    certificate:
      together ??
      (canSign ? (
        <ActionRow
          icon={BadgeCheck}
          label="開啟 HsuLab 帳號登入"
          detail="連線前需要先開啟"
          onClick={() =>
            signer.sign("開啟 HsuLab 帳號登入", { kind: "set-portal-cert", enabled: true })
          }
        />
      ) : (
        <ValueRow label={`等${owner}開啟 HsuLab 帳號登入`} tone="muted" />
      )),
    account: (
      <ActionRow
        icon={UserRound}
        label={listed ? "指定你的本機帳號" : "允許管理員 SSH"}
        detail={
          machine.sshd?.accounts.some((a) => !a.exists)
            ? "本機找不到原帳號，請選擇實際存在的帳號。"
            : "這台機器還沒有你能登入的帳號"
        }
        detailLines={2}
        onClick={() =>
          nav.go(
            listed
              ? { name: "machine", machine: machine.name, page: "person", cid: viewer.id }
              : { name: "machine", machine: machine.name, page: "admins" },
          )
        }
      />
    ),
    computer: (
      <ActionRow
        icon={Laptop}
        label="加入你的電腦"
        detail="要連線的電腦也要先加入 Connect"
        onClick={() => nav.go({ name: "add" })}
      />
    ),
    browser: <ValueRow label="只能用網頁終端機登入" tone="muted" />,
    address: (account && allow("加入 Mesh 並允許 SSH", () => ownerSshEdit(account))) ?? (
      <ValueRow label={`等${owner}開啟連線`} tone="muted" />
    ),
    rule: (account && allow("允許 SSH 帳號", () => ownerSshEdit(account))) || (
      <ValueRow label={`等${owner}開放 SSH`} tone="muted" />
    ),
  };
  return (
    <Section
      caption="從電腦連線"
      info={
        commands ? (
          <>
            個人模式會設定 SSH 用戶端。若缺少設定，可執行{" "}
            <code>hsulab connect ssh setup {machine.name}</code>。VS Code 用 Remote-SSH 連到{" "}
            {meshAddress(machine.name)}
            {browserOnWindows() ? "，並把 remote.SSH.useLocalServer 設為 false。" : "。"}{" "}
            <DocLink topic="connect-machines" section="ssh-accounts" variant="info" />
          </>
        ) : (
          "個人機器的擁有者可以從自己的電腦登入。"
        )
      }
      footer={commands ? "在自己的電腦執行，實際登入後才能確認連線。" : undefined}
    >
      {step && steps[step]}
      {commands && <Terminal lines={commands} copy={commands.join("\n")} />}
      {editing.sheet}
    </Section>
  );
}

/** Whether this browser runs on Windows (where VS Code Remote-SSH needs useLocalServer off). */
function browserOnWindows(): boolean {
  if (typeof navigator === "undefined") return false;
  const hinted = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  return /windows|win32|win64/i.test(hinted || navigator.platform || navigator.userAgent);
}
