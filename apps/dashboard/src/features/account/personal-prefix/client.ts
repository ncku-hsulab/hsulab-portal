import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";

/** 個人網址: the member's prefix, its zone suffixes and how many routes sit under it. */
export type PersonalPrefix = {
  prefix: string;
  suffixes: string[];
  wildcards: string[];
  routes: number;
};

export type PrefixPreview = {
  from: string;
  to: string;
  problem: string | null;
  routes: { id: string; hostname: string; newHostname: string }[];
};

const parsePrefix = parseAs(schemas.PersonalPrefix);
const parsePreview = parseAs(schemas.PersonalPrefixPreview);
const parseChanged = parseAs(schemas.PersonalPrefixChanged);

export async function getMyPersonalPrefix(signal?: AbortSignal): Promise<PersonalPrefix> {
  return parsePrefix(await request("/me/personal-prefix", { signal }));
}

/** Checks a candidate without changing anything: the problem (if any) and every address that moves. */
export async function previewMyPersonalPrefix(prefix: string): Promise<PrefixPreview> {
  const query = new URLSearchParams({ prefix });
  return parsePreview(await request(`/me/personal-prefix/preview?${query}`));
}

/** Moves the member's prefix; the server refuses when the prefix shown is no longer current. */
export async function changeMyPersonalPrefix(input: { prefix: string; expectedPrefix: string }) {
  return parseChanged(await request("/me/personal-prefix", jsonBody("PATCH", input)));
}

const parseOverview = parseAs(schemas.PersonalPrefixOverview);

/** Administrators: how member DNS is doing, the prefixes in trouble and the reserved ones. */
export async function loadPersonalPrefixOverview(signal?: AbortSignal) {
  return parseOverview(await request("/admin/personal-prefixes", { signal }));
}
