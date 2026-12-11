"use client";

import type { QueryClient } from "@tanstack/react-query";

/**
 * A module-level handle on the app's QueryClient, for the few places that live OUTSIDE React and
 * still change server state.
 *
 * The capture engine (store/voice.ts) is the reason this exists: a recording can be stopped from
 * the sidebar while the Workspace panel is unmounted, and the note it files must still show up in
 * the document list. Everything inside React should keep using `useQueryClient()`.
 */
let client: QueryClient | null = null;

export function registerQueryClient(c: QueryClient): void {
  client = c;
}

export function invalidateQuery(key: readonly unknown[]): void {
  client?.invalidateQueries({ queryKey: key as unknown[] });
}
