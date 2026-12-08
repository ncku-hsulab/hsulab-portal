import { useState } from "react";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { FieldRow, insetControl, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { Building2, UserRound } from "lucide-react";
import { proposeAuthority, submitAuthority, type ProposeAuthority } from "../api/authority";
import { searchPeople } from "../api/client";
import type { AuthorityChange } from "../api/types";
import { useConnect, useConnectRefresh } from "../lib/query";
import { SigningSheet } from "../signing/signing-sheet";
import { MachineHeader, type MachineProps } from "../machines/machine-screen";
import { handoverFailure } from "./document";
import { completePreparer } from "./prepare";

type Target = "user" | "lab";
type Previous = "keep" | "remove";

const previousOptions = [
  { value: "keep" as const, label: "保留為成員", hint: "保留目前的存取與 SSH 帳號" },
  { value: "remove" as const, label: "移除存取", hint: "取消所有分享與 SSH 帳號" },
];

/**
 * 移交這台機器 (PROTOCOL.md 12.1b): pick the new owner (the lab, or a member by username), what
 * happens to the old owner, then 送出. A member must accept first; a lab takes the signature now.
 * The machine's own page shows the change while it is open (handover-status.tsx).
 */
export function HandoverPage({ machine, nav, reload }: MachineProps) {
  const refresh = useConnectRefresh();
  // A lab machine can only go to a member; it has no owner to keep or remove.
  const fromLab = machine.kind === "LAB";
  const [target, setTarget] = useState<Target>("user");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<{ id: string; username: string; name: string } | null>(null);
  const [previous, setPrevious] = useState<Previous>("keep");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A lab proposal is ready to sign at once: the ceremony opens with the server's version.
  const [signing, setSigning] = useState<AuthorityChange | null>(null);
  const trimmed = query.trim();
  const [people] = useConnect(
    ["handover-people", trimmed],
    (signal) => searchPeople(trimmed, signal),
    { enabled: target === "user" && trimmed.length > 0 },
  );
  const found = people.status === "ready" ? people.value.people : [];
  const ready = target === "lab" || picked !== null;

  const back = <MachineHeader machine={machine} nav={nav} title="移交這台機器" />;

  async function propose() {
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    const body: ProposeAuthority = {
      target: target === "lab" ? { type: "lab" } : { type: "user", userId: picked?.id ?? "" },
      previousOwner: previous,
    };
    try {
      const change = await proposeAuthority(machine.id, body);
      refresh();
      if (change.status === "PENDING_SIGNATURE") setSigning(change);
      else nav.replace({ name: "machine", machine: machine.name, page: "overview" });
    } catch (failure) {
      setError(handoverFailure(failure, "暫時無法送出移交，沒有任何變更。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {back}
      {!fromLab && (
        <Section
          caption="移交給"
          footer={
            target === "lab"
              ? "成為實驗室機器，由目前的管理員共同管理。"
              : "對方接受後，你再用 Passkey 完成移交。"
          }
        >
          <ChoiceRows
            name="handover-target"
            value={target}
            onChange={(next) => {
              setTarget(next);
              setError("");
            }}
            options={[
              { value: "user", label: "成員", hint: "交給一位成員", icon: UserRound },
              ...(fromLab
                ? []
                : [
                    {
                      value: "lab" as const,
                      label: "實驗室",
                      hint: "成為實驗室機器",
                      icon: Building2,
                    },
                  ]),
            ]}
          />
        </Section>
      )}

      {target === "user" && (
        <Section
          caption={fromLab ? "移交給成員" : "成員"}
          info="用帳號或名字搜尋。"
          footer={fromLab ? "對方接受後，由一位管理員用 Passkey 完成移交。" : undefined}
        >
          <FieldRow id="handover-search" label="搜尋">
            <input
              id="handover-search"
              className={insetControl}
              placeholder="帳號或名字"
              autoComplete="off"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPicked(null);
              }}
            />
          </FieldRow>
          {trimmed.length > 0 && people.status === "ready" && found.length === 0 && (
            <ValueRow label="找不到符合的成員" value="" />
          )}
          {found.length > 0 && (
            <ChoiceRows
              name="handover-person"
              value={picked?.id ?? ""}
              onChange={(id) => setPicked(found.find((person) => person.id === id) ?? null)}
              options={found.map((person) => ({
                value: person.id,
                label: person.name,
                hint: `@${person.username}`,
              }))}
            />
          )}
        </Section>
      )}

      {!fromLab && (
        <Section
          caption="原擁有者"
          footer={
            previous === "keep"
              ? "原擁有者仍能用它，權限與 SSH 帳號不變。"
              : "原擁有者的所有分享與 SSH 帳號會被移除。"
          }
        >
          <ChoiceRows
            name="handover-previous"
            value={previous}
            onChange={setPrevious}
            options={previousOptions}
          />
        </Section>
      )}

      {error && <Notice tone="error">{error}</Notice>}
      <Section>
        <RowButton onClick={propose} disabled={!ready || busy} busy={busy} label="送出移交">
          送出移交
        </RowButton>
      </Section>

      <SigningSheet
        open={signing !== null}
        onOpenChange={(open) => !open && setSigning(null)}
        title="完成移交"
        machine={machine.name}
        link="設定"
        doneTitle="已移交給實驗室"
        prepare={() => completePreparer(machine.name, signing!)}
        submit={(envelope) => submitAuthority(machine.id, signing!.id, envelope)}
        onDone={() => {
          reload();
          refresh();
          nav.replace({ name: "machine", machine: machine.name, page: "overview" });
        }}
      />
    </>
  );
}
