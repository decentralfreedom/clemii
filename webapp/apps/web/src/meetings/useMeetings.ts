// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { TranscriptDocument } from "@clemii/transcript";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useSyncExternalStore } from "react";
import { recordingsPaths } from "../../shared/site";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import type { Written } from "../tools/audio-to-text/capture";
import { meetings } from "./store";

const subscribe = (listener: () => void) => meetings().subscribe(listener);
/** The visitor's meetings, newest first; undefined on the server and until the browser has answered. */
export const useMeetings = (): TranscriptDocument[] | undefined => useSyncExternalStore(subscribe, () => meetings().all(), () => undefined);

/** After the # an address stays in the browser: no server learns which meeting is open. */
export const meetingAddress = (id: string) => `${recordingsPaths[getLocale()]}#${id}`;

/** Keeps what was written down and opens it. */
export function useOpenWritten() {
  const { history } = useRouter();
  return useCallback(async ({ name, ...written }: Written) => {
    const id = await meetings().add({ ...written, title: name ?? m.meet_recording() });
    // Asked once there is something to lose: without it Safari and a full disk may clear the site.
    void navigator.storage?.persist?.().catch(() => false);
    history.push(meetingAddress(id));
  }, [history]);
}
