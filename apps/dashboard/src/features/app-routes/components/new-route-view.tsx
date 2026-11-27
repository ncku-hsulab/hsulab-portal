import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { scrollContentTo } from "@/lib/scroll-root";
import { routeSuffixes, suffixOf } from "../client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { cn } from "@/lib/utils";
import { createAppRoute, type AppRoute, type AppRoutesOverview } from "../client";
import {
  AccessFields,
  AllowlistFields,
  GeneralFields,
  IngressFields,
  ListingFields,
  TargetFields,
  toInput,
  type Draft,
} from "./route-fields";
import {
  ingressLabel,
  accessText,
  routeErrorMessage,
  SaveBar,
  SubHeader,
  upstreamText,
} from "./shared";

/** The step whose fields a server refusal is about. */
const stepOf: Record<string, number> = {
  invalid_hostname: 0,
  reserved_hostname: 0,
  hostname_exists: 0,
  not_ip: 1,
  blocked_target: 1,
  network_not_approved: 1,
  roles_required: 2,
  unknown_role: 2,
};

const steps = [
  { title: "名稱與網址", info: null, Fields: GeneralFields },
  { title: "目的服務", info: "實際提供服務的 IP 位址。", Fields: TargetFields },
  { title: "誰可以開啟", info: "之後隨時能改。", Fields: AccessFields },
  { title: "確認", info: "建立後先存起來，按「套用」後網址才開始運作。", Fields: null },
] as const;

function Summary({ draft, data }: { draft: Draft; data: AppRoutesOverview }) {
  const input = toInput(draft);
  const rows: [string, string][] = [
    ["名稱", input.name],
    ["網址", `${input.hostnameLabel}.${suffixOf(routeSuffixes(data), input.ingress)}`],
    ["入口方式", ingressLabel[input.ingress ?? "INTERNAL"]],
    ["目的服務", upstreamText(input)],
    ["誰可以開啟", accessText(input, data.roles)],
    ...(input.listed ? [["類別", input.category ?? DEFAULT_CATEGORY] as [string, string]] : []),
  ];
  return (
    <dl className="mb-6 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 px-4 py-3 text-sm">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A route in four short steps, then its entry's page. */
export function NewRouteView({
  data,
  categories,
  backLabel,
  back,
  onCreated,
  reload,
}: {
  data: AppRoutesOverview;
  /** The shared category list. */
  categories: string[];
  /** Where the way back leads from the first step. */
  backLabel: string;
  back: () => void;
  onCreated: (route: AppRoute) => void;
  reload: () => void;
}) {
  const reduced = useReducedMotion();
  const member = data.roles.some((role) => role.key === "member") ? ["member"] : [];
  const [draft, setDraft] = useState<Draft>({
    name: "",
    hostnameLabel: "",
    ingress: "INTERNAL",
    upstream: { scheme: "http", host: "", port: 80, insecure: false },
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
      const route = await createAppRoute(toInput(draft));
      toast.success("已建立，套用後生效");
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < steps.length - 1) return moveTo(step + 1);
    if (draft.access === "PUBLIC") setConfirmPublic(true);
    else void create();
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
  };
  return (
    <form onSubmit={submit}>
      <SubHeader
        back={step === 0 ? backLabel : steps[step - 1]!.title}
        onBack={() => (step === 0 ? back() : moveTo(step - 1))}
        title={current.title}
        info={current.info}
      />
      <ol aria-label="步驟" className="mb-6 flex gap-1.5">
        {steps.map((item, index) => (
          <li
            key={item.title}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              "h-1.5 flex-1 rounded-full transition-colors",
              index <= step ? "bg-primary" : "bg-muted",
            )}
          >
            <span className="sr-only">
              第 {index + 1} 步：{item.title}
              {index < step ? "（完成）" : ""}
            </span>
          </li>
        ))}
      </ol>
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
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
            <div className="grid gap-6">
              <Fields {...props} />
              {step === 0 && <IngressFields {...props} />}
            </div>
          ) : (
            <>
              <Summary draft={draft} data={data} />
              <div className="grid gap-6">
                <AllowlistFields {...props} />
                <ListingFields {...props} />
              </div>
            </>
          )}
        </motion.div>
      </AnimatePresence>
      <SaveBar label={step < steps.length - 1 ? "下一步" : "建立路由"} busy={busy} error={error} />
      <ConfirmDialog
        open={confirmPublic}
        onOpenChange={setConfirmPublic}
        destructive
        busy={busy}
        title="建立公開路由？"
        description="套用後任何人都能直接開啟，不需登入。"
        confirmLabel="建立公開路由"
        onConfirm={() => {
          setConfirmPublic(false);
          void create();
        }}
      />
    </form>
  );
}
