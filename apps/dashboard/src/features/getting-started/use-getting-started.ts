import { getIdentities, getMfaStatus, getOAuthProviders, getPasskeys } from "@/api/client";
import { useSigningState } from "@/features/connect/signing-devices/signers";
import { useDeviceSetup } from "@/features/device-setup/use-device-setup";
import { useResource } from "@/hooks/use-resource";
import { planItems, progressOf, type Facts } from "./model";
import { useGettingStartedStore } from "./store";

/** Everything 開始使用, its home card and the account menu need: the same reads the pages use. */
export function useGettingStarted() {
  const store = useGettingStartedStore();
  const device = useDeviceSetup();
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [mfa, reloadMfa] = useResource(getMfaStatus, ["account", "mfa"]);
  const [identities, reloadIdentities] = useResource(getIdentities, ["account", "identities"]);
  const [providers] = useResource(getOAuthProviders, ["oauth-providers"]);
  const signing = useSigningState();
  const facts: Facts = {
    passkeys: passkeys.status === "ready" ? passkeys.value.length : undefined,
    // Null until Connect answers or for people who never sign: the item is left out then.
    signing,
    mfa:
      mfa.status === "ready"
        ? { available: mfa.value.available, enabled: mfa.value.totpEnabled }
        : mfa.status === "error"
          ? { available: false, enabled: false }
          : undefined,
    linked:
      providers.status === "ready" && identities.status === "ready"
        ? {
            offered: providers.value.filter((provider) => provider.configured).length,
            linked: identities.value.length,
          }
        : providers.status === "error" || identities.status === "error"
          ? { offered: 0, linked: 0 }
          : undefined,
    inApp: device.install === "open-in-browser",
    install: device.install,
    push: device.push,
  };
  // A read that failed leaves its item out rather than holding the screen back.
  if (passkeys.status === "error") facts.passkeys = 1;
  const items = planItems(facts);
  // GitHub / Discord this portal offers that this account has not linked yet.
  const unlinked =
    providers.status === "ready" && identities.status === "ready"
      ? providers.value
          .filter((provider) => provider.configured)
          .map((provider) => provider.provider)
          .filter((provider) => !identities.value.some((item) => item.provider === provider))
      : [];
  return {
    items,
    unlinked,
    progress: progressOf(items),
    device,
    memory: store.memory,
    open: store.open,
    reload: {
      passkeys: reloadPasskeys,
      mfa: reloadMfa,
      identities: reloadIdentities,
      devices: device.reloadDevices,
    },
  };
}

export type GettingStarted = ReturnType<typeof useGettingStarted>;
