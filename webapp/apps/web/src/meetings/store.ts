// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The visitor's meetings, in their own browser. The page reads them from memory and shows a change
// at once; the browser's database gets it right after. If the database refuses, the meeting stays
// open in memory and the page says that it is not kept.
import { append, newDocument, type TranscriptDocument, type Word } from "@clemii/transcript";

/** 16 kHz mono. Whole numbers take half the room of the ones the page records with. */
export type Sound = Int16Array<ArrayBuffer>;
export const soundRate = 16_000;

/** Where meetings are kept. Text and sound are apart: a list of meetings loads no sound. */
export type Disk = {
  load(): Promise<TranscriptDocument[]>;
  put(document: TranscriptDocument): Promise<void>;
  putSound(id: string, sound: Sound): Promise<void>;
  sound(id: string): Promise<Sound | undefined>;
  remove(id: string): Promise<void>;
};
/** What of a meeting outlives this tab. */
export type Kept = "all" | "text" | "nothing";

export function toSound(samples: Float32Array): Sound {
  const out = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index++) out[index] = Math.round(Math.max(-1, Math.min(1, samples[index]!)) * 32767);
  return out;
}
export const toSamples = (sound: Sound) => Float32Array.from(sound, (value) => value / 32767);

export function createStore(disk: Disk, onOthers?: { tell: (id: string) => void; hear: (then: (id: string) => void) => void }) {
  let all: TranscriptDocument[] | undefined;
  /** Sound the disk did not take. */
  const held = new Map<string, Sound>();
  const lost = new Map<string, Exclude<Kept, "all">>();
  const listeners = new Set<() => void>();
  /** A new list each time, so that React sees it: what is kept changes without any text changing. */
  const changed = () => { all &&= [...all]; listeners.forEach((listener) => listener()); };
  const set = (next: TranscriptDocument[]) => { all = next.sort((a, b) => b.created.localeCompare(a.created)); changed(); };
  const place = (document: TranscriptDocument) => set([document, ...(all ?? []).filter(({ id }) => id !== document.id)]);
  let loading: Promise<void> | undefined;
  // What was made before the disk answered is newer than what it has.
  const load = () => loading ??= disk.load().catch(() => []).then((found) => set([...all ?? [], ...found.filter(({ id }) => !all?.some((own) => own.id === id))]));
  onOthers?.hear(() => { if (all) void disk.load().then((found) => set([...found, ...all!.filter(({ id }) => lost.get(id) === "nothing")])).catch(() => {}); });

  /** Writes follow each other, so an older text never lands on a newer one. */
  let queue = Promise.resolve();
  const write = (id: string, work: () => Promise<void>, without: Exclude<Kept, "all">) => queue = queue.then(work).then(() => {
    onOthers?.tell(id);
    if (without === "nothing" && lost.get(id) === "nothing" && !held.has(id)) { lost.delete(id); changed(); }
  }, () => {
    if (lost.get(id) !== "nothing") lost.set(id, without);
    changed();
  });

  return {
    subscribe(listener: () => void) { listeners.add(listener); void load(); return () => { listeners.delete(listener); }; },
    /** Newest first; undefined until the disk has answered. */
    all: () => all,
    get: (id: string) => all?.find((document) => document.id === id),
    kept: (id: string): Kept => lost.get(id) ?? "all",
    save(document: TranscriptDocument) {
      place(document);
      return write(document.id, () => disk.put(document), "nothing");
    },
    /** A new meeting, or more of the one named `to`. Returns its id at once. */
    async add({ words, samples, title, to }: { words: Word[]; samples: Float32Array; title: string; to?: string }) {
      await load();
      const more = toSound(samples), before = to === undefined ? undefined : this.get(to);
      const document = before ? append(before, words, more.length / soundRate) : newDocument(words, title, more.length / soundRate);
      let sound = more;
      if (before) {
        const old = await this.sound(before.id) ?? new Int16Array(Math.round(before.seconds * soundRate));
        sound = new Int16Array(old.length + more.length);
        sound.set(old);
        sound.set(more, old.length);
      }
      const { id } = document;
      held.set(id, sound);
      void this.save(document);
      // The text first: it is small, and worth more than the sound.
      void write(id, async () => { await disk.putSound(id, sound); if (held.get(id) === sound) held.delete(id); }, "text");
      return id;
    },
    sound: async (id: string) => held.get(id) ?? await disk.sound(id).catch(() => undefined),
    /** Gone from the list only when it is gone from the disk: closing the page in between must not bring it back. */
    async remove(id: string) {
      held.delete(id);
      await write(id, () => disk.remove(id), "nothing");
      lost.delete(id);
      set((all ?? []).filter((document) => document.id !== id));
    },
    /** Everything is written. */
    settled: () => queue,
  };
}

const answer = <Value>(request: IDBRequest<Value>) => new Promise<Value>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** The browser's own database. */
export function browserDisk(name = "clemii-meetings"): Disk {
  let open: Promise<IDBDatabase> | undefined;
  const database = () => open ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("meetings", { keyPath: "id" }); request.result.createObjectStore("sounds"); };
    request.onsuccess = () => {
      // Another tab with a newer page may need to change the database.
      request.result.onversionchange = () => { request.result.close(); open = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { open = undefined; reject(request.error); };
  });
  const change = async (stores: string[], work: (of: IDBTransaction) => void) => {
    const transaction = (await database()).transaction(stores, "readwrite");
    // Done only when it is on the disk: a full one fails here, not at the request.
    const done = new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error); });
    work(transaction);
    return done;
  };
  return {
    load: async () => (await answer<TranscriptDocument[]>((await database()).transaction("meetings").objectStore("meetings").getAll())).filter(({ version }) => version === 1),
    put: (document) => change(["meetings"], (of) => of.objectStore("meetings").put(document)),
    putSound: (id, sound) => change(["sounds"], (of) => of.objectStore("sounds").put(sound.buffer, id)),
    sound: async (id) => {
      const buffer = await answer<ArrayBuffer | undefined>((await database()).transaction("sounds").objectStore("sounds").get(id));
      return buffer && new Int16Array(buffer);
    },
    remove: (id) => change(["meetings", "sounds"], (of) => { of.objectStore("meetings").delete(id); of.objectStore("sounds").delete(id); }),
  };
}

/** The other tabs of this site, so that none of them shows an old list. */
function otherTabs() {
  if (typeof BroadcastChannel === "undefined") return undefined;
  const channel = new BroadcastChannel("clemii-meetings");
  return { tell: (id: string) => channel.postMessage(id), hear: (then: (id: string) => void) => { channel.onmessage = ({ data }) => then(String(data)); } };
}

let own: ReturnType<typeof createStore> | undefined;
export const meetings = () => own ??= createStore(browserDisk(), otherTabs());
