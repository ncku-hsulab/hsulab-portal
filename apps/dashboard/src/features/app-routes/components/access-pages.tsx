import { CircleCheck, CircleSlash, Globe, Lock, LogIn, Search, UsersRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CheckRows, ChoiceRows, InsetSelect } from "@ncku-hsulab/ui/choice-rows";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import {
  ActionRow,
  FieldRow,
  insetControl,
  NavigationRow,
  Section,
  ToggleRow,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { DocLink } from "@/features/docs/doc-link";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  ruleMethods,
  updateAppRoute,
  type AccessPolicy,
  type AppRoute,
  type AppRoutesOverview,
} from "../client";
import { previewRouteAccess, type AccessPreview } from "../access-client";
import { recordEdit, useGatewaySync } from "../lib/route-saves";
import { widening, wideningText, type WideningReason } from "../lib/widening";
import { SaveFeedback } from "./save-feedback";
import { policyMode, routeErrorMessage } from "./shared";

type PageProps = { data: AppRoutesOverview; route: AppRoute; reload: () => void };
type PolicyChange = { accessPolicy?: AccessPolicy; accessRoles?: string[] };

/**
 * Saves a change to who may open a route: at once, like every route setting (「已生效 · 復原」
 * above), after a confirm when it lets more people in.
 */
export function usePolicySave({ route, reload }: Pick<PageProps, "route" | "reload">) {
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{
    change: PolicyChange;
    reasons: WideningReason[];
  } | null>(null);
  async function apply(change: PolicyChange) {
    setBusy(true);
    try {
      const saved = await updateAppRoute(route.id, route.revision, change);
      recordEdit(route.id, saved.receipt, route.revision);
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法儲存。"));
      reload();
    } finally {
      setBusy(false);
    }
  }
  function save(change: PolicyChange) {
    if (busy) return;
    const settings = { ...route, access: route.accessPolicy, rules: route.rules };
    const reasons = widening(settings, {
      ...settings,
      access: change.accessPolicy ?? route.accessPolicy,
    });
    if (reasons.length) setPending({ change, reasons });
    else void apply(change);
  }
  const dialog = (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => !open && setPending(null)}
      destructive
      busy={busy}
      title="這項變更會開放更多存取"
      description={`${(pending?.reasons ?? [])
        .map((reason) => wideningText(reason, { before: route.hostname, after: route.hostname }))
        .join(" ")} 儲存後立即生效。`}
      confirmLabel="儲存"
      onConfirm={() => {
        const next = pending;
        setPending(null);
        if (next) void apply(next.change);
      }}
    />
  );
  return { busy, save, dialog };
}

/** The policy with one part replaced. */
const withPolicy = (policy: AccessPolicy, patch: Partial<AccessPolicy>): AccessPolicy => ({
  ...policy,
  ...patch,
});

/**
 * 存取方式: 需要登入, or 免登入 (anyone; people already signed in arrive with identity). 限角色 is
 * 需要登入 with members limited to roles, chosen on HsuLab 成員.
 */
export function AccessModePage({ data, route, reload }: PageProps) {
  const sync = useGatewaySync(data.sync);
  const { busy, save, dialog } = usePolicySave({ route, reload });
  const policy = route.accessPolicy;
  return (
    <>
      <SaveFeedback route={route} sync={sync} className="-mt-2 mb-3" />
      <Section
        caption="存取方式"
        info={
          <>
            入口在請求送到服務前檢查。免登入時任何人都能開啟，已登入的人仍會帶著身分；應用可以放「登入」連結（/_hsulab/login）。{" "}
            <DocLink topic="access-protection" variant="info" />
          </>
        }
        footer={
          policy.mode === "PUBLIC" ? (
            <span className="text-warning">任何人都能開啟，請確認服務本身有保護。</span>
          ) : undefined
        }
      >
        <ChoiceRows
          name="route-mode"
          value={policy.mode}
          onChange={(mode) => !busy && save({ accessPolicy: withPolicy(policy, { mode }) })}
          options={[
            {
              value: "SIGN_IN",
              label: "需要登入",
              hint: "登入後才能開啟；限角色在「HsuLab 成員」設定",
              icon: Lock,
            },
            { value: "PUBLIC", label: "免登入", hint: "任何人都能開啟", icon: Globe },
          ]}
        />
      </Section>
      {dialog}
    </>
  );
}

/** HsuLab 成員: whether members may sign in, and all of them or the route's roles. */
export function MembersPage({ data, route, reload }: PageProps) {
  const sync = useGatewaySync(data.sync);
  const { busy, save, dialog } = usePolicySave({ route, reload });
  const policy = route.accessPolicy;
  const members = policy.members;
  // Signing in needs someone who may: the last audience of a 需要登入 route stays on.
  const lastAudience = policy.mode === "SIGN_IN" && !policy.externals.enabled;
  const setMembers = (patch: Partial<AccessPolicy["members"]>) =>
    save({ accessPolicy: withPolicy(policy, { members: { ...members, ...patch } }) });
  return (
    <>
      <SaveFeedback route={route} sync={sync} className="-mt-2 mb-3" />
      <Section
        label="HsuLab 成員"
        footer={members.enabled && lastAudience ? "需要登入時，至少要有一種人能登入。" : undefined}
      >
        <ToggleRow
          icon={UsersRound}
          label="成員可以登入"
          checked={members.enabled}
          busy={busy}
          disabled={members.enabled && lastAudience}
          onChange={(enabled) => setMembers({ enabled })}
        />
      </Section>
      {members.enabled && (
        <Section caption="哪些成員">
          <ChoiceRows
            name="route-members"
            value={members.rolesOnly ? "roles" : "all"}
            onChange={(value) => {
              if (busy) return;
              // Limiting to roles needs one: the route's member role when none is chosen yet.
              const fallback = data.roles.some((role) => role.key === "member") ? ["member"] : [];
              save({
                accessPolicy: withPolicy(policy, {
                  members: { ...members, rolesOnly: value === "roles" },
                }),
                ...(value === "roles" && !route.accessRoles.length
                  ? { accessRoles: fallback }
                  : {}),
              });
            }}
            options={[
              { value: "all", label: "所有成員", hint: "任何 HsuLab 帳號" },
              { value: "roles", label: "限角色", hint: "只有指定角色" },
            ]}
          />
        </Section>
      )}
      {members.enabled && members.rolesOnly && (
        <Section caption="角色" info="角色在「成員」指派，改動立即生效。">
          <CheckRows
            options={data.roles.map((role) => ({
              key: role.key,
              label: role.label,
              // The last role stays: limiting to roles needs one.
              disabled:
                busy || (route.accessRoles.length === 1 && route.accessRoles[0] === role.key),
            }))}
            value={route.accessRoles}
            onChange={(accessRoles) => save({ accessRoles })}
          />
        </Section>
      )}
      {dialog}
    </>
  );
}

const outcomeText: Record<AccessPreview["outcome"], string> = {
  allowed: "可以開啟",
  allowed_anonymous: "可以開啟（未登入）",
  sign_in_required: "需要先登入",
  token_required: "只接受權杖",
  denied: "不能開啟",
};

/** Why, in plain words; codes this page does not know are left out. */
const reasonText: Record<string, string> = {
  route_disabled: "路由已停用",
  ambiguous_path: "路徑含有可能被誤讀的片段",
  rule_matched: "套用路徑規則",
  route_default: "沒有符合的規則，照路由設定",
  rules_combined_or_default: "照路由設定（或多條規則同時成立）",
  requirement_public: "免登入",
  requirement_sign_in: "需要登入",
  requirement_sign_in_or_token: "需要登入或權杖",
  requirement_token: "只限權杖",
  requirement_deny: "沒有任何憑證能同時符合",
  members_off: "成員不能登入這個應用",
  externals_off: "外部人員不能登入這個應用",
  audience_externals_only: "這個路徑只限外部人員",
  audience_members_only: "這個路徑只限成員",
  account_inactive: "帳號已停用或正在復原",
  role_missing: "沒有指定的角色",
  role_ok: "有指定的角色",
  any_member: "所有成員都可以",
  identity_passed: "應用會收到身分",
  no_identity: "應用不會收到身分",
  guest_list: "在訪客名單上",
  pattern: "符合可以登入的信箱規則",
  revoked: "已被撤銷",
  expired: "權限已到期",
  denied_pattern: "符合排除規則",
  not_admitted: "不在名單上，也不符合規則",
  member_email: "這是 HsuLab 成員的信箱",
};

/** 存取預覽: what the gateway would decide for someone, a path and a method. */
export function AccessPreviewPage({ route }: PageProps) {
  const [who, setWho] = useState("");
  const [path, setPath] = useState("/");
  const [method, setMethod] = useState<(typeof ruleMethods)[number]>("GET");
  const [result, setResult] = useState<AccessPreview | null>(null);
  const [busy, setBusy] = useState(false);
  async function check() {
    if (busy) return;
    setBusy(true);
    try {
      const email = who.trim();
      setResult(
        await previewRouteAccess(route.id, {
          who: email ? { email } : { anonymous: true },
          path: path.trim() || "/",
          method,
        }),
      );
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法預覽。"));
    } finally {
      setBusy(false);
    }
  }
  const good = result && (result.outcome === "allowed" || result.outcome === "allowed_anonymous");
  return (
    <>
      <Section
        caption="誰與路徑"
        info="依目前的存取設定與路徑規則，算出入口會怎麼判斷；不會真的開啟應用。"
        footer="信箱留空代表未登入的訪客。"
      >
        <FieldRow id="preview-who" label="信箱">
          <input
            id="preview-who"
            type="email"
            value={who}
            onChange={(event) => setWho(event.target.value)}
            placeholder="name@example.com"
            autoCapitalize="off"
            spellCheck={false}
            className={insetControl}
          />
        </FieldRow>
        <FieldRow id="preview-method" label="方法">
          <InsetSelect
            id="preview-method"
            value={method}
            onChange={(event) => setMethod(event.target.value as typeof method)}
            className="font-mono"
          >
            {ruleMethods.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </InsetSelect>
        </FieldRow>
        <FieldRow id="preview-path" label="路徑">
          <input
            id="preview-path"
            value={path}
            onChange={(event) => setPath(event.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            className={cn(insetControl, "font-mono")}
          />
        </FieldRow>
        <ActionRow icon={Search} label="檢查" busy={busy} onClick={() => void check()} />
      </Section>
      {result && (
        <Section caption="結果">
          <ValueRow
            icon={good ? CircleCheck : CircleSlash}
            label={
              <span className={good ? "text-success" : "text-destructive"}>
                {outcomeText[result.outcome]}
              </span>
            }
            detail={[
              result.subject.name ?? "未登入的訪客",
              result.subject.kind === "member"
                ? "成員"
                : result.subject.kind === "guest"
                  ? "外部人員"
                  : null,
              result.rule ? `規則 ${result.rule.prefix}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          {result.reasons
            .filter((reason) => reasonText[reason])
            .map((reason) => (
              <ValueRow key={reason} label={reasonText[reason]} />
            ))}
        </Section>
      )}
    </>
  );
}

/** Rows for the 存取 tab: who may open the route, each opening its own page. */
export function AccessRows({
  route,
  hrefOf,
  go,
  externals,
}: {
  route: AppRoute;
  hrefOf: (page: "mode" | "members" | "externals") => string;
  go: (page: "mode" | "members" | "externals") => void;
  /** 外部人員 (gateway access v2 phase 3) is offered. */
  externals: boolean;
}) {
  const policy = route.accessPolicy;
  const link = (page: "mode" | "members" | "externals") => ({
    href: hrefOf(page),
    onNavigate: () => go(page),
  });
  return (
    <>
      <NavigationRow
        icon={policyMode(policy).icon}
        title="存取方式"
        value={policyMode(policy).label}
        tone={policy.mode === "PUBLIC" ? "warn" : "default"}
        {...link("mode")}
      />
      <NavigationRow
        icon={UsersRound}
        title="HsuLab 成員"
        value={
          !policy.members.enabled
            ? "關閉"
            : policy.members.rolesOnly
              ? `${route.accessRoles.length} 個角色`
              : "所有成員"
        }
        {...link("members")}
      />
      {externals && (
        <NavigationRow
          icon={LogIn}
          title="外部人員"
          tour="access-externals"
          value={policy.externals.enabled ? "開啟" : "關閉"}
          {...link("externals")}
        />
      )}
    </>
  );
}
