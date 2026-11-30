// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 Clemens Kressmann
import { useParams } from "@tanstack/react-router";
import { installProofLanguage } from "./language";
import { ProofPage } from "./ProofPage";

/** /p/$slug, its own module so the proof code loads only on proof pages. */
export function ProofRoute() {
  const { slug } = useParams({ from: "/p/$slug" });
  // Before the first render, so the header and every message start in the reader's language.
  installProofLanguage();
  return <ProofPage slug={slug} />;
}
