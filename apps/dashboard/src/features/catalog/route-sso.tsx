import { KeyRound, Link2Off, Plus, ShieldCheck, UsersRound } from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { disableApplication, enableApplication } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { rowsClass } from "@/components/rows";
import { EditSheet } from "@/components/edit-sheet";
import { ChoiceList, Group, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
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
  const id = linkedId ?? "";

  if (!linkedId)
    return (
      <Group
        title="單一登入"
        info="服務本身也用 HsuLab 帳號登入時，把它的 OIDC／SAML 應用附加在這裡，入口只會顯示這一項。"
      >
        <Button
          variant="ghost"
          className="w-full justify-start rounded-2xl px-4"
          disabled={busy}
          onClick={() => {
            if (candidates.length === 0) return go({ name: "sso-new", id: entryId });
            setChoice(candidates[0]!.id);
            setPickError("");
            setPicking(true);
          }}
        >
          <Plus />
          附加單一登入
        </Button>
        <EditSheet
          open={picking}
          onOpenChange={setPicking}
          title="附加單一登入"
          description="選一個你管理的 OIDC／SAML 應用，或建立新的。"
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
              setPickError(routeErrorMessage(error, "暫時無法附加。"));
            } finally {
              setLinking(false);
            }
          }}
        >
          <ChoiceList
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
              {
                value: NEW,
                label: "建立新的單一登入",
                hint: "名稱與網址從這個路由帶入",
                icon: Plus,
              },
            ]}
          />
        </EditSheet>
      </Group>
    );

  return (
    <Group
      title="單一登入"
      info="服務用這個應用向 HsuLab 登入。入口只顯示這個路由；登入資格照這裡的設定另外檢查。"
    >
      {linked ? (
        <>
          <DrillList
            label="單一登入"
            onOpen={(href) =>
              go(
                href.endsWith("/access")
                  ? { name: "sso-access", id: entryId }
                  : entryView(entryId, "sso"),
              )
            }
            items={[
              {
                href: hrefOf(entryView(entryId, "sso")),
                icon: linked.type === "OIDC" ? KeyRound : ShieldCheck,
                title: `${linked.type} 設定與憑證`,
                summary:
                  linked.type === "OIDC" ? (linked.oidcClientId ?? "Client ID") : "SAML metadata",
              },
              {
                href: hrefOf({ name: "sso-access", id: entryId }),
                icon: UsersRound,
                title: "誰能登入",
                summary: roleText(linked.roles),
              },
            ]}
          />
          <div className={rowsClass}>
            <SwitchRow
              id="route-sso-enabled"
              title="允許登入"
              hint={linked.enabled ? undefined : "目前停用，服務無法用 HsuLab 登入"}
              checked={linked.enabled}
              disabled={busy}
              onChange={(next) => setConfirm(next ? "enable" : "disable")}
            />
          </div>
        </>
      ) : (
        <p className="px-1 text-[13px] text-muted-foreground">
          已附加單一登入，它的設定由管理員管理。
        </p>
      )}
      <Button
        variant="ghost"
        className="mt-2 w-full justify-start rounded-2xl px-4 text-muted-foreground"
        disabled={busy}
        onClick={() => setConfirm("unlink")}
      >
        <Link2Off />
        解除連結
      </Button>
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
            ? "它會變回應用目錄裡的獨立項目，登入設定與憑證不變。"
            : confirm === "enable"
              ? "伺服器會再檢查 SSO 設定。"
              : "服務之後無法再用 HsuLab 登入；路由照常運作。"
        }
        confirmLabel={confirm === "unlink" ? "解除連結" : confirm === "enable" ? "允許" : "停止"}
        onConfirm={async () => {
          const done =
            confirm === "unlink"
              ? await run(() => unlinkRouteSso(routeId), "已解除連結", "暫時無法解除連結。")
              : confirm === "enable"
                ? await run(() => enableApplication(id), "已允許登入", "暫時無法啟用，請確認設定。")
                : await run(() => disableApplication(id), "已停止登入", "暫時無法停用。");
          if (done) setConfirm(null);
        }}
      />
    </Group>
  );
}
