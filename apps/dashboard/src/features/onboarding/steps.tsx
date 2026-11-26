import { ArrowUpRight, Check, Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { startOAuth, startTotpSetup } from "@/api/client";
import type { MfaStatus, OAuthProvider, Passkey, ProviderKey, TotpSetup } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { Button } from "@/components/ui/button";
import { TotpSetupFlow } from "@/features/account/components/totp-setup";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import type { getMyNas } from "@/features/nas/client";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { forgetStep, rememberStep } from "./model";

type Navigate = (path: RoutePath) => void;
type Nas = Awaited<ReturnType<typeof getMyNas>>;

/** Each step: a heading the guide focuses, one or two short lines, then the real action. */
export function StepHeading({
  title,
  done,
  headingRef,
  children,
}: {
  title: string;
  done?: boolean;
  headingRef: React.Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="mb-7">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-[26px] font-semibold tracking-tight text-balance outline-none sm:text-[32px]"
      >
        {title}
        {done && (
          <span className="ml-3 inline-flex translate-y-[-0.2em] items-center gap-1 rounded-full bg-success-soft px-2.5 py-1 align-middle text-[12px] font-medium tracking-normal text-success">
            <Check className="size-3.5" aria-hidden />
            已完成
          </span>
        )}
      </h2>
      {children && (
        <div className="mt-3 grid gap-2 text-[15px] leading-7 text-pretty text-muted-foreground">
          {children}
        </div>
      )}
    </div>
  );
}

const Loading = () => (
  <output className="flex items-center gap-2 text-sm text-muted-foreground">
    <Loader2 className="size-4 animate-spin" aria-hidden />
    讀取中…
  </output>
);

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-sm text-destructive">
      {children}
    </p>
  );
}

function PageLink({ path, goTo, children }: { path: RoutePath; goTo: Navigate; children: string }) {
  return (
    <a
      href={path}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        goTo(path);
      }}
      className="inline-flex h-10 items-center gap-1 rounded-full px-3 text-sm font-medium text-primary hover:bg-accent"
    >
      {children}
    </a>
  );
}

const passkeyPlaces = [
  "這台電腦",
  "iPhone／iCloud 鑰匙圈",
  "Google 密碼管理工具",
  "Windows Hello",
  "安全金鑰",
];

export function PasskeyStep({
  passkeys,
  goTo,
  headingRef,
}: {
  passkeys: Passkey[] | undefined;
  goTo: Navigate;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = passkeys?.length ?? 0;

  async function add() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await reauth(registerPasskey);
      toast.success("已新增 Passkey");
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <StepHeading title="Passkey" done={count > 0} headingRef={headingRef}>
        <p>用指紋、臉部或裝置密碼登入，不必等驗證碼。每個裝置都可以各加一把：</p>
      </StepHeading>
      <ul aria-label="可以保存 Passkey 的地方" className="mb-7 flex flex-wrap gap-2">
        {passkeyPlaces.map((place) => (
          <li key={place} className="rounded-full bg-muted px-3.5 py-1.5 text-[13.5px]">
            {place}
          </li>
        ))}
      </ul>
      {passkeys === undefined ? (
        <Loading />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="lg"
            variant={count > 0 ? "outline" : "default"}
            className="rounded-full px-6"
            disabled={busy}
            onClick={() => void add()}
          >
            {busy && <Loader2 className="animate-spin" />}
            {count > 0 ? "再新增一把" : "新增 Passkey"}
          </Button>
          {count > 0 && (
            <PageLink path="/security/passkeys" goTo={goTo}>
              {`已有 ${count} 把 · 管理`}
            </PageLink>
          )}
        </div>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
      <p className="mt-8 text-[13px] text-muted-foreground">
        沒有 Passkey 的裝置，仍可用電子郵件驗證碼登入。
      </p>
    </>
  );
}

export function AuthenticatorStep({
  mfa,
  goTo,
  headingRef,
  onLock,
}: {
  mfa: MfaStatus | undefined;
  goTo: Navigate;
  headingRef: React.Ref<HTMLHeadingElement>;
  /** True while setup is under way: leaving would lose the recovery codes. */
  onLock: (locked: boolean) => void;
}) {
  const reauth = useReauth();
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function begin() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setSetup(await reauth(startTotpSetup));
      onLock(true);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法開始設定。"));
    } finally {
      setBusy(false);
    }
  }
  const end = () => {
    setSetup(null);
    onLock(false);
  };

  const heading = (
    <StepHeading title="驗證器與復原碼" done={!setup && mfa?.totpEnabled} headingRef={headingRef}>
      <p>
        用電子郵件或 GitHub／Discord 登入時，再輸入驗證器 App 上的 6 位數代碼；Passkey 登入不需要。
      </p>
      <p>手機遺失時，改用復原碼登入。</p>
    </StepHeading>
  );
  // The flow stays on screen until the codes are saved, even once the server reports it on.
  if (setup)
    return (
      <>
        {heading}
        <TotpSetupFlow setup={setup} onCancel={end} onFinished={end} finishLabel="我已妥善保存" />
      </>
    );
  return (
    <>
      {heading}
      {!mfa ? (
        <Loading />
      ) : !mfa.available ? (
        <p className="text-[15px]">伺服器尚未開放驗證器。</p>
      ) : mfa.totpEnabled ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[15px]">剩 {mfa.recoveryCodesRemaining} 組復原碼</p>
          <PageLink path="/security/authenticator" goTo={goTo}>
            管理
          </PageLink>
        </div>
      ) : (
        <Button
          size="lg"
          className="rounded-full px-6"
          disabled={busy}
          onClick={() => void begin()}
        >
          {busy && <Loader2 className="animate-spin" />}
          設定驗證器
        </Button>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </>
  );
}

export function LinkedStep({
  providers,
  linked,
  github,
  done,
  headingRef,
}: {
  done: boolean;
  providers: OAuthProvider[] | undefined;
  linked: { provider: ProviderKey; username: string }[] | undefined;
  github: { organization: string; invites: boolean } | undefined;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const reauth = useReauth();
  const [linking, setLinking] = useState<ProviderKey | null>(null);
  const [error, setError] = useState("");

  async function link(provider: ProviderKey) {
    if (linking) return;
    setLinking(provider);
    setError("");
    try {
      const url = await reauth(() => startOAuth(provider, "link"));
      // The provider sends the browser back to the portal; reopen the guide here.
      rememberStep("linked");
      window.location.assign(url);
    } catch (failure) {
      forgetStep();
      setLinking(null);
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, `暫時無法前往 ${providerLabel[provider]}，請稍後再試。`));
    }
  }

  return (
    <>
      <StepHeading title="連結 GitHub 與 Discord" done={done} headingRef={headingRef}>
        <p>連結後，可以直接用這些帳號登入。</p>
      </StepHeading>
      {!providers || !linked ? (
        <Loading />
      ) : (
        <ul className="grid gap-5">
          {providers.map(({ provider, configured }) => {
            const identity = linked.find((item) => item.provider === provider);
            return (
              <li key={provider} className="flex items-start gap-4">
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-muted">
                  <ProviderIcon provider={provider} className="size-5" />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <p className="font-medium">{providerLabel[provider]}</p>
                  <p className="mt-0.5 text-[13.5px] text-muted-foreground">
                    {identity
                      ? `@${identity.username}`
                      : configured
                        ? "尚未連結"
                        : "伺服器尚未開放"}
                  </p>
                  {provider === "github" && github?.invites && (
                    <p className="mt-1.5 text-[13.5px] leading-6 text-pretty">
                      連結後會邀請你加入實驗室的 GitHub 組織{" "}
                      <a
                        href={`https://github.com/${github.organization}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-primary underline underline-offset-4"
                      >
                        {github.organization}
                      </a>
                      ，收到邀請後到 GitHub 接受。
                    </p>
                  )}
                </div>
                {identity ? (
                  <Check className="mt-3 size-5 shrink-0 text-success" aria-label="已連結" />
                ) : (
                  configured && (
                    <Button
                      variant="outline"
                      className="mt-1 rounded-full"
                      disabled={linking !== null}
                      onClick={() => void link(provider)}
                    >
                      {linking === provider && <Loader2 className="animate-spin" />}
                      連結
                    </Button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </>
  );
}

export function NasStep({
  nas,
  goTo,
  headingRef,
}: {
  nas: Nas | undefined;
  goTo: Navigate;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const account = nas?.account;
  return (
    <>
      <StepHeading title="NAS 帳號" done={account?.status === "ACTIVE"} headingRef={headingRef}>
        <p>實驗室的儲存空間。網頁版直接用 HsuLab 帳號登入。</p>
      </StepHeading>
      {!nas ? (
        <Loading />
      ) : !nas.configured ? (
        <p className="text-[15px]">NAS 帳號服務尚未啟用。</p>
      ) : !account ? (
        <p className="text-[15px]">還沒有 NAS 帳號，請管理員開通。</p>
      ) : (
        <>
          <p className="text-[12px] text-muted-foreground">NAS 帳號</p>
          <p className="mt-1 font-mono text-[18px] font-semibold [overflow-wrap:anywhere] select-all">
            {account.username}
          </p>
          {account.status !== "ACTIVE" && (
            <p className="mt-2 text-sm text-warning">帳號尚未啟用，請聯絡管理員。</p>
          )}
          <Button asChild size="lg" className="mt-5 rounded-full px-6">
            <a href={nas.dsmUrl} target="_blank" rel="noopener noreferrer">
              開啟 NAS
              <ArrowUpRight />
            </a>
          </Button>
          <h3 className="mt-9 text-[15px] font-semibold">SMB（選用）</h3>
          <p className="mt-1 text-[14px] leading-6 text-pretty text-muted-foreground">
            要在檔案總管或 Finder 掛載資料夾時使用。需連上實驗室網路或 VPN，並另設 SMB 密碼。
          </p>
          {nas.smbPath && (
            <p className="mt-3 font-mono text-[14px] [overflow-wrap:anywhere] select-all">
              {nas.smbPath}
            </p>
          )}
          <div className="mt-2 -ml-3">
            <PageLink path="/account/nas" goTo={goTo}>
              {account.passwordSetAt ? "SMB 密碼已設定 · 管理" : "設定 SMB 密碼"}
            </PageLink>
          </div>
        </>
      )}
    </>
  );
}

export function SsoStep({
  admin,
  goTo,
  headingRef,
}: {
  admin: boolean;
  goTo: Navigate;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <>
      <StepHeading title="單一登入" headingRef={headingRef}>
        <p>一個 HsuLab 帳號，登入實驗室的各項應用。</p>
        <p>
          支援 OIDC 或 SAML 的應用，都能設定成用 HsuLab 登入；架設新服務時，請優先使用。
          {admin ? "應用在「應用目錄」加入。" : "要接上新的應用，請聯絡管理員。"}
        </p>
      </StepHeading>
      <div className={cn("flex flex-wrap gap-2", !admin && "-ml-3")}>
        {admin ? (
          <>
            <Button asChild variant="outline" className="rounded-full">
              <a
                href="/admin/apps"
                onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  goTo("/admin/apps");
                }}
              >
                開啟應用目錄
              </a>
            </Button>
            <PageLink path="/apps" goTo={goTo}>
              應用列表
            </PageLink>
          </>
        ) : (
          <PageLink path="/apps" goTo={goTo}>
            看看應用列表
          </PageLink>
        )}
      </div>
    </>
  );
}

export function RoutesStep({
  admin,
  suffix,
  goTo,
  headingRef,
}: {
  admin: boolean;
  suffix: string | null | undefined;
  goTo: Navigate;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <>
      <StepHeading title="應用路由" headingRef={headingRef}>
        <p>
          把實驗室內部的服務發布成
          {suffix ? (
            <code className="mx-1 rounded-md bg-muted whitespace-nowrap px-1.5 py-0.5 font-mono text-[13.5px] text-foreground">
              名稱.{suffix}
            </code>
          ) : (
            "實驗室網域下的網址"
          )}
          ，並設定公開、需登入或限定角色。沒有內建登入的服務，也能在前面加上 HsuLab 登入。
        </p>
        <p>
          {admin
            ? "在側欄「實驗室服務」裡，和應用目錄放在一起。"
            : "需要發布服務時，請聯絡管理員。"}
        </p>
      </StepHeading>
      {admin && (
        <Button asChild variant="outline" className="rounded-full">
          <a
            href="/admin/routes"
            onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
              event.preventDefault();
              goTo("/admin/routes");
            }}
          >
            開啟應用路由
          </a>
        </Button>
      )}
    </>
  );
}
