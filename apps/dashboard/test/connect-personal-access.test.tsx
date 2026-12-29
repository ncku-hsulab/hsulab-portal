import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ConnectNav } from "../src/features/connect/connect-page";
import { PersonalAccess, ruleText } from "../src/features/connect/network/access-rows";
import { connectPath } from "../src/features/connect/views";
import { serviceType } from "../src/features/connect/services/types";
import type { UsableMachine } from "../src/features/connect/services/usable";

const nav: ConnectNav = {
  scope: "workspace",
  href: connectPath,
  go: () => {},
  replace: () => {},
  back: () => {},
};
const device = (name: string, mine: boolean, sign: boolean, closed = false): UsableMachine => ({
  id: name,
  name,
  mine,
  owner: "team",
  kind: "PERSONAL",
  online: true,
  os: "linux",
  canOpen: true,
  lastSeen: 0,
  address: null,
  machine: { id: name, name, canSign: sign, mine } as NonNullable<UsableMachine["machine"]>,
  services: [
    {
      key: "ssh",
      type: serviceType("ssh"),
      name: "SSH",
      port: 22,
      ports: "TCP 22",
      sources: [],
      declared: false,
      closed,
    },
  ],
  from: [],
});
const machines = [
  device("laptop", true, true),
  device("shared", false, true),
  device("pending", true, false, true),
  device("not-open", true, true, true),
];
const show = (manage: boolean, query = "") =>
  renderToStaticMarkup(
    <PersonalAccess
      machines={machines}
      query={query}
      manage={manage}
      shares={new Map()}
      nav={nav}
      open={() => {}}
    />,
  );

test("personal access shows service destinations, not closed SSH accounts", () => {
  const html = show(false);
  expect(html).toContain("分享給我");
  expect(html).toContain("laptop");
  expect(html).toContain("shared");
  expect(html).not.toContain("pending");
  expect(html).not.toContain("not-open");
  expect(show(false, "shared 22")).not.toContain("laptop");
});

test("only owned signable machines link directly to sharing, including new machines", () => {
  const html = show(true);
  expect(html).toContain('href="/connect/m/laptop/access"');
  expect(html).toContain('href="/connect/m/not-open/access"');
  expect(html).not.toContain("pending");
  expect(html).not.toContain("shared");
});

test("port 22 alone does not promise login; an SSH share uses the web terminal", () => {
  const grant = {
    source: "team",
    from: ["laptop"],
    owner: false,
    ports: [{ proto: "TCP" as const, from: 22, to: 22 }],
    ssh: false,
  };
  expect(ruleText(grant)).toBe("未開放 SSH");
  expect(ruleText({ ...grant, ssh: true })).toContain("網頁終端機");
  expect(ruleText({ ...grant, ssh: true, owner: true })).toBe("SSH");
});
