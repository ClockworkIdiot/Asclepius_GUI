// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 ClockworkIdiot
// The page's way to Python: one host worker that decides, up to four fitters that fit at the same time, and a builder that lives for one build only.
export class Refused extends Error {}                         // the user can put it right; the text is for the user
export class NoMemory extends Error {}

// A worker that starts from a blob is under this page's security policy (index.html): it can ask no other site. One that starts from its own address is not,
// because GitHub Pages sends no policy along
const BASE = new URL(".", import.meta.url).href, START = URL.createObjectURL(new Blob([`self.base = ${JSON.stringify(BASE)}; importScripts(base + "worker.js");`], {type: "text/javascript"}));

class Python {                                                // one worker. Calls are answered in order
  constructor(camera, numpy) {
    this.worker = new Worker(START); this.open = new Map(); this.next = 0; this.busy = 0;
    this.worker.onmessage = ({data}) => {
      const o = this.open.get(data.id);
      if (data.part !== undefined) return void o?.tell?.(data.part, data.label);      // still at it
      this.open.delete(data.id); this.busy--;
      if (data.refused !== undefined) o.reject(new Refused(data.refused));
      else if (data.memory) o.reject(new NoMemory("Not enough memory"));
      else if (data.broken !== undefined) o.reject(new Error(data.broken));
      else o.resolve({value: data.value, blob: data.blob});
    };
    this.worker.onerror = e => { e.preventDefault(); this.end(new Error(e.message || "A part of the page could not be loaded.")); };
    this.ready = this.ask("start", {...camera.engine, numpy}, [], part => this.starting?.(part));
    this.ready.catch(() => {});
  }
  ask(name, args, files = [], tell) {
    if (this.gone) return Promise.reject(this.gone);
    return new Promise((resolve, reject) => { const id = this.next++; this.open.set(id, {resolve, reject, tell}); this.busy++; this.worker.postMessage({id, name, args, files}); });
  }
  end(why = new Error("stopped")) { this.gone = why; this.worker.terminate(); this.open.forEach(o => o.reject(why)); this.open.clear(); }
}

export class Engine {
  constructor(camera) { this.camera = camera; this.fitters = []; }

  get host() {                                                // started when it is first needed
    if (!this.python || this.python.gone) {
      this.python = new Python(this.camera, true); this.main = null; this.fresh?.();
      this.python.ask("host", []).catch(() => {});
    }
    return this.python;
  }
  async ask(name, ...args) { return (await this.host.ask(name, args)).value; }

  async firmware(bytes) { const p = this.host, {blob} = await p.ask("firmware", [], [bytes]); if (p === this.python) this.main = blob; }
  async lut(number, name, bytes) { const {value, blob} = await this.host.ask("lut", [number, name], [bytes]); return {colours: value.lut, table: blob}; }
  async table(number, blacks, mode) { return (await this.host.ask("table", [number, blacks, mode])).blob; }
  async raw(set, slot, weaken) { const {value, blob} = await this.host.ask("raw", [set, slot, !!weaken]); return {cam: value.cam, table: blob}; }
  async tweaked(look, tweaks) { const {value, blob} = await this.host.ask("tweaked", [look, tweaks]); return {...value, table: blob}; }
  async openSet(bytes) { return (await this.host.ask("open_set", [], [bytes])).value; }

  /** fits a LUT. mode: one more base mode of a LUT that is done. tell({part, done, all, pass, ready}): part = what is done, 0 to 1, and never less than before */
  async fit(number, bytes, mode, tell) {
    let answer = await this.ask("begin", number, mode ?? null), from = 0;
    this.ask("warm").catch(() => {});                        // the slow part of the first photo, while the fitters work
    for (let pass = 1; answer.jobs; pass++) {
      const jobs = answer.jobs, to = answer.again ? .55 : .97, parts = jobs.map(() => 0), todo = jobs.map((j, k) => [...j, k]), results = [];
      let done = 0, ready = false;
      const say = () => tell({part: from + (to - from) * parts.reduce((a, b) => a + b, 0) / jobs.length, done, all: jobs.length, pass, ready});
      say();
      try {
        await Promise.all(this.pool(jobs.length).map(async w => {
          for (let j; (j = todo.shift());) {
            const [m, b, k] = j, r = await w.ask("fit", [number, m, b], [bytes], part => { parts[k] = part; ready = true; say(); });
            results[k] = [m, b, r.value]; parts[k] = 1; done++; say();      // in the order they were asked for, so that nothing depends on which worker was quicker
          }
        }));
      } catch (e) { this.fitters.forEach(w => w.end()); this.fitters = []; throw e; }      // new ones at the next try
      from = to;
      answer = await this.ask("results", number, results);
    }
    return answer.done;
  }
  pool(jobs) {
    clearTimeout(this.idle); this.idle = setTimeout(() => this.rest(), 180000);
    this.fitters = this.fitters.filter(w => !w.gone);
    const cores = navigator.hardwareConcurrency || 2, most = (navigator.deviceMemory || 8) <= 4 ? 2 : 4, want = Math.min(jobs, most, Math.max(1, cores - 1));
    while (this.fitters.length < want) { const w = new Python(this.camera, true); w.ask("fitter", [], [this.main]).catch(() => {}); this.fitters.push(w); }
    return this.fitters.slice(0, want);
  }
  rest() { if (this.fitters.some(w => w.busy)) return void (this.idle = setTimeout(() => this.rest(), 60000)); this.fitters.forEach(w => w.end()); this.fitters = []; }      // gives the memory back

  /** the firmware file, as a zip. tell(part, label): what is done, 0 to 1. accepted: the tick under the disclaimer; without it the engine refuses, too */
  async build(accepted, lookSet, reset, tested, file, tell = () => {}) {
    if (accepted !== true) throw new Refused("The disclaimer has not been accepted.");
    this.rest(); this.stop();
    const w = this.builder = new Python(this.camera, false);
    w.starting = part => tell(.08 * part, "Getting the tools ready");
    try {
      const [set] = await Promise.all([lookSet, w.ready]);     // lookSet may still be on its way
      const {value, blob} = await w.ask("build", [accepted, set, reset, tested], [new Uint8Array(await file.arrayBuffer())], (part, label) => tell(.08 + .92 * part, label));
      return {...value, zip: new Blob([blob], {type: "application/zip"})};
    } finally { w.end(); if (this.builder === w) this.builder = null; }
  }
  stop() { this.builder?.end(); this.builder = null; }
}

export async function sha256(bytes) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join(""); }
