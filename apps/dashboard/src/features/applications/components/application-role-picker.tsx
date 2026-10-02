import { assignedRoles, type AssignedRole } from "@/api/contract";
import { Checkbox } from "@/components/ui/checkbox";

/** The same controls in create/edit, with independent visibility and access selections. */
export function ApplicationRolePicker({
  id,
  label,
  hint,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  label: string;
  hint: string;
  value: AssignedRole[];
  onChange: (value: AssignedRole[]) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="grid gap-2" disabled={disabled} aria-describedby={`${id}-hint`}>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {assignedRoles.map((role) => (
          <label
            key={role}
            htmlFor={`${id}-${role}`}
            className="flex min-h-11 items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 has-data-[state=checked]:border-primary/30 has-data-[state=checked]:bg-accent/60"
          >
            <Checkbox
              id={`${id}-${role}`}
              checked={value.includes(role)}
              disabled={disabled}
              onCheckedChange={() =>
                onChange(
                  value.includes(role) ? value.filter((item) => item !== role) : [...value, role],
                )
              }
            />
            <span className="font-mono text-sm">{role}</span>
          </label>
        ))}
      </div>
      <p id={`${id}-hint`} className="text-xs leading-5 text-muted-foreground">
        {hint}
        {disabled && " 此設定含未支援的角色，請由主機管理者調整，避免覆蓋原設定。"}
      </p>
    </fieldset>
  );
}
