import { ArrowUpRight, LogOut } from "lucide-react";
import { useState } from "react";
import { NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Button } from "@ncku-hsulab/ui/button";
import { guestApi, type GuestMe } from "./client";
import { GuestShell, StepHeading, TextAction } from "./guest-shell";
import { dateIn, useLang, words } from "./i18n";
import { DelayedSpinner, useDelayedPending } from "@ncku-hsulab/ui/loading";

/**
 * What an external person sees on Portal: who they are, the apps they may open, and 登出 (which
 * ends every app at once). Never the dashboard.
 */
export function GuestHome({ me, onSignedOut }: { me: GuestMe; onSignedOut: () => void }) {
  const { lang, toggle } = useLang();
  const t = words[lang];
  const [busy, setBusy] = useState(false);
  const slow = useDelayedPending(busy);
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
      <Section caption={t.apps} className="mt-8 mb-0">
        {me.apps.length ? (
          me.apps.map((app) => (
            <NavigationRow
              key={app.url}
              href={app.url}
              // Another app's own address: a full page load, never the in-app router.
              onNavigate={() => window.location.assign(app.url)}
              title={app.name}
              subtitle={app.expiresAt ? t.accessUntil(dateIn(lang, app.expiresAt)) : undefined}
              chevron={false}
              trailing={
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              }
            />
          ))
        ) : (
          <ValueRow label={t.noApps} disabled />
        )}
      </Section>
      <Button
        variant="outline"
        disabled={slow}
        aria-disabled={busy || undefined}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          await guestApi.signOut();
          setBusy(false);
          onSignedOut();
        }}
        className="mt-8 h-12 w-full rounded-2xl text-[15px]"
      >
        <DelayedSpinner pending={busy} fallback={<LogOut />} />
        {t.signOut}
      </Button>
      <p className="mt-2 text-xs text-muted-foreground">{t.signOutHint}</p>
      <div className="mt-6 text-center">
        <TextAction onClick={onSignedOut}>{t.memberSignIn}</TextAction>
      </div>
    </GuestShell>
  );
}
