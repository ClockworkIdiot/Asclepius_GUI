// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 ClockworkIdiot
// Reads EPL8LOG.DAT, the diagnostic log of an Asclepius camera. No page in here: log.js shows it.
// read() and text() do what tools/dlog_decode.py does (dev/gui/test_log.py compares them, line by line). sentence() is for the page only.
const LEVELS = {0: "Off", 1: "Basic", 2: "Verbose"};
const STEPS = ["Off", "Light", "Medium", "Heavy", "X-Heavy"];
const MENU = {0: "Vivid", 1: "Natural", 2: "Muted", 3: "Monotone", 5: "Portrait"};              // number in the menus
const hex = (v, n) => v.toString(16).padStart(n, "0");
const signed = b => (b & 255) > 127 ? (b & 255) - 256 : b & 255;
const step = x => STEPS[x] ?? String(x);

export class NotALog extends Error {}

/** -> {skipped, sessions: [{version, level, dropped, fails, records: [{seq, tag, value, gap}]}]} or {probe: [passes, writes, mismatches]} */
export function read(bytes) {
  let d = bytes;
  const is = (o, t) => o + 4 <= d.length && [0, 1, 2, 3].every(i => d[o + i] === t.charCodeAt(i));
  if (is(0, "DLG1") && d.length >= 16) { const v = new DataView(d.buffer, d.byteOffset); return {probe: [4, 8, 12].map(o => v.getUint32(o, true))}; }
  let skipped = 0;
  if (!is(0, "DLG2")) {
    let k = 1;
    while (k + 4 <= d.length && !is(k, "DLG2")) k++;
    if (k + 4 <= d.length && k % 8 === 0) { skipped = k; d = d.subarray(k); }
  }
  if (!is(0, "DLG2") || d.length < 48) throw new NotALog("This is not a diagnostic log.");
  const v = new DataView(d.buffer, d.byteOffset, d.length), starts = [];
  for (let o = 0; o < d.length - 47; o += 8) if (is(o, "DLG2")) starts.push(o);
  return {skipped, sessions: starts.map((o, i) => {
    const end = starts[i + 1] ?? d.length, capacity = v.getUint16(o + 6, true), index = v.getUint32(o + 8, true), flushed = v.getUint32(o + 20, true);
    let n = Math.floor((end - o - 48) / 8);
    if (starts.length === 1 && d.length === 48 + 8 * capacity) n = Math.min(index, flushed || index, n);      // files from before v34c: one session of a fixed size
    const records = [];
    for (let r = 0, before = null; r < n; r++) {
      const p = o + 48 + 8 * r, seq = v.getUint16(p + 2, true);
      records.push({tag: v.getUint16(p, true), seq, value: v.getUint32(p + 4, true), gap: before !== null && seq !== (before + 1 & 0xffff)});
      before = seq;
    }
    return {version: v.getUint16(o + 4, true), dropped: v.getUint32(o + 12, true), level: v.getUint32(o + 16, true), fails: v.getUint16(o + 30, true), records};
  })};
}
export const levelName = l => LEVELS[l] ?? String(l);

// ---- the text of tools/dlog_decode.py ----
const menuMode = v => v >= 29 && v <= 46 ? `look slot ${v - 28}` : MENU[v] ?? `picture mode ${v}`;
function magic(v) {                                           // four bytes as Python prints them
  const b = [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24], q = b.includes(39) && !b.includes(34) ? '"' : "'";
  return `b${q}${b.map(c => c === 92 ? "\\\\" : c === 39 && q === "'" ? "\\'" : {9: "\\t", 10: "\\n", 13: "\\r"}[c] ?? (c >= 32 && c < 127 ? String.fromCharCode(c) : `\\x${hex(c, 2)}`)).join("")}${q}`;
}
function explain(tag, v) {
  const low = v & 255, rest = v >>> 8;
  switch (tag) {
    case 0x0010: return `  [mode word low 16 bits ${v >>> 16}, look slot ${rest & 255 || "-"}, Grain ${step(v >>> 4 & 15)}, Halation ${step(v & 15)}]`;
    case 0x0003: return `  [failed writes ${v >>> 12}, failed opens ${v & 0xfff}]`;
    case 0x0101: case 0x0201: return `  [${menuMode(rest)}, ${tag === 0x0101 ? "Grain" : "Halation"} ${step(low)}]`;
    case 0x0301: case 0x0501: return `  [${menuMode(v)}]`;
    case 0x0102: return `  [combiner 0x${v.toString(16)}, Grain ${v === 0x70 ? "Off (Halation-only still)" : v > 0x70 && v <= 0x74 ? step(v - 0x70) : "?"}]`;
    case 0x0202: return `  [${{11: "Monotone", 12: "colour"}[rest] ?? `combiner ${rest}`} base, Halation ${step(low)}]`;
    case 0x0401: case 0x0402: return `  [${{0xc4: "toning", 0xc5: "colour filter"}[rest & 255] ?? "?"} strength ${low - 5 < 0 ? "" : "+"}${low - 5}${v >>> 16 ? "" : ", unchanged (at the limit)"}]`;
    case 0x0103: case 0x0203: case 0x0403: return `  [old magic ${magic(v)}]`;
  }
  return "";
}
export function text(log, tags) {
  if (log.probe) return `DLOG v1 probe: passes ${log.probe[0]}, writes ${log.probe[1]}, canary mismatches ${log.probe[2]}\n`;
  const out = [];
  if (log.skipped) out.push(`note: ${log.skipped} bytes (${log.skipped / 8} records) before the first session header skipped`);
  log.sessions.forEach((s, k) => {
    out.push(`${k ? "\n" : ""}DLOG v${s.version}  session ${k + 1} of ${log.sessions.length}  level ${levelName(s.level)}  records ${s.records.length}  (at session start: dropped ${s.dropped}, failed opens ${s.fails})`);
    if (s.dropped) out.push("NOTE: the buffer filled up; later records were dropped. Set the level Off and back on to clear it.");
    s.records.forEach((r, i) => out.push(`${String(i).padStart(5)}  seq ${String(r.seq).padStart(5)}  ${r.tag & 0x8000 ? "V" : "B"} tag 0x${hex(r.tag, 4)} ${(tags[`0x${hex(r.tag, 4)}`] ?? "").padEnd(24)} value 0x${hex(r.value, 8)}  ${r.value | 0}${explain(r.tag, r.value)}${r.gap ? "   <- seq gap" : ""}`));
  });
  return out.join("\n") + "\n";
}

// ---- for the page: one record in plain words ----
const RAW = {1: "Vivid", 2: "Natural", 3: "Muted", 4: "Portrait", 5: "Monotone"};             // number the picture code uses
const BASE = ["Vivid", "Natural", "Muted", "Monotone", "Portrait"];
const FIELDS = ["Contrast", "Sharpness", "Saturation", "Gradation", "Color Filter", "Monochrome Color"];
const LOOK = ["Shadow Tint", "Shadow Level", "Highlight Tint", "Highlight Level", "Blacks", "Whites", "Base Curve", "Channel Swap"];
const COLOURS = ["Red", "Orange", "Yellow", "Lime", "Green", "Mint", "Teal", "Azure", "Blue", "Purple", "Magenta", "Rose"];
const HSL = ["Hue", "Saturation", "Lightness"], GRAIN = ["Fine", "Medium", "Coarse", "X-Coarse"];
const plus = v => v > 0 ? `+${v}` : String(v).replace("-", "−");
function seconds(us) {
  const r = 1e6 / us;
  return us <= 0 ? "" : r > 1 ? `1/${r < 10 ? String(+r.toFixed(1)) : Math.round(r)} s` : `${+(us / 1e6).toFixed(1)} s`;
}
const SHUTTER = ["Off", "1/15 s", "1/30 s", "1/60 s", "1/125 s", "1/250 s", "1/500 s", "1/1000 s", "1/2000 s"];

/** names: {slot: name} of the user's look set, or {}. -> {what, more, level}
 *  level: the camera does not record one; each kind of event has its own here. "info": normal. "warning": something was skipped or corrected, and the
 *  camera carried on. "error": something failed or events were lost. There is no "critical": the last events before a crash do not reach the card */
export function sentence({tag, value: v}, tags, names = {}) {
  const slot = s => `look slot ${s}${names[s] ? ` (${names[s]})` : ""}`, menu = m => m >= 29 && m <= 46 ? slot(m - 28) : menuMode(m);
  const entry = e => e === 255 ? "no stored settings" : e < 5 ? BASE[e] : e <= 22 ? slot(e - 4) : `entry ${e}`, mode = m => RAW[m & 0xffff] ?? "another mode";
  const a = v >>> 24, b = v >>> 16 & 255, c = v >>> 8 & 255, d = v & 255, top = v >>> 16, rest = v >>> 8, full = tags[`0x${hex(tag, 4)}`];
  const say = (what, more = "", level = "info") => ({what, more, level}), W = "warning", E = "error";
  switch (tag) {
    case 0x0001: return say("Photo is being made");
    case 0x0010: return say("Photo", [mode(top), c ? slot(c) : "no look", `Grain ${step(v >>> 4 & 15)}`, `Halation ${step(v & 15)}`].join(", "));
    case 0x0003: return say("Log file could not be written for a while", `${v >>> 12} failed writes, ${v & 0xfff} failed attempts to open it`, E);
    case 0x0101: case 0x0201: return say(tag === 0x0101 ? "Grain Intensity set" : "Halation set", `${menu(rest)}: ${step(d)}`);
    case 0x0131: return say("Grain Type set", `${menu(rest)}: ${GRAIN[d] ?? d}`);
    case 0x0102: return say("Grain added to a photo", v === 0x70 ? "Off, Halation only" : step(v - 0x70));
    case 0x0202: return say("Halation added to a photo", step(d));
    case 0x0116: return v === 64 ? say("Grain Type: no memory for larger grain", "Fine grain was used", W) : say("Grain Type: memory for larger grain");
    case 0x0119: return v ? say("Grain Type: larger grain failed", "Fine grain was used", W) : say("Grain Type: larger grain made");
    case 0x011a: return say("Grain Type added to a photo", GRAIN[v] ?? String(v));
    case 0x0204: return say("Halation glow made", `${["Neutral", "Warm", "Red"][v >>> 4 & 15] ?? ""}, ${step(v & 15)}`);
    case 0x0205: return say("Halation glow left out", mode(v), W);
    case 0x0301: return say("Picture mode chosen", menu(v));
    case 0x0303: return say("Look did not belong to the picture mode and was switched off", `${slot(top)}, ${mode(v)}`, W);
    case 0x0401: case 0x0402: return say(`${{0xc4: "Toning", 0xc5: "Colour filter"}[c] ?? "Strength"} strength ${tag === 0x0401 ? "up" : "down"}`, `${plus(d - 5)}${top ? "" : ", already at the end"}`);
    case 0x0501: return say("Settings page opened", menu(v));
    case 0x0601: return say("Settings changed over", `from ${entry(rest & 255)} to ${entry(d)}`);
    case 0x0602: return say("Settings taken over from a Myset or the mode dial", entry(v));
    case 0x0608: return say("Settings page opened", entry(rest & 255));
    case 0x0609: return say("Setting stored", `${entry(b)}: ${FIELDS[c] ?? `setting ${c}`} ${c < 3 ? plus(signed(d)) : d}`);
    case 0x060e: return say("All look settings reset");
    case 0x0610: case 0x0621: return say("Look settings reset after flashing");
    case 0x0632: return say("New looks found, their settings were reset", Array.from({length: 18}, (_, i) => v >>> i & 1 ? slot(i + 1) : "").filter(Boolean).join(", "));
    case 0x0634: return say("Reset Picture Modes done", entry(v));
    case 0x0701: return say("Look name written into the photo", c ? slot(c) : "no look");
    case 0x0702: return say("Playback: look name found in the photo");
    case 0x0801: return say("RAW Data Edit started", `${["preview Custom1", "preview Custom2", "saving"][top] ?? ""}, ${c ? slot(c) : mode(d)}`);
    case 0x0802: return say("RAW Data Edit finished", top ? `result ${top}` : "", top ? E : "info");
    case 0x0901: return say("Look setting stored", `${b > 4 ? slot(b - 4) : entry(b)}: ${LOOK[c] ?? `setting ${c}`} ${plus(signed(d))}`);
    case 0x0902: return say("Channel Swap not possible with this look, set back to Off", entry(rest), W);
    case 0x0a01: return say("H/S/L stored", `${slot(top)}: ${COLOURS[Math.floor(c / 3)] ?? "?"} ${HSL[c % 3]} ${plus(signed(d))}`);
    case 0x0a02: return say("Colours reset", slot(v));
    case 0x0a04: return say("Photo: colours with H/S/L values", top ? `${slot(top)}: ${COLOURS.filter((_, i) => v >>> i & 1).join(", ") || "none"}` : "none");
    case 0x0a05: return say("H/S/L Wheel: all colours moved", `${slot(top)}: ${HSL[c] ?? "?"} ${plus(signed(d))}`);
    case 0x0a07: return say("H/S/L Wheel opened", slot(v & 0xffff));
    case 0x0c00: return say("Silent photo", seconds(v - 1100));
    case 0x0c01: return say("Silent: this photo used the shutter", "the camera needed another way of taking it", W);
    case 0x0c02: return say("Silent: this photo used the shutter", [top & 1 && "shutter time outside Silent's range", top & 2 && "flash", top & 4 && "sequence or another kind of shot"].filter(Boolean).join(", "), W);
    case 0x0e00: return say("ISO-Auto Min. Shutter", `${SHUTTER[d] ?? d}${["", "", ", not used because of a flash", ", not used because ISO is not on Auto"][top] ?? ""}`);
  }
  if (!full) return say("Unknown event", "from a newer or an older version");
  const first = full.startsWith("0x") ? full : full.split(/, value\b| value = |, bytes = | ; /)[0].replace(/[,:] [^,:]*<<.*$/, "").replace(/[,:]\s*$/, "");
  return say(first[0].toUpperCase() + first.slice(1), "", /could not/.test(first) ? E : /out of range|refused|ignored/.test(first) ? W : "info");
}
