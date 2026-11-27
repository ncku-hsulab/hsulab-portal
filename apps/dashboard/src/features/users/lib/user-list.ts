import { getUsers } from "@/api/client";
import type { AdminUser, UserPage } from "@/api/contract";
import type { CursorList } from "@/hooks/use-cursor-list";

/** Accounts matching a search, 50 per page; the route prefetch and the page share it. */
export function userList(query: string): CursorList<UserPage, AdminUser> {
  return {
    queryKey: ["admin", "users", query],
    fetchPage: (cursor, signal) => getUsers(query, cursor, signal),
    nextCursor: (page) => page.nextCursor,
    items: (page) => page.items,
  };
}
