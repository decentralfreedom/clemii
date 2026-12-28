// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { recordingsPaths } from "../../../shared/site";
import { useMeetings, useOpenWritten } from "../../meetings/useMeetings";
import { m } from "../../paraglide/messages";
import { getLocale } from "../../paraglide/runtime";
import { useCapture, Ways } from "./capture";
import { Meeting } from "./Tape";

/** The page's instrument: two ways in and a dark room while it listens. The text opens among the visitor's meetings. */
export function LiveTranscriber() {
  const { choose, listen, alert, room } = useCapture(useOpenWritten());
  const hasMeetings = Boolean(useMeetings()?.length);
  return <div className="ton">
    <div className="ton-start">
      <Meeting />
      {alert}
      <Ways choose={choose} listen={listen}>{hasMeetings && <a className="ton-link" href={recordingsPaths[getLocale()]}>{m.meet_library()}</a>}</Ways>
    </div>
    {room}
  </div>;
}
