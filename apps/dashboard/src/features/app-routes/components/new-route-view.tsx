import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { scrollContentTo } from "@ncku-hsulab/ui/lib/scroll-root";
import { hostOf, routeSuffixes } from "../client";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useState, type FormEvent } from "react";
import { useFlowDialog } from "@ncku-hsulab/ui/flow-dialog";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { createAppRoute, probeUpstream, type AppRoute, type AppRoutesOverview } from "../client";
import { setAppPosition } from "@/api/client";
import type { DirectoryApp } from "@/api/contract";
import { CheckRows } from "@ncku-hsulab/ui/choice-rows";
import {
  DirectoryFields,
  afterFor,
  neighbours,
  type Position,
} from "@/features/app-kinds/directory-fields";
import type { Viewer } from "@/features/connect/connect-page";
import { routeSteps, stepOfRefusal, targetTouched } from "../lib/new-route-steps";
import { useAllowThenSave } from "../lib/allow-url";
import { recordSave } from "../lib/route-saves";
import {
  AccessFields,
  AllowlistFields,
  GeneralFields,
  IngressFields,
  roleOptions,
  TargetFields,
  targetReady,
  toInput,
  type Draft,
  type MachineScope,
} from "./route-fields";
import { StepHeading, StepList } from "@ncku-hsulab/ui/step-list";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { ingressLabel, accessText, routeErrorMessage, upstreamText } from "./shared";

function Summary({ draft, data }: { draft: Draft; data: AppRoutesOverview }) {
  const input = toInput(draft);
  const rows: [string, string][] = [
    ["名稱", input.name],
    ["網址", hostOf(data, input)],
    ["入口", ingressLabel[input.ingress ?? "WAN"]],
    [
      "連線",
      input.machine
        ? `HsuLab Connect · ${upstreamText(input)}`
        : `直接連線 · ${upstreamText(input)}`,
    ],
    ["存取保護", accessText(draft, data.roles)],
    ...(input.listed
      ? [["類別", input.category ?? DEFAULT_CATEGORY] as [string, string]]
      : [["應用目錄", "不顯示"] as [string, string]]),
  ];
  return (
    <Section label="摘要">
      {rows.map(([label, value]) => (
        <ValueRow key={label} label={label} value={value} />
      ))}
    </Section>
  );
}

/** A route in short steps (how it is reached first) and a review, then its entry's page. */
export function NewRouteView({
  data,
  categories,
  machineScope,
  back,
  onCreated,
  reload,
  directory = [],
  viewer,
  via,
  machine,
}: {
  data: AppRoutesOverview;
  /** The shared category list. */
  categories: string[];
  /** Whose machines a machine service may come from (the server allows owners and admins). */
  machineScope: MachineScope;
  /** 取消 on the first step: leave the flow. */
  back: () => void;
  onCreated: (route: AppRoute) => void;
  reload: () => void;
  /** 應用目錄 as the person sees it, for 位置. */
  directory?: readonly DirectoryApp[];
  /** Who is creating it: machines are added inside the flow. */
  viewer?: Viewer;
  /** 連線 as picked in 新增應用; 直接連線 only where it can reach something. */
  via?: "address" | "machine" | null;
  /** Opened from a machine (開放成網址): it, and maybe one of its services, is already picked. */
  machine?: { machineId: string; service: string } | null;
}) {
  const reduced = useReducedMotion();
  // In 新增應用's dialog: its body scrolls, its footer holds the buttons, closing asks first.
  const flow = useFlowDialog();
  const member = data.roles.some((role) => role.key === "member") ? ["member"] : [];
  // Without approved networks only HsuLab Connect can reach a service.
  const directAllowed = data.allowAnyUpstream || data.networks.length > 0;
  // The connection 新增應用 already asked for, unless it cannot be used here.
  const [picked] = useState(via === "address" && !directAllowed ? null : (via ?? null));
  const [draft, setDraft] = useState<Draft>({
    name: "",
    hostnameLabel: "",
    // New routes are public by default (the CLI's `--ingress wan` too).
    ingress: "WAN",
    // One's own service under one's username; administrators may pick the lab or infrastructure.
    zone: "MEMBER",
    ...(via !== "machine" && directAllowed
      ? { upstream: { scheme: "http", host: "", port: 0, insecure: false }, machine: null }
      : {
          upstream: null,
          machine: { machineId: "", service: "", ...machine, mode: "AUTO" as const },
        }),
    enabled: true,
    access: "SSO",
    accessRoles: member,
    allowlistText: "",
    listed: true,
    directoryRoles: member,
    category: DEFAULT_CATEGORY,
  });
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmPublic, setConfirmPublic] = useState(false);
  const [unreachable, setUnreachable] = useState<{ reason: string; hint: string | null } | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const access = useAllowThenSave();
  // A code typed in 加入機器, on the first step.
  const [typing, setTyping] = useState(false);
  const [position, setPosition] = useState<Position>("end");
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setError("");
    if (flow) flow.scrollTop();
    else scrollContentTo(0);
  };
  const steps = routeSteps(Boolean(draft.machine));
  const dirty =
    step > 0 ||
    typing ||
    // What a machine's 開放成網址 picked is not typed input.
    (targetTouched(draft) &&
      !(
        machine &&
        draft.machinePort === undefined &&
        draft.machine?.machineId === machine.machineId &&
        draft.machine.service === machine.service
      )) ||
    draft.name.trim() !== "" ||
    draft.hostnameLabel.trim() !== "";
  useEffect(() => {
    flow?.setDirty(dirty);
    return () => flow?.setDirty(false);
  }, [flow, dirty]);

  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { route, receipt } = await createAppRoute(toInput(draft));
      recordSave({ routeId: route.id, receipt, label: "已建立", undo: { kind: "delete" } });
      // Its place in 應用目錄 (the route's create call has no field for it).
      if (draft.listed)
        await setAppPosition(
          route.applicationId,
          afterFor(neighbours(directory, draft.category ?? DEFAULT_CATEGORY), position),
        ).catch(() => undefined);
      reload();
      onCreated(route);
    } catch (failure) {
      const target =
        failure instanceof ApiError ? stepOfRefusal(failure.code ?? undefined) : undefined;
      if (target !== undefined) moveTo(target);
      setError(routeErrorMessage(failure, "暫時無法建立這個自架服務。"));
    } finally {
      setBusy(false);
    }
  }

  /** The machine allows the URL first; leaving that step creates nothing. */
  const allowThenCreate = () =>
    void access.run(
      draft,
      () => void create(),
      (failure) => setError(routeErrorMessage(failure, "暫時無法讀取機器的設定。")),
    );

  /** Public routes are confirmed; then the save goes through. */
  function confirmThenCreate() {
    if (draft.access === "PUBLIC") setConfirmPublic(true);
    else allowThenCreate();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < steps.length - 1) return moveTo(step + 1);
    if (busy || checking || access.checking) return;
    // The gateways try the service first; a failure warns but never blocks the save.
    const upstream = toInput(draft).upstream;
    if (upstream) {
      setChecking(true);
      const probe = await probeUpstream(upstream);
      setChecking(false);
      if (probe.status === "failed")
        return setUnreachable({ reason: probe.reason ?? "無法連線", hint: probe.hint });
    }
    confirmThenCreate();
  }

  const current = steps[step]!;
  const props = {
    draft,
    set,
    suffixes: routeSuffixes(data),
    roles: data.roles,
    networks: data.networks,
    allowAnyUpstream: data.allowAnyUpstream,
    wanConfigured: data.wanConfigured,
    wanAddress: data.wanAddress,
    categories,
    machineScope,
    viewer,
  };
  return (
    <>
      <form onSubmit={(event) => void submit(event)}>
        <StepList
          steps={steps.map((item) => item.label)}
          current={step}
          onSelect={(index) => moveTo(index)}
        />
        <StepHeading title={current.title ?? current.label} info={current.info} />
        {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
        <m.div
          key={step}
          initial={reduced ? false : { opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {current.key === "basics" && (
            <>
              <GeneralFields {...props} />
              <IngressFields {...props} />
            </>
          )}
          {current.key === "connect" && (
            <TargetFields {...props} via={picked} onTyping={setTyping} />
          )}
          {current.key === "access" && (
            <>
              <AccessFields {...props} />
              <AllowlistFields {...props} />
            </>
          )}
          {current.key === "directory" && (
            <DirectoryFields
              id="new-route"
              listed={draft.listed}
              onListed={(listed) => set({ listed })}
              roles={
                <CheckRows
                  options={roleOptions(data.roles)}
                  value={draft.directoryRoles}
                  onChange={(directoryRoles) => set({ directoryRoles })}
                />
              }
              category={draft.category ?? DEFAULT_CATEGORY}
              onCategory={(category) => {
                set({ category });
                setPosition("end");
              }}
              categories={categories}
              position={position}
              onPosition={setPosition}
              apps={directory}
            />
          )}
          {current.key === "confirm" && <Summary draft={draft} data={data} />}
        </m.div>
        <SaveBar
          tour="app-form-submit"
          label={step < steps.length - 1 ? "下一步" : checking ? "測試連線中…" : "建立"}
          busy={busy || checking || access.checking}
          disabled={
            (current.key === "connect" && !targetReady(draft)) ||
            (current.key === "directory" &&
              draft.listed &&
              (draft.directoryRoles.length === 0 || !(draft.category ?? "").trim()))
          }
          error={error}
          secondary={{
            // In the dialog the first step goes back to what to add.
            label: step === 0 && !flow ? "取消" : "上一步",
            onClick: () => {
              if (step > 0) moveTo(step - 1);
              else if (flow) flow.leave(back);
              else back();
            },
          }}
        />
        <ConfirmDialog
          open={unreachable !== null}
          onOpenChange={(open) => !open && setUnreachable(null)}
          title="服務沒有回應，仍要建立？"
          description={`${unreachable?.reason ?? "無法連線"}。${unreachable?.hint ?? "服務開始監聽前，網址會回應錯誤。"}`}
          confirmLabel="仍要建立"
          onConfirm={() => {
            setUnreachable(null);
            confirmThenCreate();
          }}
        />
        <ConfirmDialog
          open={confirmPublic}
          onOpenChange={setConfirmPublic}
          destructive
          busy={busy}
          title="建立免登入的自架服務？"
          description="建立後任何人都能直接開啟，不需登入。"
          confirmLabel="建立"
          onConfirm={() => {
            setConfirmPublic(false);
            allowThenCreate();
          }}
        />
      </form>
      {/* Outside the form: its own submit is not this one's. */}
      {access.sheet}
    </>
  );
}
