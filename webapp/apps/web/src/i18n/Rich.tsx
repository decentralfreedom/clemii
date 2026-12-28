// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { Fragment } from "react";

/**
 * A message with links written as [text](key). A key without a page (an article not published in
 * this build) leaves its text plain, so the page never links to a missing address.
 */
export function Rich({ text, links }: { text: string; links: Record<string, string | undefined> }) {
  const parts = text.split(/(\[[^\]]+\]\([a-z]+\))/);
  return <>{parts.map((part, index) => {
    const link = /^\[([^\]]+)\]\(([a-z]+)\)$/.exec(part);
    const href = link && links[link[2]!];
    return link ? href ? <a key={index} href={href}>{link[1]}</a> : <Fragment key={index}>{link[1]}</Fragment> : <Fragment key={index}>{part}</Fragment>;
  })}</>;
}
