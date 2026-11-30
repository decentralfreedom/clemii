// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useSyncExternalStore } from "react";
import type { SiteLanguage } from "../../shared/site";
import { rememberLanguage, storedLanguage } from "../i18n/LanguageControls";
import { getLocale, overwriteGetLocale } from "../paraglide/runtime";

/**
 * The reader's language on a proof page. A proof link has one address for every reader (the Mac
 * app shares `/p/…`, aliases redirect there and the key lives in the fragment), so the URL cannot
 * carry a language. The page follows the reader instead: a stored site choice wins, then the
 * browser's first language. Choosing the other language switches in place, so the private link
 * and its key never leave the page.
 */
let language: SiteLanguage = "en";
const listeners = new Set<() => void>();
let installed = false;

function detect(): SiteLanguage {
  const stored = storedLanguage();
  if (stored) return stored;
  const first = (navigator.languages?.[0] ?? navigator.language ?? "").toLowerCase();
  return first.startsWith("de") ? "de" : "en";
}

/**
 * Makes every message on a proof page, the shared header and the download handoff included,
 * speak the reader's language. Other pages keep their URL's language: the override answers only
 * while a proof address is open.
 */
export function installProofLanguage() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  language = detect();
  const siteLocale = getLocale;
  overwriteGetLocale(() => (location.pathname.startsWith("/p/") ? language : siteLocale()));
}

export function chooseProofLanguage(next: SiteLanguage) {
  rememberLanguage(next);
  if (next === language) return;
  language = next;
  for (const listener of listeners) listener();
}

export function useProofLanguage(): SiteLanguage {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => language,
    () => "en",
  );
}

/** The browser's own regional variant of the page language (en-GB dates for a British reader), or the language itself. */
export function intlLocale(lang: SiteLanguage): string {
  if (typeof navigator === "undefined") return lang;
  return navigator.languages?.find((tag) => tag.toLowerCase().startsWith(lang)) ?? lang;
}

function unit(lang: SiteLanguage, value: number, name: "second" | "minute" | "hour", fraction = 0) {
  return new Intl.NumberFormat(intlLocale(lang), { style: "unit", unit: name, unitDisplay: "long", maximumFractionDigits: fraction }).format(value);
}

/** "1 second", "12 seconds", "1 minute, 5 seconds"; German "1 Sekunde", "2 Minuten, 1 Sekunde". */
export function formatDuration(milliseconds: number, lang: SiteLanguage): string {
  const seconds = Math.max(1, Math.round(milliseconds / 1000));
  if (seconds < 60) return unit(lang, seconds, "second");
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!rest) return unit(lang, minutes, "minute");
  return new Intl.ListFormat(intlLocale(lang), { type: "unit", style: "long" }).format([unit(lang, minutes, "minute"), unit(lang, rest, "second")]);
}

/** Time saved, rounded as a person would say it: "40 minutes", "2.5 hours", "12 hours". */
export function formatSavedTime(seconds: number, lang: SiteLanguage): string {
  if (seconds >= 3600) {
    const hours = seconds / 3600;
    return unit(lang, hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10, "hour", 1);
  }
  return unit(lang, Math.max(1, Math.round(seconds / 60)), "minute");
}

export function formatDateTime(value: string, lang: SiteLanguage, options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }): string {
  return new Intl.DateTimeFormat(intlLocale(lang), options).format(new Date(value));
}

/** A recorded event's time to the second, with its timezone; the exact signed value stays in `datetime`. */
export function formatEventTime(value: string, lang: SiteLanguage): string {
  return formatDateTime(value, lang, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
}
