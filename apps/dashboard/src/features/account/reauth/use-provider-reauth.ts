import { getReauthStatus, startOAuth } from "@/api/client";
import type { ProviderKey } from "@/api/contract";
import { BLOCKED_TEXT, useProviderHop } from "@/features/auth/lib/use-provider-hop";
import { UserFacingError } from "@/lib/errors";

/**
 * Verifies this session with a linked GitHub / Discord account. In an installed Chromium app the
 * provider opens in its own window and this resolves with the account once it is verified. Elsewhere
 * the page leaves for the provider and comes back to `returnPath`, so it never resolves.
 */
export function useProviderReauth() {
  const hop = useProviderHop();
  return async (provider: ProviderKey, returnPath: string) => {
    await new Promise<void>((resolve, reject) => {
      hop((popup) => startOAuth(provider, "reauth", returnPath, popup), {
        onResult: (result) =>
          result?.kind === "error" ? reject(new UserFacingError(result.message)) : resolve(),
        onIdle: () => reject(new UserFacingError("驗證沒有完成，請再試一次。")),
      }).then((outcome) => {
        if (outcome === "blocked") reject(new UserFacingError(BLOCKED_TEXT));
      }, reject);
    });
    const status = await getReauthStatus();
    if (!status.strong || !status.recentUntil)
      throw new UserFacingError("驗證沒有完成，請再試一次。");
  };
}
