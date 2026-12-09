/**
 * Commands the Connect pages show to copy. Each one is listed in test/fixtures/cli-commands.txt,
 * which hsulab-cli checks against its real flags (TestPortalCommandsParse), so a page never shows a
 * flag the CLI does not have. Placeholders in angle brackets stand for one argument.
 */
export const cliCommands = {
  addHere: "hsulab connect machine add",
  addOverSsh: "hsulab connect machine add --ssh user@host --name gpu1",
  joinToken: "hsulab connect machine join-token --count 10 --expires 1h",
  joinWithToken: "hsulab connect machine add --kind LAB --join-secret <token>",
} as const;

/** What the copy button copies: the command up to its first placeholder, ready for the value. */
export const copyable = (command: string) => command.replace(/<[^>]+>.*$/, "");
