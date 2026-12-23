import { Section } from "@ncku-hsulab/ui/list";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { Terminal } from "@/features/connect/lib/ui";
import { DocLink } from "@/features/docs/doc-link";
import { install, type Platform } from "./session";

const platforms = (["unix", "windows"] as const).map((value) => ({
  value,
  label: install[value].label,
}));

/** The step every way of using a computer starts with: the command that installs hsulab. */
export function InstallSection({
  step,
  where = "",
  platform,
  onPlatform,
}: {
  step: number;
  /** Which computer it is for, when the way's name does not say so. */
  where?: string;
  platform: Platform;
  onPlatform: (platform: Platform) => void;
}) {
  return (
    <Section
      caption={`${step} · 安裝 hsulab`}
      action={
        <Segmented
          size="sm"
          label="系統"
          value={platform}
          options={platforms}
          onChange={onPlatform}
        />
      }
      info={
        <>
          hsulab 是指令工具，之後的步驟都用它。找不到 hsulab 指令時，照安裝程式的提示設定
          PATH，或重新開啟終端機。 <DocLink topic="cli" variant="info" />
        </>
      }
      footer={`${where}已經安裝就跳過。`}
    >
      <Terminal lines={[install[platform].command]} copy={install[platform].command} />
    </Section>
  );
}
