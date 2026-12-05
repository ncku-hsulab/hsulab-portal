import { useState, type ComponentType } from "react";
import { Diagram } from "@/features/app-kinds/diagram";
import { HelpDiagram } from "@/features/app-kinds/diagrams";
import { CodeTabs } from "@/features/integration-docs/code-block";
import { FlowDiagram } from "@/features/integration-docs/flow-diagram";
import { samples } from "@/features/integration-docs/reference";
import type { EmbedName } from "../embed-names";
import {
  accessModes,
  connectTransports,
  notifyFlow,
  ssoFlow,
  tokenKinds,
  type DiagramSpec,
} from "./specs";

const spec = (value: DiagramSpec) =>
  function SpecDiagram() {
    return <Diagram {...value} />;
  };

function GatewaySamples() {
  const [language, setLanguage] = useState("node");
  return <CodeTabs samples={samples} value={language} onChange={setLanguage} />;
}

/**
 * What each `::name` shows. Diagrams the 新增應用 說明 dialog already draws are the same
 * components here, so a picture is drawn once; the code samples are the files the API tests run.
 */
export const embeds: Readonly<Record<EmbedName, ComponentType>> = {
  "app-kinds": () => <HelpDiagram id="kinds" />,
  "app-connections": () => <HelpDiagram id="connections" />,
  "connect-paths": () => <HelpDiagram id="paths" />,
  "connect-enroll": () => <HelpDiagram id="enroll" />,
  "connect-signing": () => <HelpDiagram id="signing" />,
  "connect-transports": spec(connectTransports),
  "gateway-flow": FlowDiagram,
  "gateway-samples": GatewaySamples,
  "access-modes": spec(accessModes),
  "sso-flow": spec(ssoFlow),
  "token-kinds": spec(tokenKinds),
  "notify-flow": spec(notifyFlow),
};
