// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

/** Set at build time from CLEMII_MODEL_ORIGIN (vite.config.ts). */
declare const __CLEMII_MODEL_ORIGIN__: string;

/** The origin that serves the speech model's parts: https://models.clemii.com unless built for a local test. */
export const modelOrigin: string = __CLEMII_MODEL_ORIGIN__;
