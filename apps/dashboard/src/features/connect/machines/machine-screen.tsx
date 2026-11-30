import { useEffect } from "react";
import { DataState } from "@/components/page-layout";
import { SubHeader } from "@/components/settings-page";
import { getMachine, getMachineByName } from "../api/client";
import type { Grantee, MachineDetail } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { useConnect } from "../lib/query";
import { Quiet } from "../lib/ui";
import type { Names } from "../signing/describe";
import type { MachinePage } from "../views";
import { AccessPage } from "./access";
import { AccountConfirmPage } from "./account-confirm";
import { AccountsPage } from "./accounts";
import { ActivityPage } from "./activity";
import { HistoryPage } from "./history";
import { OverviewPage } from "./overview";
import { ServicesPage } from "./services";
import { SettingsPage } from "./settings";
import { SshPage } from "./ssh";

/** What the viewer may do on this machine; the server enforces the same rules. */
export type Role = {
  /** May sign increases (owner of a personal machine, or a signer of a lab machine). */
  sign: boolean;
  /** Owner, signer or administrator: sees every detail (rev. 4) and may reduce access. */
  manage: boolean;
  /** Holds a grant on someone else's machine. */
  grantee: boolean;
};

export function roleOf(machine: MachineDetail, viewer: Viewer): Role {
  // Connect says whether the viewer's chain is pinned; else read it from the signer list
  // (lab machines pin every admin's chain).
  const pinned = machine.policy?.signers.some((signer) => signer.userId === viewer.id);
  const sign = machine.canSign ?? pinned ?? machine.mine;
  return {
    sign,
    manage: sign || machine.mine || viewer.isAdmin,
    grantee:
      !machine.mine &&
      (machine.permissions.length > 0 || (machine.grantId !== null && machine.grantId !== "admin")),
  };
}

export function namesFor(machine: MachineDetail): Names {
  return {
    machine: machine.name,
    person: (grantee: Grantee) => personName(machine, grantee),
    device: (keyId) =>
      machine.grants.find((grant) => grant.deviceKeyId === keyId)?.deviceLabel ?? undefined,
  };
}

export function personName(machine: MachineDetail, grantee: Grantee): string {
  const grant = machine.grants.find(
    (item) => item.grantee.id === grantee.id && item.grantee.type === grantee.type,
  );
  if (grant?.granteeName) return grant.granteeName;
  if (machine.ownerName && machine.ownerUserId === grantee.id) return machine.ownerName;
  const signer = machine.policy?.signers.find((item) => item.userId === grantee.id);
  if (signer?.name) return signer.name;
  return grantee.type === "role"
    ? `角色 ${grantee.id.slice(0, 8)}`
    : `成員 ${grantee.id.slice(0, 8)}`;
}

export type MachineProps = {
  machine: MachineDetail;
  role: Role;
  viewer: Viewer;
  nav: ConnectNav;
  reload: () => void;
};

/** /connect/m/<name>/…: resolves the name (following a rename), then shows the page. */
export function MachineScreen({
  name,
  page,
  cid,
  viewer,
  nav,
}: {
  name: string;
  page: MachinePage;
  cid?: string;
  viewer: Viewer;
  nav: ConnectNav;
}) {
  const [resolved, retryName] = useConnect(["by-name", name], (signal) =>
    getMachineByName(name, signal),
  );
  const id = resolved.status === "ready" ? resolved.value.id : null;
  const [detail, reload] = useConnect(["machine", id], (signal) => getMachine(id!, signal), {
    enabled: id !== null,
    refreshMs: 30_000,
  });
  // D9: an old name lands on the current one, so the URL in the bar is the right one to share.
  const current = resolved.status === "ready" ? resolved.value.name : name;
  useEffect(() => {
    if (current !== name) nav.replace({ name: "machine", machine: current, page, cid });
  }, [current, name, page, cid, nav]);

  const back = () => nav.back({ name: "machines", scope: "mine" });
  if (resolved.status === "error" && resolved.httpStatus === 404)
    return (
      <>
        <SubHeader title={name} back="機器" onBack={back} />
        <Quiet title="找不到這台機器">它可能已被移除，或沒有分享給你。</Quiet>
      </>
    );
  if (resolved.status !== "ready" || detail.status !== "ready") {
    const failed =
      resolved.status === "error" ? resolved : detail.status === "error" ? detail : null;
    return (
      <>
        <SubHeader title={name} back="機器" onBack={back} />
        <DataState
          status={failed ? "error" : "loading"}
          message={failed?.message}
          onRetry={failed === resolved ? retryName : reload}
        />
      </>
    );
  }
  const machine = detail.value;
  const props: MachineProps = { machine, role: roleOf(machine, viewer), viewer, nav, reload };
  switch (page) {
    case "services":
      return <ServicesPage {...props} />;
    case "access":
      return <AccessPage {...props} />;
    case "history":
      return <HistoryPage {...props} />;
    case "ssh":
      return <SshPage {...props} />;
    case "accounts":
      return <AccountsPage {...props} />;
    case "confirm":
      return <AccountConfirmPage {...props} cid={cid ?? ""} />;
    case "activity":
      return <ActivityPage {...props} />;
    case "settings":
      return <SettingsPage {...props} />;
    default:
      return <OverviewPage {...props} />;
  }
}

/** The header of a machine's sub-page: 「‹ gpu1」 back to the overview. */
export function MachineHeader({
  machine,
  nav,
  title,
  description,
  actions,
  info,
}: {
  machine: MachineDetail;
  nav: ConnectNav;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  info?: React.ReactNode;
}) {
  return (
    <SubHeader
      title={title}
      description={description}
      info={info}
      actions={actions}
      back={machine.name}
      onBack={() => nav.back({ name: "machine", machine: machine.name, page: "overview" })}
    />
  );
}
