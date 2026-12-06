import { KeyRound, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { getDeviceChain, pinPortalKeys } from "../api/client";
import type { Machine } from "../api/types";
import type { Viewer } from "../connect-page";
import { useConnectRefresh } from "../lib/query";
import { chainPasskeys, ownerChainProof } from "../signing/ceremony";
import { digestWords } from "../signing/fingerprint";
import { sessionFor } from "../session/daemon-gate";
import { portalKeyPinDocument, signingInput } from "../signing/document";
import { SigningSheet } from "../signing/signing-sheet";

/**
 * Emergency Portal key re-pin (PROTOCOL.md 12.1, "Portal stream-key rotation"). After an
 * emergency rotation the old Portal stream keys are gone without an endorsement, so daemons stop
 * trusting Portal's directory and fail closed on role and admin decisions (owner and user grants
 * keep working). A signer signs one `hsulab.portal-key-pin/1` with a Passkey; the same envelope is
 * sent to each of their affected machines, and daemons accept it from any pinned signer.
 */

/**
 * Machines whose daemon reported it no longer trusts Portal's signing kid
 * (`needsPortalKeyRepin`, from its `directory_status`) and that this person may sign for.
 */
export function needsPin(machines: Machine[], viewer: Viewer): Machine[] {
  return machines.filter(
    (machine) =>
      machine.needsPortalKeyRepin === true &&
      (machine.canSign ?? (machine.mine || (machine.kind === "LAB" && viewer.isAdmin))),
  );
}

/** The current Portal stream keys (P2, public, same origin). Pinned exactly: 1–16 kids. */
export async function portalStreamKids(): Promise<string[]> {
  const { keys } = parseAs(schemas.ConnectJwkSet)(await request("/connect-bridge/stream-keys"));
  return keys.map((key) => key.kid);
}

const hexBytes = (kid: string) =>
  Uint8Array.from(kid.replace(/^sha256:/, "").match(/../g) ?? [], (byte) => parseInt(byte, 16));

/** A kid as six words (its digits are already a SHA-256), so it can be read out loud. */
export const kidWords = (kid: string) => digestWords(hexBytes(kid)).join(" ");

export function PortalKeyPinBanner({
  machines,
  className,
}: {
  machines: Machine[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const refresh = useConnectRefresh();
  if (machines.length === 0) return null;
  const names = machines.map((machine) => machine.name);
  return (
    <>
      {/* The text takes the full width; the action is its own row below it (375 px). */}
      <Section label="入口金鑰" className={className}>
        <ValueRow
          icon={TriangleAlert}
          label={`入口換了金鑰，${names.length === 1 ? names[0] : `${names.length} 台機器`}需要你用 Passkey 確認一次。`}
        />
        <ActionRow icon={KeyRound} label="確認入口金鑰" onClick={() => setOpen(true)} />
      </Section>
      <SigningSheet
        open={open}
        onOpenChange={setOpen}
        title="確認入口金鑰"
        description="只有在入口管理員通知你緊急更換金鑰時才確認。"
        machine={names.join("、")}
        signLabel="簽署並套用"
        link="入口金鑰"
        prepare={() => async () => {
          const [kids, chain] = await Promise.all([portalStreamKids(), getDeviceChain()]);
          const document = portalKeyPinDocument(kids);
          const [input, passkeys, chains] = await Promise.all([
            signingInput(document),
            chainPasskeys(chain.keys),
            ownerChainProof(chain),
          ]);
          const pinned = (document.kids as string[]) ?? [];
          return {
            input,
            chain: passkeys,
            chains,
            // Pinning Portal's SSH keys grants SSH through Portal: high-risk (PROTOCOL.md 12.3).
            session: await sessionFor(
              machines.map((machine) => machine.id),
              { highRisk: true },
            ),
            documentKind: "portal-key-pin",
            review: {
              sentence: [
                { text: "從現在起，" },
                {
                  text: `${names.join("、")} 只信任入口的這 ${pinned.length} 把金鑰`,
                  strong: true,
                },
                { text: "。" },
              ],
              rows: [
                { label: "機器", value: names.join("、") },
                ...pinned.map((kid, index) => ({
                  label: `金鑰 ${index + 1}`,
                  value: kidWords(kid),
                })),
              ],
              also: [],
              risks: [
                "如果你沒有收到入口緊急更換金鑰的通知，先不要簽署，並聯絡管理員：信任錯的金鑰，入口的角色資料就可能被冒用。",
              ],
              from: 0,
              to: 0,
            },
          };
        }}
        submit={async (envelope) => {
          const results = await Promise.allSettled(
            machines.map((machine) => pinPortalKeys(machine.id, envelope)),
          );
          const failed = machines.filter((_, index) => results[index]!.status === "rejected");
          const offline = results.filter(
            (result) => result.status === "fulfilled" && !result.value.online,
          ).length;
          if (failed.length === machines.length) throw (results[0] as PromiseRejectedResult).reason;
          if (failed.length)
            toast.warning(
              `${failed.map((machine) => machine.name).join("、")} 沒有套用，請再試一次。`,
            );
          else
            toast.success(
              offline
                ? `已確認 · ${machines.length - offline} 台已套用，${offline} 台離線，上線後套用`
                : `已確認 · ${machines.length} 台機器已套用`,
            );
        }}
        onDone={() => void refresh()}
      />
    </>
  );
}
