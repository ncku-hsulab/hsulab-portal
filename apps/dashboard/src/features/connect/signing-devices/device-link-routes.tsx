import { useEffect } from "react";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { DeviceLinkByKey, DeviceLinkPage } from "./device-link-page";

type LinkView =
  | { name: "link"; code: string }
  | { name: "link-key"; key: string }
  | { name: "none" };

const BASE = "/security/devices";
const KEY_ID = /^sha256:[0-9a-f]{64}$/;

/** `/security/devices/link/<code>` and `/security/devices/link?key=<keyId>`. Pure, for tests. */
export function parseLinkView(pathname: string, search: string): LinkView {
  const match = pathname.match(/^\/security\/devices\/link\/([A-Za-z0-9-]{1,16})\/?$/);
  if (match) return { name: "link", code: match[1]! };
  const key = new URLSearchParams(search).get("key") ?? "";
  if (/^\/security\/devices\/link\/?$/.test(pathname) && KEY_ID.test(key))
    return { name: "link-key", key };
  return { name: "none" };
}

const linkPath = (view: LinkView) =>
  view.name === "link"
    ? `${BASE}/link/${view.code}`
    : view.name === "link-key"
      ? `${BASE}/link?key=${encodeURIComponent(view.key)}`
      : "/security/sessions";

/** The current address's view; module-level, so useNestedPages keeps one listener. */
const parseLink = (pathname: string) => parseLinkView(pathname, window.location.search);

/**
 * 核准新電腦, a full-screen ceremony with no list of its own: `hsulab device link` opens the code
 * page (PK-1), and the tab that approved a CLI sign-in goes on to `?key=` (signing UX, 2026-12-03).
 * Leaving it shows 登入裝置, where the computers that can sign are listed.
 */
export function DeviceLinkRoutes() {
  const navigate = useNavigate();
  const { view, replace } = useNestedPages(parseLink, linkPath);
  const leave = () => navigate("/security/sessions");
  const none = view.name === "none";
  // /security/devices on its own has nothing to show: 登入裝置 lists the computers.
  useEffect(() => {
    if (none) navigate("/security/sessions");
  }, [none, navigate]);
  if (view.name === "none") return null;
  return (
    <ViewTransition viewKey={linkPath(view)} depth={1}>
      {view.name === "link" ? (
        <DeviceLinkPage code={view.code} onBack={leave} />
      ) : (
        <DeviceLinkByKey
          keyId={view.key}
          onFound={(code) => replace({ name: "link", code })}
          onBack={leave}
        />
      )}
    </ViewTransition>
  );
}
