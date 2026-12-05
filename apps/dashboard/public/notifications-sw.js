/*
 * The dashboard's service worker: Web Push only. It has no fetch handler, so it never sits
 * between the browser and the portal (sign-in, SSO and API requests are untouched).
 *
 * - push: shows the notification; its data keeps the deep link and, for action buttons,
 *   the one-time token. A sign-in approval request is also handed to open windows, and its
 *   closing push replaces the request's notification and closes it.
 * - notificationclick on the body: focus an open dashboard window and send it to the link,
 *   or open a new one.
 * - notificationclick on a button: POST /api/v1/notifications/act { token, action } without
 *   cookies; on success a short result notification replaces it, otherwise the link opens so
 *   it can be handled by hand.
 * - `open` buttons open the link. `forward` buttons (HsuLab Connect's 拒絕) POST their one-time
 *   token in the body to one allowlisted Connect endpoint, cross-origin, without cookies or
 *   referrer; anything else, or a failure, opens the link instead.
 */

const FALLBACK = "/apps";
const ICON = "/app/icon-192.png";

/** Only paths on this origin; anything else opens the app's start page. */
function safePath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//"))
    return FALLBACK;
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

/** The only cross-origin target a forwarded button may post to: deny one access request. */
const FORWARD_TARGET =
  /^https:\/\/connect\.hsulab\.net\/api\/v1\/requests\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/deny$/;

function forwardEntries(payload, actions) {
  if (!Array.isArray(payload.forward)) return {};
  const entries = {};
  for (const item of payload.forward.slice(0, 2))
    if (
      item &&
      typeof item.action === "string" &&
      actions.some((button) => button.action === item.action && button.kind === "forward") &&
      typeof item.url === "string" &&
      FORWARD_TARGET.test(item.url) &&
      typeof item.token === "string" &&
      item.token.length <= 2048
    )
      entries[item.action] = {
        url: item.url,
        token: item.token,
        done: typeof item.done === "string" ? item.done.slice(0, 40) : "完成",
      };
  return entries;
}

const text = (value, fallback, max) =>
  typeof value === "string" && value.trim() ? value.slice(0, max) : fallback;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const actions = Array.isArray(payload.actions)
    ? payload.actions
        .filter(
          (item) =>
            item &&
            typeof item.action === "string" &&
            /^[a-z_]{1,40}$/.test(item.action) &&
            typeof item.title === "string",
        )
        .slice(0, 2)
        .map((item) => ({
          action: item.action,
          title: item.title.slice(0, 40),
          kind: item.kind === "open" || item.kind === "forward" ? item.kind : "portal",
        }))
    : [];
  const token =
    typeof payload.token === "string" && actions.some((item) => item.kind === "portal")
      ? payload.token
      : null;
  // 用其他裝置核准登入: open windows show the request at once; a closing push replaces the
  // request's notification (same tag; Safari requires every push to show one) and closes it.
  const signIn =
    (payload.kind === "sign_in_request" || payload.kind === "sign_in_closed") &&
    typeof payload.requestId === "string" &&
    /^[0-9a-f-]{36}$/.test(payload.requestId)
      ? { kind: payload.kind, id: payload.requestId }
      : null;
  if (signIn) {
    event.waitUntil(
      self.clients
        .matchAll({ type: "window" })
        .then((windows) =>
          windows.forEach((client) =>
            client.postMessage({
              type:
                signIn.kind === "sign_in_request"
                  ? "hsulab:sign-in-request"
                  : "hsulab:sign-in-closed",
              id: signIn.id,
            }),
          ),
        )
        .catch(() => undefined),
    );
  }
  if (signIn?.kind === "sign_in_closed") {
    const tag = `sign-in:${signIn.id}`;
    event.waitUntil(
      self.registration
        .showNotification(text(payload.title, "已在其他裝置處理", 120), {
          tag,
          icon: ICON,
          badge: ICON,
          lang: "zh-Hant",
          silent: true,
          data: { url: FALLBACK },
        })
        .then(() => self.registration.getNotifications({ tag }))
        .then((shown) => shown.forEach((notification) => notification.close()))
        .catch(() => undefined),
    );
    return;
  }
  const forward = forwardEntries(payload, actions);
  // A button shows only when it can work: Portal's with its token, forwards with their entry.
  const shown = actions.filter((item) =>
    item.kind === "open"
      ? true
      : item.kind === "forward"
        ? Boolean(forward[item.action])
        : Boolean(token),
  );
  event.waitUntil(
    // Open dashboard windows refresh their unread badge.
    self.clients
      .matchAll({ type: "window" })
      .then((windows) =>
        windows.forEach((client) => client.postMessage({ type: "hsulab:notified" })),
      )
      .catch(() => undefined),
  );
  event.waitUntil(
    self.registration.showNotification(text(payload.title, "單一入口", 120), {
      body: text(payload.body, "", 400),
      tag: text(payload.tag, undefined, 200),
      icon: ICON,
      badge: ICON,
      lang: "zh-Hant",
      actions: shown.map((item) => ({ action: item.action, title: item.title })),
      data: {
        url: safePath(payload.url),
        token,
        actions: token
          ? shown.filter((item) => item.kind === "portal").map((item) => item.action)
          : [],
        forward,
      },
    }),
  );
});

async function openPage(path) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
  // Portal serves /device itself (the CLI sign-in's confirmation): load it, never route in the app.
  if (open && /^\/device(?:[/?]|$)/.test(path)) {
    await open.focus();
    await open.navigate(path);
    return;
  }
  if (open) {
    // The app moves there without a reload; a page that does not answer still gets focus.
    open.postMessage({ type: "hsulab:navigate", url: path });
    await open.focus();
    return;
  }
  await self.clients.openWindow(path);
}

async function act(data, action, original) {
  let result = null;
  try {
    const response = await fetch("/api/v1/notifications/act", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: data.token, action }),
    });
    result = await response.json().catch(() => null);
  } catch {
    result = null;
  }
  if (result && result.ok === true) {
    await self.registration.showNotification(text(result.title, "完成", 120), {
      body: original.title,
      tag: original.tag || undefined,
      icon: ICON,
      badge: ICON,
      lang: "zh-Hant",
      data: { url: safePath(result.url ?? data.url), token: null, actions: [], forward: {} },
    });
    return;
  }
  await openPage(safePath(result?.url ?? data.url));
}

/** Posts a forwarded token to its allowlisted endpoint; on failure the page opens instead. */
async function forwardAct(data, entry, original) {
  let ok = false;
  if (FORWARD_TARGET.test(entry.url))
    try {
      const response = await fetch(entry.url, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ actionToken: entry.token }),
      });
      ok = response.ok;
    } catch {
      ok = false;
    }
  if (ok) {
    await self.registration.showNotification(entry.done, {
      body: original.title,
      tag: original.tag || undefined,
      icon: ICON,
      badge: ICON,
      lang: "zh-Hant",
      data: { url: safePath(data.url), token: null, actions: [], forward: {} },
    });
    return;
  }
  await openPage(safePath(data.url));
}

self.addEventListener("notificationclick", (event) => {
  const notification = event.notification;
  const data = notification.data ?? {};
  notification.close();
  const forward = event.action && data.forward ? data.forward[event.action] : undefined;
  if (
    event.action &&
    data.token &&
    Array.isArray(data.actions) &&
    data.actions.includes(event.action)
  )
    event.waitUntil(act(data, event.action, notification));
  else if (forward) event.waitUntil(forwardAct(data, forward, notification));
  else event.waitUntil(openPage(safePath(data.url)));
});
