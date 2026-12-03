import { ArrowUpRight, Loader2, LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { guestApi, type GuestMe } from "./client";
import { GuestShell, StepHeading, TextAction } from "./guest-shell";
import { dateIn, useLang, words } from "./i18n";

/**
 * What an external person sees on Portal: who they are, the apps they may open, and 登出 (which
 * ends every app at once). Never the dashboard.
 */
export function GuestHome({ me, onSignedOut }: { me: GuestMe; onSignedOut: () => void }) {
  const { lang, toggle } = useLang();
  const t = words[lang];
  const [busy, setBusy] = useState(false);
  return (
    <GuestShell step="me" lang={lang} t={t} onLang={toggle}>
      <StepHeading
        title={me.name ?? me.email}
        line={[
          me.name ? me.email : null,
          me.persistent ? t.until(dateIn(lang, me.expiresAt)) : t.sessionOnly,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <section aria-label={t.apps} className="mt-8">
        <h2 className="mb-2 text-xs font-medium text-muted-foreground">{t.apps}</h2>
        {me.apps.length ? (
          <ul className="overflow-hidden rounded-2xl bg-card">
            {me.apps.map((app) => (
              <li key={app.url} className="[&+&]:border-t [&+&]:border-border/80">
                <a
                  href={app.url}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/70 focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px]">{app.name}</span>
                    {app.expiresAt && (
                      <span className="block text-[13px] text-muted-foreground">
                        {t.accessUntil(dateIn(lang, app.expiresAt))}
                      </span>
                    )}
                  </span>
                  <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t.noApps}</p>
        )}
      </section>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await guestApi.signOut();
          setBusy(false);
          onSignedOut();
        }}
        className="mt-8 h-12 w-full rounded-2xl text-[15px]"
      >
        {busy ? <Loader2 className="animate-spin" /> : <LogOut />}
        {t.signOut}
      </Button>
      <p className="mt-2 text-xs text-muted-foreground">{t.signOutHint}</p>
      <div className="mt-6 text-center">
        <TextAction onClick={onSignedOut}>{t.memberSignIn}</TextAction>
      </div>
    </GuestShell>
  );
}
