import { useState } from "react";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  customHostDnsOf,
  probeUpstream,
  routeSuffixes,
  hostOf,
  updateAppRoute,
  type AppRoute,
  type AppRouteInput,
  type AppRoutesOverview,
  type CustomHostCheck,
} from "../client";
import { useAllowThenSave } from "../lib/allow-url";
import { recordEdit } from "../lib/route-saves";
import type { RouteSection } from "../lib/sub-path";
import { widening, wideningText, type WideningReason } from "../lib/widening";
import { sectionMeta, toInput, type Draft, type MachineScope } from "./route-fields";
import { routeErrorMessage } from "./shared";

export const draftOf = (route: AppRoute): Draft => ({
  name: route.name,
  hostnameLabel: route.hostnameLabel,
  customHost: route.customHost,
  ingress: route.ingress,
  zone: route.zone,
  namespace: route.namespace,
  upstream: route.upstream,
  machine: route.machine && {
    machineId: route.machine.machineId,
    service: route.machine.service,
    mode: route.machine.mode,
  },
  enabled: route.enabled,
  access: route.access,
  accessRoles: route.accessRoles,
  allowlistText: route.sourceAllowlist.join("\n"),
  listed: route.listed,
  directoryRoles: route.directoryRoles,
  category: route.category,
});

/** Asked before saving: what the change opens up, or that the new upstream did not answer. */
type Pending =
  | { kind: "widening"; reasons: WideningReason[] }
  | { kind: "probe"; reason: string; hint: string | null; reasons: WideningReason[] };

/**
 * One setting of one route, edited in a sheet over the route page. Saving applies it at once;
 * changes that widen who can reach the route are confirmed first, and a new upstream is tried
 * from the gateways (a failure warns but still lets you save).
 */
export function SectionSheet({
  data,
  route: currentRoute,
  section,
  open,
  onOpenChange,
  reload,
  machineScope,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  section: RouteSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reload: () => void;
  machineScope: MachineScope;
}) {
  // Keep the original revision so background refresh cannot overwrite an in-progress edit.
  const [route] = useState(currentRoute);
  const meta = sectionMeta[section];
  const [draft, setDraft] = useState<Draft>(() => draftOf(route));
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  // A custom domain's DNS: shown beside the field (with 重新檢查), never as the sheet's error.
  const [hostCheck, setHostCheck] = useState<CustomHostCheck | null>(null);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const input = toInput(draft);
  const original = toInput(draftOf(route));
  const changed = meta.keys.filter(
    (key) => JSON.stringify(input[key]) !== JSON.stringify(original[key]),
  );
  // The custom domain goes only when it changes (a lab domain is an administrator's to change).
  const patch = Object.fromEntries(
    meta.keys
      .filter((key) => key !== "customHost" || changed.includes(key))
      .map((key) => [key, input[key]]),
  ) as Partial<AppRouteInput>;
  // The policy changes on the 存取 pages, never in these sheets.
  const unchanged = { access: route.accessPolicy, rules: route.rules };
  const reasons = widening({ ...original, ...unchanged }, { ...input, ...unchanged });
  const newHost = hostOf(data, input);
  const access = useAllowThenSave();

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await updateAppRoute(route.id, route.revision, patch);
      recordEdit(route.id, saved.receipt, route.revision);
      reload();
      onOpenChange(false);
    } catch (failure) {
      const dns = customHostDnsOf(failure);
      if (dns) setHostCheck(dns);
      else setError(routeErrorMessage(failure, "暫時無法儲存。"));
    } finally {
      setBusy(false);
    }
  }

  // 只用直連 for the same service never needs the relay's permission, so it is not asked for.
  const needsAccess =
    changed.includes("machine") &&
    input.machine != null &&
    (input.machine.mode !== "DIRECT" ||
      input.machine.machineId !== original.machine?.machineId ||
      input.machine.service !== original.machine?.service);
  /** A route moved to a machine is allowed there first; leaving that step saves nothing. */
  const allowThenSave = () =>
    needsAccess
      ? void access.run(
          draft,
          () => void save(),
          (failure) => setError(routeErrorMessage(failure, "暫時無法讀取機器的設定。")),
        )
      : void save();

  async function submit() {
    // Machine services are reached through Connect: there is no address to try from here.
    if (changed.includes("upstream") && input.upstream) {
      setChecking(true);
      const probe = await probeUpstream(input.upstream);
      setChecking(false);
      if (probe.status === "failed")
        return setPending({
          kind: "probe",
          reason: probe.reason ?? "無法連線",
          hint: probe.hint,
          reasons,
        });
    }
    if (reasons.length) return setPending({ kind: "widening", reasons });
    allowThenSave();
  }

  const { Fields } = meta;
  const lines = (pending?.reasons ?? []).map((reason) =>
    wideningText(reason, { before: route.hostname, after: newHost }),
  );
  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={onOpenChange}
        title={meta.title}
        info={meta.info}
        submitLabel={checking ? "測試連線中…" : "儲存"}
        busy={busy || checking || access.checking}
        disabled={changed.length === 0}
        error={error}
        onSubmit={() => void submit()}
      >
        <Fields
          draft={draft}
          set={set}
          suffixes={routeSuffixes(data)}
          labDomains={data.labDomains}
          labDomainsAllowed={data.labDomainsAllowed}
          routeId={route.id}
          hostCheck={hostCheck}
          onHostCheck={setHostCheck}
          roles={data.roles}
          networks={data.networks}
          allowAnyUpstream={data.allowAnyUpstream}
          wanConfigured={data.wanConfigured}
          wanAddress={data.wanAddress}
          machineScope={machineScope}
        />
      </EditSheet>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(value) => !value && setPending(null)}
        destructive={pending?.kind === "widening"}
        busy={busy}
        title={
          pending?.kind === "probe"
            ? `目的服務沒有回應（${pending.reason}），仍要儲存？`
            : (pending?.reasons ?? []).every((reason) => reason === "hostname")
              ? "更改網址？"
              : "開放更多存取？"
        }
        description={
          pending?.kind === "probe"
            ? [pending.hint ?? "服務啟動前，網址會顯示錯誤。", ...lines].join(" ")
            : `${lines.join(" ")} 儲存後立即生效。`
        }
        confirmLabel={pending?.kind === "probe" ? "仍要儲存" : "儲存"}
        onConfirm={() => {
          const next = pending;
          setPending(null);
          // The upstream warning came first; what the change opens up is part of its text.
          if (next) allowThenSave();
        }}
      />
      {access.sheet}
    </>
  );
}
