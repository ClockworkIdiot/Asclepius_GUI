// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 ClockworkIdiot
// One Python (Pyodide) in the background, started by engine.js, which sets base: the address of the page's folder. Runs lib/gui_engine.py; engine.js says what it does. All files come from this page's own folder.
let python, call, now;                                       // now: the number of the call that is running
const say = (part, label) => self.postMessage({id: now, part, label});
async function start({bundle, sha256, numpy}) {
  importScripts(base + "pyodide/pyodide.js");
  const packed = fetch(base + bundle).then(r => { if (!r.ok) throw new Error(`${bundle}: ${r.status}`); return r.arrayBuffer(); });
  packed.catch(() => {});                                     // reported below
  say(.1);
  python = await loadPyodide({indexURL: base + "pyodide/", stdout: () => {}, stderr: () => {}});
  say(.7);
  if (numpy) await python.loadPackage("numpy", {messageCallback: () => {}});
  const zip = await packed, hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", zip))].map(b => b.toString(16).padStart(2, "0")).join("");
  if (hash !== sha256) throw new Error("The page was updated while it was open. Reload it.");
  python.unpackArchive(zip, "zip", {extractDir: "/app"});
  call = python.runPython("import sys; sys.path[:0] = ['/app', '/app/lib']\nimport gui_engine\nlambda say: gui_engine.Worker(say).call")(say);
}
let failed, turn = Promise.resolve();                         // one call after the other, and none before the start is through
self.onmessage = ({data}) => { turn = turn.then(() => answer(data)); };
async function answer({id, name, args, files}) {
  now = id;
  try {
    if (failed) throw failed;
    if (name === "start") {
      try { await start(args); } catch (e) { failed = e; throw e; }
      return self.postMessage({id, value: true});
    }
    const given = files.map(f => python.toPy(f)), got = call(name, JSON.stringify(args), given);
    given.forEach(g => g.destroy?.());
    const text = got.get(0), b = got.get(1);
    got.destroy();
    let blob = null;
    if (b) { const view = b.getBuffer(); blob = view.data.slice(); view.release(); b.destroy(); }
    self.postMessage({id, ...JSON.parse(text), blob}, blob ? [blob.buffer] : []);
  } catch (e) {
    const t = String(e?.message || e);
    self.postMessage({id, ...(/memory|RangeError|allocat/i.test(t) ? {memory: true} : {broken: t.trim().split("\n").pop()})});
  }
}
