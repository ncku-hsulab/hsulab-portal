import { useEffect, useState } from "react";
import { ActionRow, Footnote, Section, ValueRow } from "@ncku-hsulab/ui/list";
import type { MachineDetail, MachineKind } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { Words } from "../lib/ui";

/*
 * The two word checks of 加入機器. First the person checks the machine (機器的 6 個字, before
 * signing); then the machine checks the person (你的 6 個字): the terminal asks, and the machine
 * accepts the signature only after 「y」. Until then it has not joined.
 */

/** Whether the machine has ever come online: hsulabd connects only once the terminal said y. */
export const hasReported = (machine: Pick<MachineDetail, "online" | "lastOnlineAt">) =>
  machine.online || machine.lastOnlineAt !== null;

/** What the second check's words are called: a lab machine answers to every administrator. */
export const ownerWordsName = (kind: MachineKind) =>
  kind === "LAB" ? "管理員的 6 個字" : "你的 6 個字";

/** Six words with their name under them, and why they are compared behind its ⓘ. */
export function NamedWords({ name, info, words }: { name: string; info: string; words: string[] }) {
  return (
    <div className="grid justify-items-center gap-3 justify-self-center">
      <Words words={words} label={name} />
      <Footnote info={info} infoLabel={name}>
        {name}
      </Footnote>
    </div>
  );
}

export const OwnerWords = ({ kind, words }: { kind: MachineKind; words: string[] }) => (
  <NamedWords
    name={ownerWordsName(kind)}
    info={`第一次確認是這台機器，這次讓機器確認是${kind === "LAB" ? "實驗室的管理員" : "你"}。`}
    words={words}
  />
);

/*
 * The words stay in this browser until the machine reports, so leaving the ceremony does not lose
 * them. They are the ones checked there; read again from Connect they would prove nothing.
 */
const key = (machineId: string) => `hsulab.connect.join-words.${machineId}`;

export function keepWords(machineId: string, words: string[]) {
  try {
    localStorage.setItem(key(machineId), words.join(" "));
  } catch {
    // Storage blocked: the machine's page then only says how to start over.
  }
}
function keptWords(machineId: string): string[] | null {
  try {
    const words = localStorage.getItem(key(machineId))?.split(" ");
    return words?.length === 6 ? words : null;
  } catch {
    return null;
  }
}
export function dropWords(machineId: string) {
  try {
    localStorage.removeItem(key(machineId));
  } catch {
    // Nothing was kept.
  }
}

/**
 * Until the machine first reports: finish in its terminal, or start over. On its 概覽, and in a flow
 * that waits for it (without `nav`: the flow keeps its place).
 */
export function JoinPending({
  machine,
  nav,
}: {
  machine: Pick<MachineDetail, "id" | "name" | "kind" | "online" | "lastOnlineAt">;
  nav?: ConnectNav;
}) {
  const [words] = useState(() => keptWords(machine.id));
  const joined = hasReported(machine);
  useEffect(() => {
    if (joined) dropWords(machine.id);
  }, [joined, machine.id]);
  if (joined) return null;
  return (
    <Section caption="等待加入">
      {words ? (
        <>
          <ValueRow label="回到終端機完成" detail="終端機顯示同樣的 6 個字時，輸入 y" />
          <li className="grid px-4 py-5">
            <OwnerWords kind={machine.kind} words={words} />
          </li>
        </>
      ) : (
        <ValueRow label="回到終端機完成" detail={`還沒收到 ${machine.name} 的回報`} />
      )}
      {nav && (
        <ActionRow
          label="重新加入"
          detail="終端機已關閉時，先在設定移除這台機器"
          onClick={() => nav.go({ name: "machine", machine: machine.name, page: "settings" })}
        />
      )}
    </Section>
  );
}
