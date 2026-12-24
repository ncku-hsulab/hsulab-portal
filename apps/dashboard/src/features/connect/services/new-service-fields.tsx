import { InsetSelect } from "@ncku-hsulab/ui/choice-rows";
import { Input } from "@ncku-hsulab/ui/input";
import { FieldRow, insetControl } from "@ncku-hsulab/ui/list";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import type { NewService } from "./declare";
import { serviceType, serviceTypes, type ServiceKey } from "./types";

/** 類型, 連接埠 and, for 其他, the protocol. `name` adds a field for it, with the derived one shown. */
export function NewServiceFields({
  value,
  onChange,
  name,
}: {
  value: NewService;
  onChange: (value: NewService) => void;
  /** The derived name; without it there is no field. */
  name?: string;
}) {
  const id = `service-${value.id}`;
  const patch = (change: Partial<NewService>) => onChange({ ...value, ...change });
  return (
    <>
      <FieldRow id={`${id}-type`} label="類型">
        <InsetSelect
          id={`${id}-type`}
          value={value.type}
          onChange={(event) => {
            const type = event.target.value as ServiceKey;
            patch({ type, port: String(serviceType(type).port ?? "") });
          }}
        >
          {serviceTypes
            .filter((type) => type.key !== "ssh")
            .map((type) => (
              <option key={type.key} value={type.key}>
                {type.label}
              </option>
            ))}
        </InsetSelect>
      </FieldRow>
      {value.type === "other" && (
        <FieldRow label="協定">
          <Segmented
            label="協定"
            value={value.proto}
            onChange={(proto) => patch({ proto })}
            options={[
              { value: "TCP", label: "TCP" },
              { value: "UDP", label: "UDP" },
            ]}
          />
        </FieldRow>
      )}
      <FieldRow id={`${id}-port`} label="連接埠">
        <NumberInput
          id={`${id}-port`}
          min={1}
          max={65535}
          value={value.port}
          onChange={(port) => patch({ port })}
          placeholder="8080"
          className={insetControl}
        />
      </FieldRow>
      {name !== undefined && (
        <FieldRow id={`${id}-name`} label="名稱">
          <Input
            id={`${id}-name`}
            value={value.name}
            onChange={(event) => patch({ name: event.target.value.trim().toLowerCase() })}
            placeholder={name || "smb"}
            autoCapitalize="none"
            autoComplete="off"
            className={insetControl}
          />
        </FieldRow>
      )}
    </>
  );
}
