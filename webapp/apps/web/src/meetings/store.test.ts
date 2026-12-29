// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import type { TranscriptDocument } from "@clemii/transcript";
import { createStore, soundRate, toSamples, type Disk, type Sound } from "./store.ts";

function memory(full: { text?: boolean; sound?: boolean } = {}) {
  const texts = new Map<string, TranscriptDocument>(), sounds = new Map<string, Sound>();
  const disk: Disk = {
    load: async () => [...texts.values()],
    put: async (document) => { if (full.text) throw new DOMException("full", "QuotaExceededError"); texts.set(document.id, document); },
    putSound: async (id, sound) => { if (full.sound) throw new DOMException("full", "QuotaExceededError"); sounds.set(id, sound); },
    sound: async (id) => sounds.get(id),
    remove: async (id) => { texts.delete(id); sounds.delete(id); },
  };
  return { disk, texts, sounds, full };
}
const words = [{ text: "Hallo", start: 0, end: 0.4 }, { text: "Welt.", start: 0.5, end: 1 }];
const samples = new Float32Array(2 * soundRate).fill(0.5);

describe("meetings in the browser", () => {
  test("a meeting is there again after the page was closed, with its sound", async () => {
    const { disk } = memory(), store = createStore(disk);
    const id = await store.add({ words, samples, title: "Montag" });
    await store.settled();
    const again = createStore(disk);
    again.subscribe(() => {});
    expect(again.all()).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve));
    expect(again.get(id)).toMatchObject({ title: "Montag", seconds: 2 });
    expect(toSamples((await again.sound(id))!)[0]).toBeCloseTo(0.5, 3);
  });
  test("a deleted meeting leaves the list only when the browser has erased it", async () => {
    const { disk, texts } = memory(), store = createStore(disk);
    const id = await store.add({ words, samples, title: "Montag" });
    await store.settled();
    let erase = () => {};
    const slow = new Promise<void>((resolve) => { erase = resolve; }), remove = disk.remove;
    disk.remove = async (which) => { await slow; await remove(which); };
    const removed = store.remove(id);
    await new Promise((resolve) => setTimeout(resolve));
    expect(store.get(id)).toBeDefined();
    erase();
    await removed;
    expect(store.get(id)).toBeUndefined();
    expect(texts.size).toBe(0);
  });
  test("recording on adds words and sound where the old ones end", async () => {
    const { disk } = memory(), store = createStore(disk);
    const id = await store.add({ words, samples, title: "Montag" });
    expect(await store.add({ words, samples, title: "", to: id })).toBe(id);
    expect((await store.sound(id))!.length).toBe(4 * soundRate);
    expect(store.get(id)!.blocks.flatMap((block) => block.type === "turn" ? block.words : [])[2]!.start).toBe(2);
    expect(store.all()!.length).toBe(1);
  });
  test("a full disk loses nothing while the page is open, and says what is not kept", async () => {
    const { disk, full } = memory({ sound: true }), store = createStore(disk);
    const id = await store.add({ words, samples, title: "Montag" });
    await store.settled();
    expect(store.kept(id)).toBe("text");
    expect((await store.sound(id))!.length).toBe(2 * soundRate);
    full.text = true;
    const other = await store.add({ words, samples, title: "Dienstag" });
    await store.settled();
    expect(store.kept(other)).toBe("nothing");
    expect(store.get(other)!.title).toBe("Dienstag");
  });
  test("a deleted meeting takes its sound with it", async () => {
    const { disk, texts, sounds } = memory(), store = createStore(disk);
    const id = await store.add({ words, samples, title: "Montag" });
    await store.remove(id);
    expect([texts.size, sounds.size, store.all()!.length]).toEqual([0, 0, 0]);
  });
});
