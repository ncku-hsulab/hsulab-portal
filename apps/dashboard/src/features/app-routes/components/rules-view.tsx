import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { rowsClass } from "@/components/rows";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ruleMethods, updateAppRoute, type AppRoute, type RuleMode } from "../client";
import { recordEdit } from "../lib/route-saves";
import { accessMeta, ChoiceList, Group, routeErrorMessage, SaveBar } from "./shared";

type Method = (typeof ruleMethods)[number];
type DraftRule = { key: string; prefix: string; methods: Method[]; mode: RuleMode };

const modes: { value: RuleMode; label: string; hint: string }[] = [
  { value: "PUBLIC", label: "公開", hint: "任何人都能開啟" },
  { value: "SSO", label: "需要登入", hint: "照這條路由的「誰可以開啟」" },
  { value: "SSO_OR_TOKEN", label: "登入或權杖", hint: "瀏覽器登入，或工具帶存取權杖" },
  { value: "TOKEN", label: "只限權杖", hint: "只給帶存取權杖的工具與腳本" },
];
const draftRules = (route: AppRoute): DraftRule[] =>
  route.rules.map((rule) => ({ ...rule, key: rule.id, methods: [...rule.methods] }));
const modeLabel = (mode: RuleMode) => modes.find((item) => item.value === mode)!.label;
const PREFIX = /^(?:\/[A-Za-z0-9._~@:+-]+)+$/;

/** "/api/" → "/api"; null when the path cannot be a rule. */
function normalize(text: string): string | null {
  const value = `/${text.trim().replace(/^\/+/, "").replace(/\/+$/, "")}`;
  if (!PREFIX.test(value) || value === "/_hsulab" || value.startsWith("/_hsulab/")) return null;
  if (value.split("/").some((part) => part === "." || part === "..")) return null;
  return value;
}

/** Which rule a request would get: the longest prefix, method-specific first. */
function matchRule(rules: DraftRule[], path: string, method: Method) {
  return rules
    .map((rule) => ({ rule, prefix: normalize(rule.prefix) }))
    .filter(
      ({ rule, prefix }) =>
        prefix &&
        (path === prefix || path.startsWith(`${prefix}/`)) &&
        (!rule.methods.length || rule.methods.includes(method)),
    )
    .sort(
      (a, b) =>
        b.prefix!.length - a.prefix!.length ||
        Number(b.rule.methods.length > 0) - Number(a.rule.methods.length > 0),
    )[0]?.rule;
}

function Chip({
  on,
  children,
  onClick,
}: {
  on: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-9 rounded-full px-3.5 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none",
        on ? "bg-primary text-primary-foreground" : "bg-muted text-foreground hover:bg-muted/70",
      )}
    >
      {children}
    </button>
  );
}

/**
 * 規則 of a route: paths with their own access mode, and where tools put their access token.
 * Saved here and served at once, like every route setting (概覽 offers 復原). The form keeps
 * the revision it started from, so a background refresh cannot overwrite an edit in progress;
 * after a save it starts again from the saved route.
 */
export function RulesView({
  route: currentRoute,
  reload,
}: {
  route: AppRoute;
  reload: () => void;
}) {
  const [route, setRoute] = useState(currentRoute);
  const [rules, setRules] = useState<DraftRule[]>(() => draftRules(route));
  const [header, setHeader] = useState(route.tokenHeader ?? "");
  const [custom, setCustom] = useState(route.tokenHeader !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [probe, setProbe] = useState("/api/tags");
  const [probeMethod, setProbeMethod] = useState<Method>("GET");

  const update = (key: string, patch: Partial<DraftRule>) => {
    setRules((current) => current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)));
    setError("");
  };
  const usesTokens = rules.some((rule) => rule.mode === "SSO_OR_TOKEN" || rule.mode === "TOKEN");
  const invalid = rules.filter((rule) => !normalize(rule.prefix));
  const payload = {
    rules: rules.map((rule) => ({
      prefix: normalize(rule.prefix) ?? rule.prefix,
      methods: rule.methods,
      mode: rule.mode,
    })),
    tokenHeader: custom && header.trim() ? header.trim() : null,
  };
  const changed =
    JSON.stringify(payload) !==
    JSON.stringify({
      rules: route.rules.map(({ prefix, methods, mode }) => ({ prefix, methods, mode })),
      tokenHeader: route.tokenHeader,
    });
  const newlyPublic = rules.filter(
    (rule) =>
      rule.mode === "PUBLIC" &&
      !route.rules.some((old) => old.mode === "PUBLIC" && old.prefix === normalize(rule.prefix)),
  );
  const probePath = normalize(probe) ?? "/";
  const matched = matchRule(rules, probePath, probeMethod);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const saved = await updateAppRoute(route.id, route.revision, payload);
      recordEdit(route.id, saved.receipt, route.revision);
      // Start again from what was saved: the next edit is against the new revision.
      setRoute(saved.route);
      setRules(draftRules(saved.route));
      setHeader(saved.route.tokenHeader ?? "");
      setCustom(saved.route.tokenHeader !== null);
      toast.success("已儲存規則，立即生效");
      reload();
    } catch (failure) {
      setError(routeErrorMessage(failure, "暫時無法儲存。"));
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalid.length) return setError("有路徑格式不正確，請修正標示的規則。");
    if (route.access !== "PUBLIC" && newlyPublic.length) setConfirm(true);
    else void save();
  }

  return (
    <form onSubmit={submit}>
      <p className="mb-5 text-sm text-pretty text-muted-foreground">
        讓個別路徑有自己的存取方式，例如 /api
        改用存取權杖。路徑涵蓋自己與底下所有路徑；最長的優先，同一路徑指定方法的優先。沒有符合的路徑時，照「存取」的「誰可以開啟」。
      </p>

      <Group title="規則">
        <div className={rowsClass}>
          <div className="flex min-h-14 items-center gap-3 px-4 py-3 text-[14px]">
            <span className="min-w-0 flex-1 text-muted-foreground">其他路徑</span>
            <span className="font-medium">{accessMeta[route.access].label}</span>
          </div>
          {rules.map((rule, index) => {
            const bad = !normalize(rule.prefix);
            return (
              <div key={rule.key} className="grid gap-3 px-4 py-4">
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={`規則 ${index + 1} 的路徑`}
                    aria-invalid={bad}
                    value={rule.prefix}
                    onChange={(event) => update(rule.key, { prefix: event.target.value })}
                    placeholder="/api"
                    spellCheck={false}
                    autoCapitalize="off"
                    className={cn(
                      "h-11 rounded-xl bg-card font-mono text-[15px]",
                      bad && "ring-2 ring-destructive/40",
                    )}
                  />
                  <button
                    type="button"
                    aria-label={`刪除規則 ${rule.prefix}`}
                    onClick={() =>
                      setRules((current) => current.filter((item) => item.key !== rule.key))
                    }
                    className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
                <div role="radiogroup" aria-label="存取方式" className="flex flex-wrap gap-1.5">
                  {modes.map((mode) => (
                    <Chip
                      key={mode.value}
                      on={rule.mode === mode.value}
                      onClick={() => update(rule.key, { mode: mode.value })}
                    >
                      {mode.label}
                    </Chip>
                  ))}
                </div>
                <div aria-label="方法" className="flex flex-wrap gap-1.5">
                  <Chip on={!rule.methods.length} onClick={() => update(rule.key, { methods: [] })}>
                    全部方法
                  </Chip>
                  {ruleMethods.map((method) => (
                    <Chip
                      key={method}
                      on={rule.methods.includes(method)}
                      onClick={() =>
                        update(rule.key, {
                          methods: rule.methods.includes(method)
                            ? rule.methods.filter((item) => item !== method)
                            : [...rule.methods, method],
                        })
                      }
                    >
                      <span className="font-mono text-[12px]">{method}</span>
                    </Chip>
                  ))}
                </div>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() =>
              setRules((current) => [
                ...current,
                { key: crypto.randomUUID(), prefix: "", methods: [], mode: "SSO_OR_TOKEN" },
              ])
            }
            className="flex min-h-14 w-full items-center gap-3 px-4 text-[15px] font-medium text-primary hover:bg-muted/60"
          >
            <Plus className="size-4" aria-hidden />
            新增規則
          </button>
        </div>
      </Group>

      <Group title="試試看" info="輸入路徑與方法，看會套用哪條規則（以這頁尚未儲存的內容計算）。">
        <div>
          <div className="flex items-center gap-2 px-1">
            <select
              aria-label="方法"
              value={probeMethod}
              onChange={(event) => setProbeMethod(event.target.value as Method)}
              className="h-11 rounded-xl bg-muted px-2 font-mono text-[13px]"
            >
              {ruleMethods.map((method) => (
                <option key={method}>{method}</option>
              ))}
            </select>
            <Input
              aria-label="路徑"
              value={probe}
              onChange={(event) => setProbe(event.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              className="h-11 rounded-xl bg-card font-mono text-[15px]"
            />
          </div>
          <p className="px-1 pt-2.5 text-[14px]" aria-live="polite">
            {matched ? (
              <>
                <span className="font-mono">{normalize(matched.prefix)}</span>
                <span className="text-muted-foreground"> → </span>
                <span className="font-medium">{modeLabel(matched.mode)}</span>
              </>
            ) : (
              <>
                <span className="text-muted-foreground">其他路徑 → </span>
                <span className="font-medium">{accessMeta[route.access].label}</span>
              </>
            )}
          </p>
        </div>
      </Group>

      {usesTokens && (
        <Group
          title="權杖放在哪裡"
          info="多數工具的「API key」欄位會送 Authorization: Bearer。只有當應用自己也要用 Authorization 時，才改用自訂標頭。閘道驗證後會把權杖拿掉，應用收不到。"
        >
          <ChoiceList
            name="token-header"
            value={custom ? "custom" : "bearer"}
            onChange={(value) => setCustom(value === "custom")}
            options={[
              {
                value: "bearer",
                label: "Authorization: Bearer",
                hint: "建議，相容 Ollama／OpenAI 類工具",
              },
              { value: "custom", label: "自訂標頭", hint: "例如 X-Api-Key" },
            ]}
          />
          {custom && (
            <Input
              aria-label="自訂標頭名稱"
              value={header}
              onChange={(event) => setHeader(event.target.value)}
              placeholder="X-Api-Key"
              spellCheck={false}
              autoCapitalize="off"
              className="mt-2 h-12 rounded-xl bg-card font-mono text-[15px]"
            />
          )}
        </Group>
      )}

      <SaveBar label="儲存" busy={busy} disabled={!changed} error={error} />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        busy={busy}
        title="公開這些路徑？"
        description={`儲存後任何人都能立即開啟 ${newlyPublic.map((rule) => normalize(rule.prefix)).join("、")}，不需登入。`}
        confirmLabel="公開"
        onConfirm={() => {
          setConfirm(false);
          void save();
        }}
      />
    </form>
  );
}
