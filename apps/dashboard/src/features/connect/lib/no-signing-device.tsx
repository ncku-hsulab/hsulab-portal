import { CopyButton } from "@/features/nas/copy-button";
import { code } from "./ui";

/** Where anyone turns signing on on the web (帳號安全 › Passkey). */
export const signingDevicesUrl = () => new URL("/security/passkeys", window.location.origin).href;

/**
 * Someone picked has no signing device yet, so nothing can be granted to them. Not a dead end:
 * they can make one on the web or with the CLI, and the link is right here to send them.
 */
export function NoSigningDevice({ name, after }: { name: string; after: string }) {
  const url = signingDevicesUrl();
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-muted/60 px-3.5 py-3 text-[13.5px] text-pretty">
      <p>
        {name} 還沒開啟簽署，請對方在 Passkey 頁開啟，或執行{" "}
        <code className={code}>hsulab auth login</code>。{after}
      </p>
      <div className="flex min-h-10 items-center gap-1 rounded-lg bg-background pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{url}</span>
        <CopyButton value={url} label="Passkey 頁面連結" />
      </div>
      <p className="text-muted-foreground">把連結傳給對方，建立後就能直接分享。</p>
    </div>
  );
}
