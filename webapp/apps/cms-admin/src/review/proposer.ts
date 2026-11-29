// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Who proposed an update, as the owner reads it. The CMS records actors as
// "token:<name>[ on <device>]" for agents and "github:<login>" for the owner.
import { formatDistanceToNowStrict } from "date-fns";

export type Proposer = { name: string; device?: string; agent: boolean };

export function proposer(actor: string, ownLogin?: string): Proposer {
  const token = /^token:(.+?)(?: on (.+))?$/.exec(actor);
  if (token) return { name: token[1]!, device: token[2], agent: true };
  const login = actor.replace(/^github:/, "");
  return { name: ownLogin && login.toLowerCase() === ownLogin.toLowerCase() ? "You" : login, agent: false };
}

/** "just now", "12 minutes ago", as History reads. */
export const ago = (iso: string) => (Date.now() - new Date(iso).getTime() < 60_000 ? "just now" : formatDistanceToNowStrict(new Date(iso), { addSuffix: true }));
