import { FieldRow, insetControl } from "@ncku-hsulab/ui/list";
import { Input } from "@ncku-hsulab/ui/input";
import type { PortInputs } from "./mesh-rules";

/** TCP and UDP ports typed as numbers and ranges; read back with `readPortInputs`. */
export function PortFields({
  value,
  onChange,
}: {
  value: PortInputs;
  onChange: (value: PortInputs) => void;
}) {
  return (["TCP", "UDP"] as const).map((proto) => (
    <FieldRow
      key={proto}
      stacked
      label={proto}
      id={"ports-" + proto}
      hint={proto === "UDP" ? "用逗號分隔，也可以填範圍。" : undefined}
    >
      <Input
        id={"ports-" + proto}
        className={insetControl}
        placeholder={proto === "TCP" ? "443, 8080" : "5000-5010"}
        value={value[proto]}
        autoComplete="off"
        onChange={(event) => onChange({ ...value, [proto]: event.target.value })}
      />
    </FieldRow>
  ));
}
