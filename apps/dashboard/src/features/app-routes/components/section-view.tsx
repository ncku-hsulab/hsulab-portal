import { useState } from "react";
import { routeSuffixes } from "../client";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  updateAppRoute,
  type AppRoute,
  type AppRouteInput,
  type AppRoutesOverview,
} from "../client";
import type { RouteSection } from "../lib/sub-path";
import { sectionMeta, toInput, type Draft } from "./route-fields";
import { EditSheet } from "@/components/edit-sheet";
import { routeErrorMessage } from "./shared";

/** Changes Portal applies at once; everything else waits for the next publish. */
const immediate = new Set<keyof AppRouteInput>([
  "name",
  "accessRoles",
  "listed",
  "directoryRoles",
  "category",
]);

export const draftOf = (route: AppRoute): Draft => ({
  name: route.name,
  hostnameLabel: route.hostnameLabel,
  ingress: route.ingress,
  upstream: route.upstream,
  enabled: route.enabled,
  access: route.access,
  accessRoles: route.accessRoles,
  allowlistText: route.sourceAllowlist.join("\n"),
  listed: route.listed,
  directoryRoles: route.directoryRoles,
  category: route.category,
});

/** One setting of one route, edited in a sheet over the route page. */
export function SectionSheet({
  data,
  route: currentRoute,
  section,
  open,
  onOpenChange,
  reload,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  section: RouteSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reload: () => void;
}) {
  // Keep the original revision so background refresh cannot overwrite an in-progress edit.
  const [route] = useState(currentRoute);
  const meta = sectionMeta[section];
  const [draft, setDraft] = useState<Draft>(() => draftOf(route));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmPublic, setConfirmPublic] = useState(false);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const input = toInput(draft);
  const patch = Object.fromEntries(
    meta.keys.map((key) => [key, input[key]]),
  ) as Partial<AppRouteInput>;
  const original = toInput(draftOf(route));
  const changed = meta.keys.filter(
    (key) => JSON.stringify(input[key]) !== JSON.stringify(original[key]),
  );

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updateAppRoute(route.id, route.revision, patch);
      toast.success(
        changed.every((key) => immediate.has(key)) ? "已儲存，立即生效" : "已儲存，套用後生效",
      );
      reload();
      onOpenChange(false);
    } catch (failure) {
      setError(routeErrorMessage(failure, "暫時無法儲存。"));
    } finally {
      setBusy(false);
    }
  }

  const { Fields } = meta;
  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={onOpenChange}
        title={meta.title}
        info={meta.info}
        submitLabel="儲存"
        busy={busy}
        disabled={changed.length === 0}
        error={error}
        onSubmit={() => {
          // Opening an internal service to the whole internet is confirmed explicitly.
          if (draft.access === "PUBLIC" && route.access !== "PUBLIC") setConfirmPublic(true);
          else void save();
        }}
      >
        <Fields
          draft={draft}
          set={set}
          suffixes={routeSuffixes(data)}
          roles={data.roles}
          networks={data.networks}
          allowAnyUpstream={data.allowAnyUpstream}
          wanConfigured={data.wanConfigured}
          wanAddress={data.wanAddress}
          categories={data.categories}
        />
      </EditSheet>
      <ConfirmDialog
        open={confirmPublic}
        onOpenChange={setConfirmPublic}
        destructive
        busy={busy}
        title="改為公開？"
        description={`套用後任何人都能直接開啟 ${route.hostname}，不需登入。`}
        confirmLabel="改為公開"
        onConfirm={() => {
          setConfirmPublic(false);
          void save();
        }}
      />
    </>
  );
}
