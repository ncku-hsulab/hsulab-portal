import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { KeyRound, Link2Off, Plus, Power, ShieldCheck, UsersRound } from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { disableApplication, enableApplication } from "@/api/client";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, NavigationRow, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { toast } from "sonner";
import { linkRouteSso, unlinkRouteSso } from "@/features/app-routes/client";
import { routeErrorMessage } from "@/features/app-routes/components/shared";
import { roleText } from "@/features/applications/components/app-shared";
import { entryView, type CatalogView } from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

const NEW = "new";

/**
 * 單一登入 on a route's entry. Linked: the sign-in app's settings, who may sign in and whether it
 * is on, all under this one entry, and a way to separate them again. Not linked: attach an
 * existing OIDC/SAML app, or create one prefilled from the route.
 */
export function RouteSso({
  entryId,
  routeId,
  linkedId,
  linked,
  candidates,
  busy,
  hrefOf,
  go,
  run,
  reload,
}: {
  /** The route's app: the entry whose pages these are. */
  entryId: string;
  /** The route itself, for linking. */
  routeId: string;
  /** The linked app's ID, from the route's app. */
  linkedId: string | null;
  /** The linked app, when the viewer manages it too. */
  linked: AdminApp | undefined;
  /** OIDC/SAML apps the viewer may attach. */
  candidates: AdminApp[];
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  run: Run;
  reload: () => void;
}) {
  const [confirm, setConfirm] = useState<"unlink" | "enable" | "disable" | null>(null);
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState<string>(NEW);
  const [pickError, setPickError] = useState("");
  const [linking, setLinking] = useState(false);
  // While a change runs the rows take no press at once; they grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  const id = linkedId ?? "";

  if (!linkedId)
    return (
      <Section
        caption="單一登入"
        info="服務本身也用 HsuLab 帳號登入時，把它的 OIDC／SAML 應用附加在這裡，入口只顯示這一項。"
      >
        <ActionRow
          icon={Plus}
          label="附加單一登入"
          disabled={slow}
          onClick={() => {
            if (busy) return;
            if (candidates.length === 0) return go({ name: "sso-new", id: entryId });
            setChoice(candidates[0]!.id);
            setPickError("");
            setPicking(true);
          }}
        />
        <EditSheet
          open={picking}
          onOpenChange={setPicking}
          title="附加單一登入"
          submitLabel={choice === NEW ? "下一步" : "附加"}
          busy={linking}
          error={pickError}
          onSubmit={async () => {
            if (choice === NEW) {
              setPicking(false);
              return go({ name: "sso-new", id: entryId });
            }
            setLinking(true);
            setPickError("");
            try {
              await linkRouteSso(routeId, choice);
              toast.success(
                `已附加「${candidates.find((app) => app.id === choice)?.name ?? "單一登入"}」`,
              );
              setPicking(false);
              reload();
            } catch (error) {
              setPickError(routeErrorMessage(error, "附加失敗，請再試一次。"));
            } finally {
              setLinking(false);
            }
          }}
        >
          <Section label="單一登入">
            <ChoiceRows
              name="route-sso"
              value={choice}
              onChange={setChoice}
              options={[
                ...candidates.map((app) => ({
                  value: app.id,
                  label: app.name,
                  hint: app.type === "OIDC" ? (app.oidcClientId ?? "OIDC") : `SAML · ${app.slug}`,
                  icon: app.type === "OIDC" ? KeyRound : ShieldCheck,
                })),
                { value: NEW, label: "建立新的", hint: "從這個自架服務帶入", icon: Plus },
              ]}
            />
          </Section>
        </EditSheet>
      </Section>
    );

  return (
    <Section
      caption="單一登入"
      info="服務用這個應用向 HsuLab 登入。我的應用只顯示這個自架服務；登入資格照這裡的設定另外檢查。"
      footer={linked ? undefined : "設定由管理員管理。"}
    >
      {linked ? (
        <>
          <NavigationRow
            icon={linked.type === "OIDC" ? KeyRound : ShieldCheck}
            title={`${linked.type} 設定`}
            value={linked.type === "OIDC" ? (linked.oidcClientId ?? "Client ID") : "metadata"}
            href={hrefOf(entryView(entryId, "sso"))}
            onNavigate={() => go(entryView(entryId, "sso"))}
          />
          <NavigationRow
            icon={UsersRound}
            title="誰能登入"
            value={roleText(linked.roles)}
            href={hrefOf({ name: "sso-access", id: entryId })}
            onNavigate={() => go({ name: "sso-access", id: entryId })}
          />
          <ToggleRow
            icon={Power}
            label="允許登入"
            detail={linked.enabled ? undefined : "已停用"}
            checked={linked.enabled}
            disabled={slow}
            onChange={(next) => !busy && setConfirm(next ? "enable" : "disable")}
          />
        </>
      ) : (
        <ValueRow icon={KeyRound} label="單一登入" value="已附加" />
      )}
      <ActionRow
        icon={Link2Off}
        label="解除連結"
        disabled={slow}
        onClick={() => !busy && setConfirm("unlink")}
      />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive={confirm === "disable"}
        busy={busy}
        title={
          confirm === "unlink"
            ? `解除單一登入${linked ? `「${linked.name}」` : ""}的連結？`
            : confirm === "enable"
              ? "允許用 HsuLab 登入？"
              : "停止用 HsuLab 登入？"
        }
        description={
          confirm === "unlink"
            ? "它變回應用目錄裡的獨立項目，設定與憑證不變。"
            : confirm === "enable"
              ? "伺服器會再檢查一次 SSO 設定。"
              : "服務之後無法再用 HsuLab 登入；自架服務照常運作。"
        }
        confirmLabel={confirm === "unlink" ? "解除連結" : confirm === "enable" ? "允許" : "停止"}
        onConfirm={async () => {
          const done =
            confirm === "unlink"
              ? await run(() => unlinkRouteSso(routeId), "已解除連結", "解除失敗，請再試一次。")
              : confirm === "enable"
                ? await run(
                    () => enableApplication(id),
                    "已允許登入",
                    "啟用失敗，請檢查 SSO 設定。",
                  )
                : await run(() => disableApplication(id), "已停止登入", "停用失敗，請再試一次。");
          if (done) setConfirm(null);
        }}
      />
    </Section>
  );
}
