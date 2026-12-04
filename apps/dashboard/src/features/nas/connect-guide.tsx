import { useState, type ReactNode } from "react";
import { CopyRow, Section } from "@/components/list";
import { Segmented } from "@/components/segmented";
import {
  connectHint,
  connectSteps,
  desktopOsLabels,
  parseSmbPath,
  visitorDesktopOs,
  type DesktopOs,
} from "./smb";

const systems = Object.keys(desktopOsLabels) as DesktopOs[];
const options = systems.map((system) => ({ value: system, label: desktopOsLabels[system] }));

/**
 * The SMB address for the visitor's system, with a segmented control for the others at the
 * group's caption. `children` are rows that apply to every system, placed in the same group.
 */
export function ConnectGuide({
  smbPath,
  username,
  initialOs,
  caption,
  info,
  children,
}: {
  smbPath: string;
  username: string;
  initialOs?: DesktopOs;
  /** The group's caption (「在電腦上掛載」) and its ⓘ. */
  caption?: string;
  info?: ReactNode;
  children?: ReactNode;
}) {
  const [os, setOs] = useState<DesktopOs>(() => initialOs ?? visitorDesktopOs());
  const target = parseSmbPath(smbPath);
  const steps = target
    ? connectSteps(os, target, username)
    : [{ label: "網路位置", value: smbPath }];
  const section = (rows: ReactNode) => {
    const action = (
      <Segmented kind="tabs" label="電腦的作業系統" value={os} options={options} onChange={setOs} />
    );
    return caption ? (
      <Section caption={caption} info={info} action={action} footer={connectHint[os]}>
        {rows}
      </Section>
    ) : (
      <Section label="連線方式" action={action} footer={connectHint[os]}>
        {rows}
      </Section>
    );
  };
  return (
    <div data-tour="nas-connect">
      {section(
        <>
          {steps.map((step) => (
            <CopyRow
              key={step.label}
              label={step.label}
              value={step.value}
              display={<span className="whitespace-pre-wrap">{step.value}</span>}
            />
          ))}
          <CopyRow label="使用者名稱" value={username} />
          {children}
        </>,
      )}
    </div>
  );
}
