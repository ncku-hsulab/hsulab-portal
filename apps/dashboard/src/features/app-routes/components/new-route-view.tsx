import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { scrollContentTo } from "@/lib/scroll-root";
import { routeSuffixes, suffixOf } from "../client";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup } from "@/components/inset-group";
import { createAppRoute, probeUpstream, type AppRoute, type AppRoutesOverview } from "../client";
import { recordSave } from "../lib/route-saves";
import {
  AccessFields,
  AllowlistFields,
  GeneralFields,
  IngressFields,
  ListingFields,
  TargetFields,
  targetReady,
  toInput,
  type Draft,
  type MachineScope,
} from "./route-fields";
import { StepHeading, StepList } from "@/components/step-list";
import { Button } from "@/components/ui/button";
import { SaveBar } from "@/components/settings-page";
import { ingressLabel, accessText, routeErrorMessage, upstreamText } from "./shared";

/** The step whose fields a server refusal is about. */
const stepOf: Record<string, number> = {
  invalid_hostname: 0,
  reserved_hostname: 0,
  hostname_exists: 0,
  not_ip: 1,
  blocked_target: 1,
  network_not_approved: 1,
  invalid_target: 1,
  service_not_public: 1,
  machine_owner_required: 1,
  roles_required: 2,
  unknown_role: 2,
};

const steps = [
  { title: "名稱與網址", info: null, Fields: GeneralFields },
  { title: "目的服務", info: "提供服務的 IP 位址，或機器上的服務。", Fields: TargetFields },
  { title: "誰可以開啟", info: "之後隨時能改。", Fields: AccessFields },
  { title: "檢查並建立", info: "建立後網址立即開始運作；10 秒內可以復原。", Fields: null },
] as const;

function Summary({ draft, data }: { draft: Draft; data: AppRoutesOverview }) {
  const input = toInput(draft);
  const rows: [string, string][] = [
    ["名稱", input.name],
    ["網址", `${input.hostnameLabel}.${suffixOf(routeSuffixes(data), input.ingress)}`],
    ["入口", ingressLabel[input.ingress ?? "WAN"]],
    ["目的服務", upstreamText(input)],
    ["誰可以開啟", accessText(input, data.roles)],
    ...(input.listed ? [["類別", input.category ?? DEFAULT_CATEGORY] as [string, string]] : []),
  ];
  return (
    <InsetGroup label="摘要">
      {rows.map(([label, value]) => (
        <li key={label} className="pl-4">
          <div className="flex min-h-12 items-baseline gap-3 py-3 pr-4 text-[15px] [li+li_&]:border-t [li+li_&]:border-border/80">
            <span className="w-[6.5rem] shrink-0 sm:w-32">{label}</span>
            <span className="min-w-0 flex-1 text-right break-words text-muted-foreground">
              {value}
            </span>
          </div>
        </li>
      ))}
    </InsetGroup>
  );
}

/** A route in three short steps and a review, then its entry's page. */
export function NewRouteView({
  data,
  categories,
  machineScope,
  back,
  onCreated,
  reload,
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
}) {
  const reduced = useReducedMotion();
  const member = data.roles.some((role) => role.key === "member") ? ["member"] : [];
  const [draft, setDraft] = useState<Draft>({
    name: "",
    hostnameLabel: "",
    // New routes are public by default (the CLI's `--ingress wan` too).
    ingress: "WAN",
    upstream: { scheme: "http", host: "", port: 80, insecure: false },
    machine: null,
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
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setError("");
    scrollContentTo(0);
  };

  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { route, receipt } = await createAppRoute(toInput(draft));
      recordSave({ routeId: route.id, receipt, label: "已建立", undo: { kind: "delete" } });
      reload();
      onCreated(route);
    } catch (failure) {
      const target = failure instanceof ApiError && failure.code ? stepOf[failure.code] : undefined;
      if (target !== undefined) moveTo(target);
      setError(routeErrorMessage(failure, "暫時無法建立這條路由。"));
    } finally {
      setBusy(false);
    }
  }

  /** Public routes are confirmed; then the save goes through. */
  function confirmThenCreate() {
    if (draft.access === "PUBLIC") setConfirmPublic(true);
    else void create();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < steps.length - 1) return moveTo(step + 1);
    if (busy || checking) return;
    // The gateways try the service first; a failure warns but never blocks the save.
    const upstream = toInput(draft).upstream;
    if (upstream) {
      setChecking(true);
      const probe = await probeUpstream(upstream);
      setChecking(false);
      if (probe.status === "failed") return setUnreachable(probe.reason ?? "無法連線");
    }
    confirmThenCreate();
  }

  const current = steps[step]!;
  const Fields = current.Fields;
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
  };
  return (
    <form onSubmit={(event) => void submit(event)}>
      <StepList
        steps={steps.map((item) => item.title)}
        current={step}
        onSelect={(index) => moveTo(index)}
      />
      <StepHeading title={current.title} info={current.info ?? undefined} />
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <m.div
          key={step}
          initial={reduced ? false : { opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={
            reduced
              ? { opacity: 0 }
              : { opacity: 0, x: direction * -24, transition: { duration: 0.12 } }
          }
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {Fields ? (
            <>
              <Fields {...props} />
              {step === 0 && <IngressFields {...props} />}
            </>
          ) : (
            <>
              <Summary draft={draft} data={data} />
              <AllowlistFields {...props} />
              <ListingFields {...props} />
            </>
          )}
        </m.div>
      </AnimatePresence>
      <SaveBar
        label={step < steps.length - 1 ? "下一步" : checking ? "測試連線中…" : "建立路由"}
        busy={busy || checking}
        disabled={step === 1 && !targetReady(draft)}
        error={error}
        secondary={
          <Button
            type="button"
            variant="ghost"
            className="h-11 rounded-full"
            onClick={() => (step === 0 ? back() : moveTo(step - 1))}
          >
            {step === 0 ? "取消" : "上一步"}
          </Button>
        }
      />
      <ConfirmDialog
        open={unreachable !== null}
        onOpenChange={(open) => !open && setUnreachable(null)}
        title={`目的服務沒有回應（${unreachable ?? ""}），仍要建立？`}
        description="服務開始監聽前，網址會回應錯誤。"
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
        title="建立公開路由？"
        description="建立後任何人都能直接開啟，不需登入。"
        confirmLabel="建立公開路由"
        onConfirm={() => {
          setConfirmPublic(false);
          void create();
        }}
      />
    </form>
  );
}
