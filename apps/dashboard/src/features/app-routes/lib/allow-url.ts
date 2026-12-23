import { useState } from "react";
import { isConnectError } from "@/features/connect/api/request";
import { useUrlAccess } from "@/features/connect/machines/use-url-access";
import type { Draft } from "../components/route-fields";

/**
 * The last step before a route is saved: when it goes to a machine that has yet to allow it, the
 * one sheet that finishes that, then `save`. Leaving the sheet saves nothing. `failed` gets a
 * check that did not work; without Connect the route is saved as typed, and its page says what is
 * missing once Connect answers.
 */
export function useAllowThenSave() {
  const { allow, sheet } = useUrlAccess();
  const [checking, setChecking] = useState(false);
  async function run(
    draft: Pick<Draft, "machine" | "machinePort">,
    save: () => void,
    failed: (failure: unknown) => void,
  ) {
    if (checking) return;
    if (!draft.machine) return save();
    const { machineId, service } = draft.machine;
    setChecking(true);
    try {
      await allow(
        {
          machineId,
          service,
          ...(draft.machinePort !== undefined && { port: draft.machinePort }),
        },
        save,
      );
    } catch (failure) {
      // 404: Portal's own answer about this machine says more.
      if (isConnectError(failure) && (failure.unreachable || failure.httpStatus === 404)) save();
      else failed(failure);
    } finally {
      setChecking(false);
    }
  }
  return { run, checking, sheet };
}
