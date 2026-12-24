import { UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { listLocalAccounts } from "../api/client";
import type { LocalAccount, MachineDetail } from "../api/types";
import { removalFailure, removalPreparer, runRemoval } from "../deletion/account-removal";
import { useConnect, useConnectRefresh } from "../lib/query";
import { bytesText } from "@/features/operations/status/model";
import { absoluteTime } from "../signing/describe";
import { SigningSheet } from "../signing/signing-sheet";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { PersonRows } from "./ssh-accounts";
import { sshPeople, type SshPerson } from "./ssh-people";

/** hsulabd creates accounts on Linux only (shared-server mode). */
export const isLinux = (machine: Pick<MachineDetail, "os">) =>
  /linux|ubuntu|debian|fedora|rocky|arch/i.test(machine.os ?? "");

/** The accounts hsulabd created here (`local-accounts`), Linux machines only. */
export function useLocalAccounts(machine: MachineDetail) {
  return useConnect(
    ["local-accounts", machine.id],
    (signal) => listLocalAccounts(machine.id, signal),
    { enabled: isLinux(machine) },
  );
}

/**
 * The accounts hsulabd created that no person row shows: their person has no access now, or the
 * account is no longer the one they log in as. Each appears once, here or in a person's row.
 */
export function orphanAccounts(
  created: readonly LocalAccount[],
  people: readonly SshPerson[],
): LocalAccount[] {
  return created.filter(
    (account) =>
      !people.some(
        (person) =>
          person.userId === account.createdForUserId && person.accounts.includes(account.username),
      ),
  );
}

/** The signed change that turns 自動建立帳號 on, keeping the groups already chosen. */
export const autoCreateOn = (machine: MachineDetail) =>
  ({
    kind: "set-shared-server",
    enabled: true,
    groups: machine.policy?.ssh.sharedServer.groups ?? [],
  }) as const;

/**
 * 自動建立帳號 (the switch of 登入帳號). Describes what happens, not the mode's name: hsulabd
 * creates an account only after the person confirms it in their browser (PROTOCOL 12.1a), in a
 * two-minute window, named like their HsuLab account and with a home directory. Off: nobody
 * without an account can log in.
 */
export function AutoCreateRow({
  machine,
  access,
  signer,
  reducer,
}: Pick<MachineProps, "machine" | "access"> & {
  signer: ReturnType<typeof usePolicySigner>;
  reducer: ReturnType<typeof useReductions>;
}) {
  if (!isLinux(machine))
    return <ValueRow icon={UsersRound} label="自動建立帳號" value="只支援 Linux" tone="muted" />;
  const shared = machine.policy?.ssh.sharedServer;
  const on = effectivePolicy(machine).sharedServer;
  const groups = shared?.groups ?? [];
  if (!access.can("reduce"))
    return <ValueRow icon={UsersRound} label="自動建立帳號" value={on ? "已開啟" : "已關閉"} />;
  return (
    <ToggleRow
      icon={UsersRound}
      label="自動建立帳號"
      info={`機器上沒有同名帳號的人登入時，要在 2 分鐘內到瀏覽器確認，hsulabd 才會建立帳號和家目錄${groups.length ? `，並加入群組 ${groups.join("、")}` : ""}。root 與系統帳號不會自動建立。`}
      detail={
        on
          ? "第一次登入時，由本人確認後建立"
          : !access.can("sign")
            ? "只有擁有者或簽署者可以開啟"
            : "沒有帳號的人無法登入"
      }
      checked={on}
      busy={reducer.busy("disable_shared_server")}
      disabled={!on && !access.can("sign")}
      onChange={(value) =>
        value
          ? signer.sign("開啟自動建立帳號", autoCreateOn(machine))
          : void reducer.reduce("disable_shared_server", "關閉自動建立帳號")
      }
    />
  );
}

/**
 * 自動建立的帳號, a page under SSH (its row shows when some accounts have no person row): the
 * accounts hsulabd created for people who no longer have access, with their home size, and
 * removal. A removal is signed (the data goes), as before.
 */
/**
 * 可登入的人 (a page under SSH): one list. People with access come first, then people without, then
 * the accounts hsulabd created for someone who no longer has access (greyed; removing one deletes
 * its home directory, so it is signed). The old 本機帳號 and 自動建立的帳號 addresses land here.
 */
export function PeoplePage({ machine, access, nav }: MachineProps) {
  const [created] = useLocalAccounts(machine);
  const [removing, setRemoving] = useState<LocalAccount | null>(null);
  const [signing, setSigning] = useState<LocalAccount | null>(null);
  const signer = usePolicySigner(machine);
  const effective = effectivePolicy(machine);
  const refresh = useConnectRefresh();
  const createdList = created.status === "ready" ? created.value : [];
  const orphans = orphanAccounts(createdList, sshPeople(machine, effective));

  useEffect(() => {
    if (!/\/accounts\/?$/.test(window.location.pathname)) return;
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname.replace(/\/accounts\/?$/, "/ssh/people"),
    );
  }, []);

  return (
    <>
      <MachineHeader title="可登入的人" />
      <Section
        footer={
          !effective.portalCert
            ? "HsuLab 帳號登入已關閉，沒有人能用憑證登入。"
            : orphans.length
              ? "灰色帳號由 hsulabd 建立，使用者已沒有存取權。"
              : undefined
        }
      >
        <PersonRows
          machine={machine}
          access={access}
          effective={effective}
          created={createdList}
          orphans={orphans}
          onOpen={(person) =>
            nav.go({ name: "machine", machine: machine.name, page: "person", cid: person.userId })
          }
          onRemoveOrphan={(account) => setRemoving(account)}
        />
      </Section>
      {removing && (
        <DeletionReview
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`刪除帳號 ${removing.username}？`}
          removed={[
            `帳號 ${removing.username}`,
            `家目錄 /home/${removing.username}${removing.homeBytes !== null ? `（${bytesText(removing.homeBytes)}）` : ""}`,
            ...(removing.groups.length ? [`群組 ${removing.groups.join("、")} 的成員資格`] : []),
          ]}
          kept={["對方的入口帳號，與其他機器上的帳號"]}
          hold={false}
          confirmLabel="繼續並簽署"
          onDelete={async () => {
            // Data is destroyed, so the last step is a signature (§1), not the hold.
            setSigning(removing);
            return true;
          }}
        />
      )}
      <SigningSheet
        open={signing !== null}
        onOpenChange={(open) => !open && setSigning(null)}
        title={signing ? `刪除 ${signing.username}` : ""}
        machine={machine.name}
        signLabel="簽署並刪除"
        link="刪除帳號"
        hero={{
          from: { kind: "machine", label: machine.name },
          to: { kind: "account", label: signing?.username ?? "" },
        }}
        prepare={() =>
          removalPreparer(machine, [signing!.username], (usernames) => ({
            sentence: [
              { text: `刪除 ${machine.name} 上的帳號 ` },
              { text: usernames.join("、"), strong: true },
              { text: " 與家目錄。" },
            ],
            rows: [
              { label: "帳號", value: usernames.join("、") },
              { label: "有效", value: "24 小時內，只能用一次" },
            ],
            also: [],
            risks: ["刪除後無法復原：家目錄裡的檔案會一起刪除。"],
            from: 0,
            to: 0,
          }))
        }
        submit={async (envelope) => {
          const outcome = await runRemoval(machine.id, envelope);
          const name = signing?.username ?? "帳號";
          if (outcome.state === "done") toast.success(`已刪除 ${name}`);
          else if (outcome.state === "queued")
            toast.success(`已簽署 · ${machine.name} 上線後刪除 ${name}`, {
              description: `${absoluteTime(outcome.expiresAt)} 前沒有連線就取消。`,
            });
          else toast.error(removalFailure(outcome.code));
        }}
        onDone={() => void refresh()}
      />
      {signer.sheet}
    </>
  );
}
