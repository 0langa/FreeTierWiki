"use client";

import { useSyncExternalStore, type ReactNode } from "react";

import { hasPassed } from "@/lib/announced-end";

const noUpdates = () => () => {};
const today = () => new Date().toISOString().slice(0, 10);
const atBuild = () => undefined;

/**
 * Shows `before` until the announced end has passed on the visitor's day, then `after`. The site only moves an ended
 * offer out of its lists with the next build, so this keeps a page from naming a past date as if it were still ahead.
 */
export function UntilEnd({ ends, before, after }: { ends: string; before: ReactNode; after: ReactNode }) {
  const day = useSyncExternalStore(noUpdates, today, atBuild);
  return day && hasPassed(ends, day) ? after : before;
}
