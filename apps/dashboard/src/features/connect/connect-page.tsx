import type { Me } from "@/api/contract";
import { ViewTransition } from "@/components/view-transition";
import { useNestedPages } from "@/lib/nested-pages";
import { ConnectGate } from "./connect-gate";
import { AddMachinePage } from "./enroll/add-page";
import { EnrollPage } from "./enroll/enroll-page";
import { MachineScreen } from "./machines/machine-screen";
import { MachinesPage } from "./machines/list";
import { RequestPage } from "./requests/request-page";
import { RequestsPage } from "./requests/inbox";
import { connectDepth, connectPath, parseFromLocation, type ConnectView } from "./views";

export type Viewer = { id: string; username: string; isAdmin: boolean };

/** How a Connect page moves: push, replace (after a create or delete), or back to a parent. */
export type ConnectNav = {
  go: (view: ConnectView) => void;
  replace: (view: ConnectView) => void;
  back: (parent: ConnectView) => void;
};

/** HsuLab Connect (/connect/**): machines, their pages, access requests, enrollment. */
export function ConnectPage({ me }: { me: Me }) {
  const { view, go, replace, back } = useNestedPages(parseFromLocation, connectPath);
  const nav: ConnectNav = { go, replace, back };
  const viewer: Viewer = { id: me.id, username: me.username, isAdmin: me.roles.includes("admin") };
  let content;
  switch (view.name) {
    case "machines":
      content = <MachinesPage scope={view.scope} viewer={viewer} nav={nav} />;
      break;
    case "add":
      content = <AddMachinePage viewer={viewer} nav={nav} />;
      break;
    case "enroll":
      content = <EnrollPage code={view.code} viewer={viewer} nav={nav} />;
      break;
    case "requests":
      content = <RequestsPage box={view.box} nav={nav} />;
      break;
    case "request":
      content = <RequestPage id={view.id} nav={nav} />;
      break;
    case "machine":
      content = (
        <MachineScreen
          name={view.machine}
          page={view.page}
          cid={view.cid}
          viewer={viewer}
          nav={nav}
        />
      );
      break;
  }
  return (
    <ConnectGate>
      <ViewTransition viewKey={connectPath(view)} depth={connectDepth(view)}>
        {content}
      </ViewTransition>
    </ConnectGate>
  );
}
