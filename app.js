// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 ClockworkIdiot
// The web builder's page (project doc 160). It shows and asks; everything that counts is worked out by lib/gui_engine.py through engine.js.
import {Engine, Refused, NoMemory, sha256} from "./engine.js";
import * as photo from "./photo.js";

const get = async (f, o) => { const r = await fetch(f, o); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const phone = () => matchMedia("(max-width:860px)").matches;

let CAMERAS, CAMERA, BASES, defaults, engine, S, flash = "untested", run = 0, toastTimer, zip = null, refocus = null;

// ---- the looks ----
// A look: {id, slot, name, base, from, n, ...}. slot = the number in the look set's file, which the camera ties saved settings to; the page shows the place in the menu.
// from "default": one of ours, n = its slot there. from "lut": the user's LUT, n = its number in the engine. from "set": an opened look set, n = its slot there
function start() {
  run++;
  S = {firmware: "none", file: null, core: null, looks: defaults.map(l => ({...l, id: l.slot, n: l.slot, of: l.slot, from: "default"})), chosen: 9, byHand: false, next: 100, busy: false, set: null, unsaved: false};
  document.body.classList.remove("one");
  draw();
}
const look = id => S.looks.find(l => l.id === id);
const own = l => l.from === "lut";
const fit = l => own(l) ? l.fits?.[l.blacks][l.base] : null;
const done = l => !own(l) || l.state === "done";
const plain = l => own(l) ? (l.state === "done" ? fit(l).cam : null) : l.cam;
const camera = l => done(l) && tweaked(l) && l.tw ? l.tw.cam : plain(l);
const tried = l => done(l) && tweaked(l) && l.tw?.key === keyOf(l) ? l.tw : null;                  // what came out of the tweaks as they are now
const unchecked = l => done(l) && tweaked(l) && !l.fixed && !tried(l);                              // not worked out yet, or that failed (l.gaveUp = the settings it failed for)
const pending = l => unchecked(l) && l.gaveUp !== keyOf(l);
const broken = l => tried(l) ? l.tw.broken : done(l) && !own(l) ? l.broken : null;                  // colours too strong for the camera: only in look sets edited by hand
const spoilt = l => tried(l)?.spoilt || [];
const atFault = (l, k) => spoilt(l).some(x => x[2].includes(k));
const FAULT = `<svg viewBox="0 0 24 22" role="img" aria-label="May be too strong"><title>May be too strong</title><path d="M12 1.5 23 20.5H1Z" fill="#ffd21f" stroke="#1a1a1a" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 7.5v6.6M12 16.4v2" stroke="#1a1a1a" stroke-width="2.2"/></svg>`;
const isMono = l => own(l) ? !!fit(l)?.mono : l.mono;
// Tweaks: l.tweaks = {name: -10 to 10}, worked out by lib/look_tweaks.py. l.tw = the last result: {key, cam, table, limited}
const TWEAKS = {
  Tone: [["brightness", "Brightness"], ["contrast", "Contrast"], ["shadows", "Shadows"], ["highlights", "Highlights"], ["fade", "Fade", "Lifts the blacks. Live view may get noisy in very dim light."]],
  Colour: [["saturation", "Saturation"], ["warmth", "Warmth", "Left: cooler. Right: warmer."], ["tint", "Tint", "Left: greener. Right: more magenta."]],
  "Colour filter": [["reds", "Reds"], ["greens", "Greens"], ["blues", "Blues"]]
};
const TONING = {none: "None", sepia: "Sepia", blue: "Blue", purple: "Purple", green: "Green"};
const fitting = l => l.base === "Monotone" ? ["Tone", "Colour filter"] : ["Tone", "Colour"];        // the groups for this look
const startsWith = l => l.base === "Monotone" ? l.tweaks?.toning ?? l.toning ?? "none" : "none";
const tweaksOf = l => {                                       // those that count on this base mode; the others are kept in case it is changed back
  const t = Object.fromEntries(fitting(l).flatMap(g => TWEAKS[g]).map(([k]) => [k, l.tweaks?.[k] || 0]).filter(e => e[1]));
  if (l.base === "Monotone" && startsWith(l) !== (l.toning ?? "none")) t.toning = startsWith(l);
  return t;
};
const tweaked = l => Object.keys(tweaksOf(l)).length > 0;
const keyOf = l => `${l.weaken ? "weakened " : ""}${l.blacks} ${l.base} ${JSON.stringify(tweaksOf(l))}`;
const named = l => ({from: l.from, n: l.n, set: l.set, slot: l.slot, name: l.name, base: l.base, blacks: l.blacks, weaken: l.weaken, of: l.home ? l.of : null});
// how close a look gets to its LUT: average colour difference (dE2000). 2.5 and 5 are the limits of lib/custom_look.py
const MATCH = [["Very close", 1, "below 1", "You can hardly tell the look from the LUT."], ["Close", 2.5, "1 to 2.4", "Small differences, mostly seen side by side."],
  ["Rough", 5, "2.5 to 4.9", "Differences you notice in a photo."], ["Poor", Infinity, "5 and more", "Clearly another look than the LUT."]];
const lost = (base, l) => base === "Monotone" && own(l) && !l.neutral;
const word = (d, base, l) => lost(base, l) ? "Colours lost" : MATCH.find(m => +d.toFixed(1) < m[1])[0];
const light = (d, base, l) => ({"Very close": "green", Close: "green", Rough: "amber"})[word(d, base, l)] || "red";      // traffic light
const difference = l => own(l) ? fit(l)?.diff : l.diff;            // null: a look set of an older tool does not say

function group() {                                            // black and white first, otherwise by slot (lib/look_set.py: menu_order)
  S.looks.sort((a, b) => isMono(b) - isMono(a) || a.slot - b.slot);
}
const freeSlot = () => Array.from({length: CAMERA.slots}, (_, i) => i + 1).find(n => !S.looks.some(l => l.slot === n));
function nameFrom(file) {                                     // the rules of lib/look_set.py, which checks the names again before a look set is written
  return file.replace(/^([^]*[^.][^]*)\.[^.]*$/, "$1").replace(/[^!-?A-~]/g, " ").replace(/_/g, " ").split(/\s+/).join(" ").trim().slice(0, CAMERA.longest).trim();
}
function nameFault(l) {
  const n = l.name;
  if (!n) return "The look needs a name.";
  if (n !== n.trim()) return "Take out the space at the start or the end.";
  if (/[^ -?A-~]/.test(n)) return "Use plain letters, digits and signs: no accents, no @.";
  if (n.length > CAMERA.longest) return `${n.length} characters. ${CAMERA.longest} at most.`;
  if (S.looks.some(o => o !== l && o.name.toLowerCase() === n.toLowerCase())) return "Another look has this name.";
  return "";
}

// ---- drawing ----
function draw() { drawTop(); drawList(); drawDetail(); drawFoot(); }

function drawTop() {
  $("warning").className = "warning" + (flash === "tested" ? " calm" : "");
  $("warning").innerHTML = flash === "tested"
    ? "Unofficial. Modified firmware can brick a camera, and recovery on the E-PL8 has not been proven. Keep a card with the official firmware ready."
    : "<b>Do not flash files from this page yet.</b> No firmware built here has been tested on a camera.";
  const box = $("firmware"), again = S.firmware === "ok", official = `the official ${CAMERA.short} firmware ${CAMERA.firmware}`;
  box.className = S.firmware;
  box.innerHTML = `<div class="say"><h2>Step 1: Pick Your Base Camera</h2>${{
    none: `<p>Select your camera model and pick your official firmware file.<br>It stays on your computer and is NEVER uploaded anywhere.</p>`,
    checking: `<p>Checking the file</p>`,
    ok: `<p><b>Official ${CAMERA.short} firmware ${CAMERA.firmware}, checked.</b><br>${esc(S.file?.name)}. Your file is only read, never changed.</p>`,
    bad: `<p><b>This is not ${official}.</b><br>${esc(S.bad)} is another file, or one that was changed. Firmware that already holds looks does not work either. Choose the original file.</p>`,
    unread: `<p><b>The file could not be read.</b><br>${esc(S.bad)}: check that it is still there and that no other program is using it, then choose it again.</p>`
  }[S.firmware]}</div>
  <div class="choose"><label for="which">Camera model</label><select id="which">${CAMERAS.map(c => `<option value="${c.id}" ${c === CAMERA ? "selected" : ""}>${c.name}, firmware ${c.firmware}</option>`).join("")}</select>
    <button ${again ? "" : `class="primary"`} data-do="firmware" ${S.firmware === "checking" ? "disabled" : ""}>${again ? "Choose another file" : "Choose firmware file"}</button></div>`;
}

const strip = l => {
  const c = camera(l);
  return `<span class="strip" aria-hidden="true">${(c || []).slice(8, 16).map(x => `<i style="background:${x}"></i>`).join("")}</span>`;
};
const percent = l => `${Math.floor(100 * (l.part || 0))}%`;
function progress(l) {
  if (l.state === "reading") return "reads";
  if (l.state === "failed") return "failed";
  if (l.state === "waiting") return S.firmware === "ok" ? "0%" : "needs firmware";
  return percent(l);
}
const value = l => { const d = difference(l); return d == null ? `<span title="Not known for this look">–</span>` : `<b class="${light(d, l.base, l)}" title="${word(d, l.base, l)}">${d.toFixed(1)}</b>`; };
const CROSS = `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.6"/><path d="M6.8 6.8l6.4 6.4M13.2 6.8l-6.4 6.4"/></svg>`;
function drawList() {
  $("count").textContent = `${S.looks.length} of ${CAMERA.slots}`;
  $("looks").innerHTML = S.looks.map((l, i) => `<li draggable="true" data-id="${l.id}"><button class="look" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" data-look="${l.id}" aria-pressed="${l.id === S.chosen}">
    <span class="no">${i + 1}</span>${strip(l)}<span class="name">${esc(l.name) || "No name"}${done(l) && tweaked(l) ? `<i class="dot" role="img" aria-label="tweaked" title="Tweaked in Advanced"></i>` : ""}${broken(l) ? `<i class="alert red" role="img" aria-label="warning" title="Too strong for the camera">!</i>` : spoilt(l).length ? `<i class="alert amber" title="Your Adjustments may be too strong">${FAULT}</i>` : ""}</span><span class="fit">${done(l) ? value(l) : ""}</span><span class="base">${done(l) ? l.base : progress(l)}</span>
    ${l.state === "fitting" ? `<span class="wait"><i style="width:${percent(l)}"></i></span>` : ""}</button><button class="out" data-out="${l.id}" aria-label="Remove ${esc(l.name) || "this look"}" title="Remove">${CROSS}</button></li>`).join("");
  $("group").hidden = !S.byHand;
  const free = CAMERA.slots - S.looks.length;
  $("drop").innerHTML = free
    ? `<h3>Add your own LUTs</h3><p class="soft">Drop .cube files here. ${free === 1 ? "One slot is" : free + " slots are"} free.</p><button data-do="add">Choose .cube files</button>`
    : `<h3>All ${CAMERA.slots} slots are taken</h3><p class="soft">Remove a look to make room for another.</p>`;
}

function drawDetail() {
  const l = look(S.chosen), box = $("detail");
  if (!l) { box.innerHTML = `<p>Choose a look on the left.</p>`; return; }
  const i = S.looks.indexOf(l), ready = done(l), busy = isBusy(l), down = $("advanced")?.scrollTop;
  box.innerHTML = `
  <div class="lead"><button class="link back" data-do="back">All looks</button>
  <div class="title"><label for="name">Look name</label><input id="name" value="${esc(l.name)}" autocomplete="off" spellcheck="false" aria-describedby="name-hint"><small id="name-count"></small><span class="hint" id="name-hint"></span></div>
  ${(ready || busy) && !l.fixed ? `<div class="pick mode" role="group" aria-label="Settings">${["Basic", "Advanced"].map((n, k) => `<label><input type="radio" name="mode" value="${n}" ${!!S.advanced === !!k ? "checked" : ""}>${n}</label>`).join("")}</div>` : ""}</div>
  <div class="page">
  <div id="preview"></div>
  <div id="alerts" role="status">${alerts(l)}</div>
  ${!ready ? waiting(l) : own(l) ? choices(l) : l.from === "default" ? toning(l) ? `<p class="soft">${toning(l)}</p>` : ""
    : `<p class="soft">From your look set, on the base mode ${l.base}.${toning(l)}${l.file ? ` Made from ${esc(l.file)}.` : ""} The LUT itself is not in a look set.</p>`}
  <div id="colours">${patches(l)}</div>
  <div class="row moves"><button data-do="up" ${i ? "" : "disabled"}>Move up</button><button data-do="down" ${i < S.looks.length - 1 ? "" : "disabled"}>Move down</button>
    <button data-do="replace" class="end">Replace with a LUT</button><button data-do="remove">Remove</button></div></div>
  ${ready ? advanced(l) : ""}`;
  if (ready) l.panel = $("advanced");
  else if (busy) { l.panel.inert = true; l.panel.hidden = !S.advanced; l.panel.classList.remove("slide"); box.append(l.panel); toldBase(l); }
  drawName(l);
  drawPhoto(l);
  if (down && $("advanced")) $("advanced").scrollTop = down;
  if (ready && refocus === l) { refocus = null; box.querySelector("input[name=base]:checked")?.focus({preventScroll: true}); }
}
// while another base mode is fitted, the sliders stay where they are (the same element, switched off), and the row of that mode shows how far it is
const isBusy = l => !done(l) && !!l.want && !!l.panel && l.state !== "failed";
function toldBase(l) { const row = l.panel?.querySelector(`[name=base][value="${l.want}"]`)?.closest("label"); if (row) { row.querySelector("input").checked = true; row.lastElementChild.textContent = percent(l); } }
const toning = l => startsWith(l) === "none" ? "" : ` It starts with ${TONING[startsWith(l)]} toning, which you can change on the camera.`;
function patches(l) {
  const ready = done(l), top = l.lut, low = ready ? camera(l) : null, diff = difference(l);
  const fit = ready && diff != null ? key(diff, l) : "";
  return `${top ? `<div>${fit || `<h3 class="value">LUT Match Value (ΔE₀₀)</h3>`}
    <div class="chart" role="img" aria-label="24 colour patches. Upper half: the LUT. Lower half: this look on the camera.">${top.map((c, k) => `<i style="background:linear-gradient(${c} 50%,${low ? low[k] : "transparent"} 50%)"></i>`).join("")}</div>
    <p>${ready ? `Upper half: the LUT. Lower half: the camera.` : "Upper half: the LUT. The lower half appears when the look is ready."}</p></div>`
    : low ? `<div>${fit}<h3>Colours on the camera</h3><div class="chart" role="img" aria-label="24 colour patches: this look on the camera.">${low.map(c => `<i style="background:${c}"></i>`).join("")}</div></div>` : ""}`;
}

function alerts(l) {
  const b = broken(l);
  return `${b ? `<div class="alarm red"><p><b>The colours of this look are too strong for the camera.</b> ${b.sure ? `In ${b.light} they come out wrong` : `They can come out wrong, most likely in ${b.light}`}. The photo shows how that looks. No firmware can be built with it.</p><button data-do="weaken">Weaken the colours to fit</button></div>` : ""}${tooStrong(l)}`;
}
function tooStrong(l) {                                       // shown twice: under the photo, and in Advanced while that is open (style.css hides one)
  const s = spoilt(l);
  return `${s.length ? `<div class="alarm amber"><p class="marked">${FAULT}<b>Your Adjustments may be too strong</b></p><ul>${s.map(([, t]) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}`;
}

// ---- Advanced: tweaks ----
function advanced(l) {
  if (l.fixed) return "";
  const off = S.firmware === "ok" ? "" : "disabled", t = tweaksOf(l);
  return `<section class="info" id="advanced" aria-label="Advanced" ${S.advanced ? "" : "hidden"}><div class="top"><b>Advanced</b><button class="link" data-do="basic">Close</button></div>
    <p>Tweak the look before it goes onto the camera. The settings on the camera still work on top of it.${off ? " <b>Choose your firmware file first.</b>" : ""}</p>
    <div class="tweaks">${fitting(l).map(g => `<div><h3>${g}</h3>${g === "Colour filter" ? `<p class="soft">How bright these colours come out. Greys stay as they are.</p>` : ""}${TWEAKS[g].map(([k, name, hint]) => `<label class="${t[k] ? "changed" : ""}"><b>${name}</b><i class="fault" id="f-${k}" ${atFault(l, k) ? "" : "hidden"}>${FAULT}</i><output id="o-${k}">${sign(l.tweaks?.[k] || 0)}</output>
      <input type="range" id="t-${k}" aria-label="${name}" data-tweak="${k}" min="${k === "fade" ? 0 : -10}" max="10" step="1" value="${l.tweaks?.[k] || 0}" ${off}>${hint ? `<small>${hint}</small>` : ""}</label>`).join("")}</div>`).join("")}</div>
    <p id="limited" ${l.tw?.limited && l.tw.key === keyOf(l) ? "" : "hidden"}><b>The camera cannot take all of this.</b> The colours were moved as far as its colour stage allows.</p>
    ${bases(l)}
    <div class="row"><button data-do="reset" ${canReset(l) ? "" : "disabled"}>Reset</button></div>
    <div id="alerts-too" aria-hidden="true">${tooStrong(l)}</div></section>`;
}
const sign = v => v > 0 ? `+${v}` : String(v).replace("-", "−");
function tweak(l, k, v) {
  l.tweaks = {...l.tweaks, [k]: v}; S.unsaved = true;
  if (!v) delete l.tweaks[k];
  l.gaveUp = null;
  $(`o-${k}`).textContent = sign(v); $(`t-${k}`).parentNode.classList.toggle("changed", !!v);
  $("advanced").querySelector("[data-do=reset]").disabled = !canReset(l);
  retweak(l); drawList(); drawFoot();
  if (pending(l)) document.querySelector(".tag.r").textContent = "One moment";
}
async function retweak(l) {                                   // only the newest setting counts: one request at a time, and another one if it has changed since
  if (l.asking || !done(l) || l.fixed) return;
  const me = run;
  let key;
  l.asking = true;
  try {
    await S.core;
    while (me === run && S.core && pending(l)) { const weak = l.weaken; key = keyOf(l); const r = await engine.tweaked(named(l), tweaksOf(l)); if (l.weaken === weak) l.tw = {key, ...r}; }
  } catch (e) { l.gaveUp = key; trouble(e); } finally { l.asking = false; }      // not again for the same settings
  if (me !== run || !S.core) return;
  drawList(); drawFoot();
  if (S.chosen !== l.id || !done(l)) return;
  keep(() => { drawPhoto(l); $("colours").innerHTML = patches(l); });
  $("alerts").innerHTML = alerts(l); if ($("alerts-too")) $("alerts-too").innerHTML = tooStrong(l);
  for (const e of document.querySelectorAll("#advanced .fault")) e.hidden = !atFault(l, e.id.slice(2));
  if ($("limited")) $("limited").hidden = !(tweaked(l) && l.tw?.limited);
}

// ---- the tables for the photos, asked for when a look is shown ----
const ours = {};                                              // of the default looks, packed with the page
function drawPhoto(l) {
  const before = done(l) ? tableOf(l) : null, on = done(l) && tweaked(l), now = on ? l.tw?.table || before : before;
  if (pending(l)) retweak(l);               // the last one stays until the new one is there
  if (now) l.shown = now;
  photo.show($("preview"), {lut: l.from === "default" ? ours[`${l.n} lut`] : l.table, look: now || (done(l) ? l.shown : null), before: on ? before : null, known: !!l.lut, ready: done(l), name: pending(l) ? "One moment" : unchecked(l) ? "Not up to date" : broken(l) ? "Too strong" : l.name || "This look", toned: startsWith(l) !== "none"});
}
function tableOf(l) {
  if (l.from === "default") return ours[l.n];
  if (l.from === "set") return l.table2;
  const k = `${l.blacks} ${l.base}`;
  l.tables ??= {};
  if (l.tables[k] === undefined) {
    l.tables[k] = null;
    engine.table(l.n, l.blacks, l.base).then(t => { l.tables[k] = t; if (S.chosen === l.id) keep(() => drawPhoto(l)); }, e => { delete l.tables[k]; trouble(e); });
  }
  return l.tables[k];
}
async function showOpened() {                                 // looks of an opened look set: their colours need the firmware's tables
  const me = run;
  for (const l of S.looks.filter(l => l.from === "set" && !l.cam && !l.blind)) {
    await S.core;
    if (me !== run || !S.core) return;
    const weak = l.weaken, mine = () => l.weaken === weak;     // weakened or changed back meanwhile: that asks again itself
    try { const {cam, table} = await engine.raw(l.set, l.n, weak); if (mine()) { l.cam = cam; l.table2 = table; } } catch (e) { if (!(e instanceof Refused)) return trouble(e); if (mine()) l.blind = true; }
    drawList(); if (S.chosen === l.id) keep(drawDetail);
  }
}
const scale = now => `<dl class="key">${MATCH.map(([w, , range, text]) => `<div${w === now ? ` aria-current="true"` : ""}><dt class="${{Rough: "amber", Poor: "red"}[w] || "green"}">${w}</dt><dd class="range">${range}</dd><dd>${text}</dd></div>`).join("")}</dl>`;
function key(diff, l) {
  const now = word(diff, l.base, l);
  return `<h3 class="value">LUT Match Value (ΔE₀₀): <span class="${light(diff, l.base, l)}">${diff.toFixed(1)}</span>, ${now.toLowerCase()}</h3>
    ${lost(l.base, l) ? "<p>Monotone has no colours, so the value cannot be a good one for a colour LUT.</p>" : ""}
    ${tweaked(l) ? "<p>This is the value of the look without your tweaks.</p>" : ""}
`;
}
function drawName(l) {
  const fault = nameFault(l), hint = $("name-hint");
  $("name-count").textContent = `${l.name.length} of ${CAMERA.longest}`;
  hint.classList.toggle("wrong", !!fault);
  hint.textContent = fault || (l.name.length > CAMERA.shown ? `The Super Control Panel cuts off names of more than about ${CAMERA.shown} characters. This does no harm.` : "");
}
function doing(l) {
  const p = l.now;
  if (!p?.ready) return "Getting ready.";
  if (p.all === 1) return `Fitting on ${l.want || "Monotone"}.`;
  return `${p.pass === 1 ? "Trying the base modes" : "Second pass, for the lifted blacks"}: ${p.done} of ${p.all} done.`;
}
function told(l) {                                            // only the bars and their words: this comes many times during a fit
  const row = document.querySelector(`[data-look="${l.id}"]`);
  if (row?.querySelector(".wait i")) { row.querySelector(".wait i").style.width = percent(l); row.querySelector(".base").textContent = percent(l); }
  if (S.chosen === l.id && $("fit-bar")) { $("fit-bar").style.width = percent(l); $("fit-bar").parentNode.ariaValueNow = Math.floor(100 * l.part); $("fit-say").textContent = doing(l); }
  if (S.chosen === l.id && isBusy(l)) toldBase(l);
}
function waiting(l) {
  if (l.state === "reading") return `<p>Reading the LUT. The first time takes a few seconds longer, because the page gets its tools ready.</p>`;
  if (l.state === "failed") return `<div><p><b>This LUT could not be fitted.</b> ${esc(l.why)}</p><div class="row" style="margin-top:12px"><button data-do="again">Try again</button></div></div>`;
  if (l.state === "waiting") return `<p>${S.firmware === "ok" ? "This LUT waits for the one before it." : "Choose your firmware file first. The look is worked out with the colour tables in it."}</p>`;
  return `<div><p style="margin-bottom:8px"><span id="fit-say">${doing(l)}</span> You can go on working.</p><div class="big" role="progressbar" aria-label="Fitting" aria-valuenow="${Math.floor(100 * l.part)}"><i id="fit-bar" style="width:${percent(l)}"></i></div></div>`;
}
function choices(l) {                                         // a LUT: what came out. The base mode is chosen in Advanced
  const f = fit(l), best = l.best[l.blacks];
  const web = {"blacks reduced": " Choose Full to keep more of the fade.", "blacks lifted": l.fits.reduced[l.base].blacks === "reduced" ? " Reduced avoids most of it." : ""};
  return `${l.home ? `<p class="soft">${l.home.from === "default" ? "" : "From your look set. "}Fitted again on the base mode ${l.base}.${toning(l)}</p>`
      : `<p><b>Base mode: ${l.base}.</b> ${l.base === best ? "This is the best match for this LUT." : `The best match for this LUT is ${best}.`} You can change it in Advanced.${toning(l)}</p>`}
    ${l.fits.reduced[l.base].blacks === "reduced" ? `<div class="row"><h3>Lifted blacks</h3><span class="pick" role="group" aria-label="Lifted blacks">${["reduced", "full"].map(b => `<label><input type="radio" name="blacks" value="${b}" ${b === l.blacks ? "checked" : ""}>${b === "full" ? "Full" : "Reduced"}</label>`).join("")}</span></div>` : ""}
    ${f.notes.length ? `<ul class="notes">${f.notes.map(([c, t]) => `<li class="${["log", "colours lost", "poor"].includes(c) ? "loud" : ""}">${esc(t + (web[c] || ""))}</li>`).join("")}</ul>` : ""}`;
}

// ---- Advanced: the base mode ----
// A look that is not the user's LUT can move, too, if its LUT is one of ours (l.of = the default look it belongs to): it is fitted again from that LUT.
// l.home = what it was before; choosing that base mode again brings exactly that back. l.kept = the fits, for the next change
const HOME = ["from", "n", "set", "base", "blacks", "diff", "cam", "file", "state"];
const before = l => Object.fromEntries(Object.entries(defaults.find(d => d.slot === l.of)?.every || {}).map(([b, diff]) => [b, {diff}]));      // the default looks have been fitted on all of them beforehand
function bases(l) {
  if (!own(l) && !l.of) return `<h3>Base mode</h3><p class="soft">${l.base}. To change it, add the LUT again.</p>`;
  const first = l.home || (own(l) ? null : l), fits = own(l) ? l.fits : l.kept?.fits, all = {...before(l), ...fits?.[own(l) ? l.blacks : "reduced"]};
  if (first) all[first.base] = {diff: first.diff};
  const best = first ? first.base : l.best[l.blacks], off = S.firmware === "ok" ? "" : "disabled";
  const order = [...BASES].sort((a, b) => (b === best) - (a === best) || (all[a]?.diff ?? 99) - (all[b]?.diff ?? 99));
  return `<fieldset class="bases"><legend>Base mode</legend>${order.map(b => { const d = all[b]?.diff; return `<label><input type="radio" name="base" value="${b}" ${b === l.base ? "checked" : ""} ${off}><b>${b}</b>
      ${d != null ? `<span class="bar"><i style="width:${Math.min(100, d * 20)}%"></i></span><b class="num ${light(d, b, l)}">${d.toFixed(1)}</b><span>${word(d, b, l)}</span>` : `<span class="bar"></span><b class="num">–</b><span>${all[b] ? "" : "Not tried"}</span>`}</label>`; }).join("")}
      <small><b>${first ? `The look comes on ${best}.` : `Best match for this LUT: ${best}.`}</b> A shorter bar is better.${order.some(b => !all[b]) ? " Choose a base mode that was not tried, and the look is fitted on it. This can take half a minute." : ""}</small></fieldset>`;
}
function goHome(l) {
  l.kept = {n: l.n, bytes: l.bytes, fits: l.fits, best: l.best, neutral: l.neutral, file: l.file};
  for (const k of HOME) l[k] = l.home[k];
  l.home = null;
}
function putBack(l, was) {                                     // Undo of Reset and of Weaken. The name and the slot are not theirs, and whatever is still working for this look must not write into it
  const {name, slot, asking} = l;
  for (const k of Object.keys(l)) delete l[k];
  Object.assign(l, was, {name, slot, asking, job: {}});
}
async function setBase(l, base) {
  S.unsaved = true;
  refocus = document.activeElement?.name === "base" ? l : null;      // the keyboard focus goes with the list; drawDetail puts it back when the look is ready
  if (l.home?.base === base) goHome(l);
  else if (!own(l)) {
    l.home = Object.fromEntries(HOME.map(k => [k, l[k]])); l.from = "lut"; l.blacks = "reduced"; l.want = base;
    if (l.kept) Object.assign(l, l.kept, {state: "done"});
    else {
      const d = defaults.find(d => d.slot === l.of), s = S, job = l.job = {}, n = S.next++;
      l.n = n; l.file = d.file; l.state = "reading"; l.part = 0; draw();
      try {
        const r = await fetch(`looks/luts/${d.file}`);
        if (!r.ok) throw new Error(`${d.file}: ${r.status}`);
        const bytes = new Uint8Array(await r.arrayBuffer()), {colours, table} = await engine.lut(n, d.file, bytes);
        if (l.job !== job) return void engine.ask("forget", n).catch(() => {});
        l.bytes = bytes; l.lut = colours; l.table = table; l.state = "waiting";
      } catch (e) { if (l.job !== job) return; goHome(l); l.kept = null; if (s === S) draw(); return trouble(e); }
      if (s === S) { show(l); fitAll(); }
      return;
    }
  }
  if (own(l)) {
    if (!l.fits[l.blacks][base]) { l.want = base; l.state = "waiting"; show(l); return void fitAll(); }
    l.base = base; l.want = null;
  }
  if (!S.byHand) group();
  keep(draw);
}
const canReset = l => Object.keys(l.tweaks || {}).length > 0 || !!l.home || (own(l) && l.base !== l.best[l.blacks]);

function drawFoot() {
  const open = S.looks.filter(l => !done(l)).length, fault = S.looks.find(nameFault), strong = S.looks.find(broken), wait = S.firmware === "ok" ? S.looks.filter(pending) : [];
  const why = S.firmware !== "ok" ? "Choose your firmware file first." : !S.looks.length ? "Add at least one look." : open ? `${open === 1 ? "One LUT is" : open + " LUTs are"} not ready yet.` : fault ? `Check the name of look ${S.looks.indexOf(fault) + 1}.` : strong ? `The colours of look ${S.looks.indexOf(strong) + 1} are too strong for the camera.` : wait.length ? "Working out your adjustments. One moment." : "";
  if (S.core) wait.forEach(retweak);
  $("state").textContent = why || `${S.looks.length} looks, ready to build.`;
  $("build").disabled = !!why;
}
function toast(text, undo) {
  clearTimeout(toastTimer);
  $("toast").innerHTML = `<span>${esc(text)}</span>${undo ? `<button class="link">Undo</button>` : ""}`;
  if (undo) $("toast").querySelector("button").onclick = () => { undo(); $("toast").innerHTML = ""; };
  toastTimer = setTimeout(() => $("toast").innerHTML = "", 7000);
}
function dialog(html) { $("dialog").innerHTML = html; if (!$("dialog").open) $("dialog").showModal(); }
const close = () => $("dialog").close();
$("dialog").addEventListener("close", () => {                 // also with Esc, which a page cannot always hold back
  engine?.stop();                                             // a build that is running ends
  if ($("dialog").open) return;
  if (zip && !zip.saved) dialog(`<h2>The zip has not been saved yet.</h2><p>If you close this dialog without saving, the new firmware file will disappear in a puff of smoke.</p>
    <div class="row"><button class="primary" data-do="savezip">Save zip</button><button data-do="dropzip">Close without saving</button></div>`);
  else zip = null;                                            // never offered again after a later build
});
const closed = () => new Promise(r => $("dialog").addEventListener("close", function f() { if (!$("dialog").open) { $("dialog").removeEventListener("close", f); r(); } }));
async function question(html) {                               // true: the button data-do="yes". Close, Esc and anything else: no
  const d = $("dialog");
  d.returnValue = ""; dialog(html); d.querySelector("[data-do=close]").focus();
  await closed();
  return d.returnValue === "yes";
}
function trouble(e) {                                         // something nobody can put right on the page
  if (e?.message === "stopped") return;
  console.warn(e);
  dialog(e instanceof NoMemory ? `<h2>Not enough memory</h2><p>Close other tabs and programs, then reload this page. Save your look set first, if that still works.</p><div class="row"><button data-do="close">Close</button></div>`
    : `<h2>Something went wrong</h2><p>${esc(e?.message || e)}</p><p class="soft">Reload the page and try again. Save your look set first, if that still works.</p><div class="row"><button data-do="close">Close</button></div>`);
}
const clean = t => t.replace(/^./, c => c.toUpperCase()).replace(/([^.])$/, "$1.");

// ---- the firmware file ----
async function takeFirmware(file) {
  const me = run, turn = S.turn = (S.turn || 0) + 1, late = () => me !== run || S.turn !== turn;
  const bad = (how = "bad") => { S.firmware = how; S.bad = file.name; draw(); };
  S.firmware = "checking"; drawTop(); drawFoot();
  if (file.size !== CAMERA.size) return bad();
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { return late() || bad("unread"); }
  const hash = await sha256(bytes);
  if (late()) return;
  if (hash !== CAMERA.sha256) return bad();
  S.firmware = "ok"; S.file = file; draw();
  S.core ??= engine.firmware(bytes).catch(e => { S.core = null; S.firmware = "none"; draw(); trouble(e); throw e; });
  S.core.then(() => { fitAll(); showOpened(); S.looks.filter(tweaked).forEach(retweak); engine.ask("warm").catch(() => {}); }, () => {});      // warm: the slow part of the first tweak
}

// ---- fitting, one LUT after the other; the base modes of one LUT at the same time ----
async function fitAll() {
  if (S.busy || !S.core) return;
  const me = run, s = S;
  s.busy = true;
  try { await s.core; } catch { s.busy = false; return; }
  for (let l; me === run && (l = s.looks.find(x => x.state === "waiting"));) {
    const job = l.job = {}, mine = () => l.job === job, take = r => { if (mine()) Object.assign(l, r); };
    l.state = "fitting"; l.part = 0; l.now = null; show(l);
    try {
      let from = 0, to = l.want && !l.fits ? .75 : 1;             // a base mode outside the usual ones comes after them
      const tell = p => { if (!mine()) return; l.now = p; l.part = Math.max(l.part, from + (to - from) * p.part); if (me === run && s.looks.includes(l)) told(l); };
      if (!l.fits) take(await engine.fit(l.n, l.bytes, null, tell));
      from = l.part; to = 1;
      if (mine() && l.want && !l.fits[l.blacks][l.want]) take(await engine.fit(l.n, l.bytes, l.want, tell));
      if (!mine()) continue;
      l.state = "done"; l.base = l.want || l.best[l.blacks];
    } catch (e) { if (!mine()) continue; console.warn(e); l.state = "failed"; l.why = e instanceof NoMemory ? "There is not enough memory. Close other tabs and programs." : clean(e.message); if (l.home) { const t = l.why; goHome(l); l.kept = null; toast(t); } }
    l.want = null;
    if (me !== run) return;
    if (!s.byHand) group();
    show(l, true);
  }
  s.busy = false;
}
function show(l, all) { drawList(); drawFoot(); if (S.chosen === l.id || all) keep(drawDetail); }
function keep(f) {                                            // somebody may be typing a name or using the keyboard while something gets ready
  const a = document.activeElement, at = a?.id === "name" && a.selectionStart, d = a?.dataset || {};
  const where = a?.id && a !== document.body ? `#${a.id}` : d.do ? `[data-do=${d.do}]` : d.photo ? `[data-photo="${d.photo}"]` : a?.name && a.type === "radio" ? `input[name=${a.name}][value="${a.value}"]` : "";
  f();
  const b = where && !a.isConnected && $("detail").querySelector(where);
  if (b) { b.focus({preventScroll: true}); if (at !== false) b.setSelectionRange(at, at); }
}
async function add(file, instead) {
  const l = {id: S.next++, slot: instead ? instead.slot : freeSlot(), from: "lut", file: file.name, name: nameFrom(file.name), base: "", blacks: "reduced", state: "reading", part: 0}, s = S;
  l.n = l.id;
  if (instead) S.looks[S.looks.indexOf(instead)] = l; else S.looks.push(l);
  for (let n = 2, t = l.name; nameFault(l) && n < 19; n++) l.name = `${t.slice(0, 17).trim()} ${n}`.trim();
  S.chosen = l.id; S.unsaved = true; draw();
  try {
    if (file.size > 100 << 20) throw new Refused("the file is too large for a .cube file");
    l.bytes = await file.arrayBuffer().then(b => new Uint8Array(b), () => { throw new Refused("the file could not be read"); });
    const {colours, table} = await engine.lut(l.n, file.name, l.bytes);
    l.lut = colours; l.table = table; l.state = "waiting";
  } catch (e) {
    const i = s.looks.indexOf(l);
    if (i >= 0) { if (instead) s.looks[i] = instead; else s.looks.splice(i, 1); }
    if (s === S) { if (S.chosen === l.id) S.chosen = (instead || S.looks[i] || S.looks[i - 1])?.id; draw(); }
    if (e instanceof Refused) return e.message;
    trouble(e); return;
  }
  if (s === S && s.looks.includes(l)) show(l);
}
async function addAll(files, instead) {
  const faults = [], s = S, todo = [], free = () => s === S && (instead ? true : S.looks.length < CAMERA.slots);
  for (const f of files) {
    if (/\.xmp$/i.test(f.name)) faults.push([f.name, "most .xmp files hold slider settings, not a LUT. A 3D .cube file is needed"]);
    else todo.push(f);
  }
  if (todo.length && free() && phone()) { document.body.classList.add("one"); scrollTo(0, 0); }
  const next = async () => {                                  // a file that cannot be used gives its slot to the next one
    while (todo.length && free()) { const f = todo.shift(), fault = await add(f, instead); if (fault) faults.push([f.name, fault]); else fitAll(); if (instead) return; }
  };
  await Promise.all(Array.from({length: instead ? 1 : Math.min(todo.length, CAMERA.slots - S.looks.length)}, next));
  const more = instead ? [] : todo.map(f => f.name);
  if (s !== S || !(faults.length || more.length)) return;
  if (phone() && !look(S.chosen)?.lut) document.body.classList.remove("one");
  dialog(`${faults.map(([n, t]) => `<div><h2>${esc(n)} cannot be used</h2><p>${esc(clean(t))}</p></div>`).join("")}
    ${faults.some(f => f[1].includes("1D")) ? `<p class="soft">Most programs offer 3D when you export the LUT, often as 17, 33 or 65 points.</p>` : ""}
    ${more.length ? `<div><h2>No slot left</h2><p>${more.map(esc).join(", ")} ${more.length === 1 ? "was" : "were"} not added. All ${CAMERA.slots} slots are taken.</p></div>` : ""}
    <div class="row">${faults.length ? `<button class="primary" data-do="${instead ? "replace" : "add"}">Choose another file</button>` : ""}<button data-do="close">Close</button></div>`);
}

// ---- what the buttons do ----
function pick(multiple, then) {                               // no filter on the name: phones grey out files they do not know
  const i = Object.assign(document.createElement("input"), {type: "file", multiple});
  i.onchange = () => { if (i.files.length) then([...i.files]); };
  i.click();
}
function pickLuts(instead) { if ($("dialog").open) close(); pick(!instead, f => addAll(f, instead)); }

// ---- look sets ----
async function openSet(file) {
  const s = S;
  let r;
  toast("Opening your look set");
  try {
    if (file.size > 8 << 20) throw new Refused("This file is not a look set.");
    r = await engine.openSet(new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    $("toast").innerHTML = "";
    return e instanceof Refused ? dialog(`<h2>${esc(file.name)} cannot be opened</h2><p>${esc(clean(e.message))}</p><div class="row"><button data-do="close">Close</button></div>`) : trouble(e);
  }
  while ($("dialog").open) await closed();                    // a build that is running, and its file, come first
  if (s === S && S.unsaved) {
    $("toast").innerHTML = "";
    if (!await question(`<h2>Open ${esc(file.name)}?</h2><p>Your changes have not been saved. Opening this look set will replace all looks on the page, any current changes will be lost.</p>
      <div class="row"><button data-do="yes">Open and lose changes</button><button data-do="close">Cancel</button></div>`)) return;
  }
  if (s !== S) return;
  const before = [S.looks, S.byHand, S.chosen, S.set, S.unsaved];
  S.looks = r.looks.map(l => l.default ? {...defaults.find(d => d.slot === l.default), id: S.next++, slot: l.slot, name: l.name, from: "default", n: l.default, of: l.default, tweaks: l.tweaks} : {...l, id: S.next++, from: "set", set: r.set, n: l.slot});
  S.byHand = r.by_hand; S.set = r.set; S.chosen = S.looks[0].id; S.unsaved = false; document.body.classList.remove("one"); draw(); showOpened(); S.looks.filter(tweaked).forEach(retweak);
  toast(`${r.looks.length} looks opened`, () => { [S.looks, S.byHand, S.chosen, S.set, S.unsaved] = before; if (!S.byHand) group(); draw(); fitAll(); });
}
const written = () => engine.ask("write_set", S.looks.map(l => ({...named(l), tweaks: tweaksOf(l)})), S.byHand, S.set);
function give(blob, name) {
  const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(blob), download: name});
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function saveSet() {
  const fault = S.looks.find(nameFault);
  if (!S.looks.length) return toast("There are no looks to save.");
  if (S.looks.some(l => !done(l))) return toast("Wait until every LUT is ready, then save.");
  if (fault) return toast(`Check the name of look ${S.looks.indexOf(fault) + 1}.`);
  const s = S;
  toast("Saving your look set");
  try { give(new Blob([await written()], {type: "application/json"}), "my-looks.json"); s.unsaved = false; toast("Look set saved as my-looks.json"); } catch (e) { trouble(e); }
}
function move(l, to) {
  S.looks.splice(S.looks.indexOf(l), 1); S.looks.splice(to, 0, l);
  S.byHand = S.unsaved = true; drawList(); drawFoot();
}
const DISCLAIMER = [                                          // the text of docs/DISCLAIMER.md in the public repository: change both
  "Asclepius is unofficial. It is not affiliated with, endorsed by or supported by OM Digital Solutions or Olympus.",
  "<b>Flashing modified firmware can permanently break your camera.</b>",
  "It has been tested on <b>one camera, by one person</b>. Best efforts have been made to find bugs, but some may remain.",
  "Recovery from a bad modified firmware has not been proven.",
  "Flashing it is likely to affect your warranty and may affect whether a repairer will take the camera.",
  "It comes with <b>no warranty of any kind</b>. You use it entirely at your own risk. See sections 15 and 16 of the licence (GPL-3.0).",
  "Do not use it for work you cannot afford to lose. Test it before relying on it."
];
function askBuild() {
  dialog(`<h2>Build firmware for the ${CAMERA.name}</h2><p>${S.looks.length} looks. This usually takes 30 seconds to a minute, depending on your computer.</p>
    ${S.looks.some(l => spoilt(l).length) ? `<div class="alarm amber"><p class="marked">${FAULT}<b>Some look adjustments generated warnings:</b></p><ul>${S.looks.filter(l => spoilt(l).length).map(l => `<li><b>${esc(l.name)}:</b> ${spoilt(l).map(x => esc(x[1])).join(". ")}</li>`).join("")}</ul></div>` : ""}
    ${S.looks.some(unchecked) ? `<div class="alarm amber unchecked"><p class="marked">${FAULT}<b>Some adjustments could not be checked for problems:</b></p><ul>${S.looks.filter(unchecked).map(l => `<li>${esc(l.name)}</li>`).join("")}</ul></div>` : ""}
    <label class="check"><input type="checkbox" id="reset"><b>Reset all look settings after flashing</b><small>Clears the settings you made on the camera, such as contrast or grain, for every look and for the camera's own picture modes: Vivid, Natural, Muted, Portrait and Monotone. This cannot be undone. A slot with a new look is always reset.</small></label>
    <p id="reset-hint" hidden>After flashing, switch on, set the dial to P, A, S or M and select a picture mode once. This finishes the reset.</p>
    <details class="info" id="disclaimer"><summary>Disclaimer</summary><ul>${DISCLAIMER.map(t => `<li>${t}</li>`).join("")}</ul><p>If you are not comfortable with any of this, do not build or flash it.</p></details>
    <label class="check"><input type="checkbox" id="accept"><b>I have read and understood the disclaimer and understand that flashing unofficial firmware carries risks. I accept sole responsibility for any problems that may arise as a result.</b></label>
    <div class="row"><button class="primary" data-do="make" disabled>Build firmware</button><button data-do="close">Cancel</button></div>`);
  $("dialog").onclick = null;
  $("accept").onchange = e => $("dialog").querySelector("[data-do=make]").disabled = !e.target.checked;
  $("reset").onchange = e => $("reset-hint").hidden = !e.target.checked;
}
async function make() {
  if (!$("accept")?.checked) return;                          // no build without the tick, however this was called. The engine asks for it, too
  const reset = $("reset").checked, tested = flash === "tested", file = S.file, me = run;
  dialog(`<h2>Building</h2><p id="build-say">Getting the tools ready</p><div class="big" role="progressbar" aria-label="Building"><i id="build-bar" style="width:0"></i></div><p class="soft">This usually takes 30 seconds to a minute, depending on your computer.</p><div class="row"><button data-do="close">Cancel</button></div>`);
  let most = 0;
  const tell = (part, label) => {
    const bar = $("build-bar");
    if (!bar) return;
    most = Math.max(most, part); bar.style.width = `${100 * most}%`; bar.parentNode.ariaValueNow = Math.floor(100 * most);
    if (label) $("build-say").textContent = `${label} (${Math.floor(100 * most)}%)`;
  };
  let r;
  try { r = await engine.build(true, written(), reset, tested, file, tell); }
  catch (e) {
    if (me !== run || e.message === "stopped") return;
    if (e instanceof Refused) return dialog(`<h2>The firmware file was not built</h2><p>${esc(clean(e.message))}</p><div class="row"><button data-do="close">Close</button></div>`);
    if (e.name === "NotReadableError" || e.name === "NotFoundError") { close(); S.firmware = "unread"; S.bad = file.name; return draw(); }
    return trouble(e);
  }
  if (me !== run || !$("dialog").open) return;
  zip = {blob: r.zip, saved: false};
  dialog(`<h2>The firmware file is ready</h2>
    ${tested ? `<p>Modified firmware can brick a camera. ${r.release ? `This is the same file as the release ${esc(r.release)}, which was tested on a camera.` : "This set of looks has not been tried on a camera."}</p>`
      : `<p class="stop"><b>Do not flash this file.</b> No firmware built on this page has been tested on a camera yet.</p>`}
    <div><h3>In the zip</h3><ul><li><b>DCOLYMP</b>: the new firmware</li><li><b>RESTORE</b>: your official firmware, to go back</li><li><b>my-looks.json</b>: your look set, to go on with it later</li><li><b>HOW-TO.txt</b></li></ul></div>
    ${tested ? `<div><h3>To flash</h3><ol><li>Charge the battery fully.</li><li>Copy the folder DCOLYMP to an empty SD card.</li><li>With the camera off, hold OK and switch it on.</li><li>Wait until the lamp blinks fast. Do not switch off before that.</li></ol></div>` : ""}
    ${reset ? "<p>After flashing, set the dial to P, A, S or M and select a picture mode once. This finishes the reset.</p>" : ""}
    ${r.notes.length ? `<div><h3>Good to know</h3><ul>${r.notes.map(t => `<li>${esc(clean(t))}</li>`).join("")}</ul></div>` : ""}
    <p class="soft">SHA-256 of the new file<br><code id="sha">${esc(r.sha)}</code></p>
    <div class="row"><button class="primary" data-do="download">Save zip</button><button data-do="close">Close</button></div>`);
}
const DO = {
  firmware: () => pick(false, ([f]) => takeFirmware(f)),
  add: () => pickLuts(), replace: () => pickLuts(look(S.chosen)), close,
  reset() {                                                   // all of Advanced
    const l = look(S.chosen), was = {...l}, hand = S.byHand;
    l.tweaks = {}; S.unsaved = true;
    if (l.home) goHome(l); else if (own(l)) l.base = l.best[l.blacks];
    if (!S.byHand) group();
    draw();
    toast("Advanced reset", () => { putBack(l, was); S.unsaved = true; S.byHand = hand; if (!hand) group(); draw(); });
  },
  weaken() {
    const l = look(S.chosen), was = {...l};
    Object.assign(l, {weaken: true, broken: null, cam: null, table2: null, shown: null, tw: null, tables: {}}); S.unsaved = true; draw(); showOpened();
    toast("Colours weakened", () => { putBack(l, was); S.unsaved = true; if (!S.byHand) group(); draw(); showOpened(); });
  },
  again() { const l = look(S.chosen); l.state = "waiting"; show(l); fitAll(); },
  basic() { setMode(false); },
  back() { document.body.classList.remove("one"); document.querySelector(`[data-look="${S.chosen}"]`)?.scrollIntoView({block: "center"}); },
  up() { const l = look(S.chosen); move(l, S.looks.indexOf(l) - 1); drawDetail(); $("detail").querySelector("[data-do=up]").focus(); },
  down() { const l = look(S.chosen); move(l, S.looks.indexOf(l) + 1); drawDetail(); $("detail").querySelector("[data-do=down]").focus(); },
  remove(id = S.chosen) {
    const l = look(id), i = S.looks.indexOf(l), shown = id === S.chosen;
    S.looks.splice(i, 1); if (shown) S.chosen = (S.looks[i] || S.looks[i - 1])?.id; S.unsaved = true; document.body.classList.remove("one"); draw();
    const s = S;
    const later = own(l) && setTimeout(() => { if (s === S && !s.looks.includes(l)) engine.ask("forget", l.n).catch(() => {}); }, 30000);
    toast(`${l.name} removed`, () => {
      if (S !== s) return;
      if (S.looks.length >= CAMERA.slots) return toast("All slots are taken now. Remove another look first.");
      clearTimeout(later);                                    // from now on another Undo may bring it back, too
      if (S.looks.some(o => o.slot === l.slot)) l.slot = freeSlot();
      S.looks.splice(Math.min(i, S.looks.length), 0, l); if (shown || !look(S.chosen)) S.chosen = l.id; S.unsaved = true; if (!S.byHand) group(); draw(); fitAll();
    });
  },
  yes: () => $("dialog").close("yes"),
  make, download() { give(zip.blob, `asclepius-${CAMERA.id}.zip`); zip.saved = true; S.unsaved = false; },
  savezip() { DO.download(); close(); }, dropzip() { zip = null; close(); }
};
document.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.do) DO[b.dataset.do]();
  if (b.dataset.out) { const at = [...document.querySelectorAll(".out")].indexOf(b); DO.remove(+b.dataset.out); const next = document.querySelectorAll(".out"); next[Math.min(at, next.length - 1)]?.focus({preventScroll: true}); }
  if (b.dataset.look) { S.chosen = +b.dataset.look; document.body.classList.add("one"); drawList(); drawDetail(); if (phone()) { scrollTo(0, 0); if (S.advanced) photoInView(); } else document.querySelector(`[data-look="${S.chosen}"]`).focus(); }
});
document.addEventListener("input", e => {
  const l = look(S.chosen), t = e.target;
  if (t.id === "which") { CAMERA = CAMERAS.find(c => c.id === t.value); return void boot(); }
  if (t.dataset.tweak) tweak(l, t.dataset.tweak, t.type === "range" ? +t.value : t.value);
  if (t.id === "name") { l.name = t.value; S.unsaved = true; drawName(l); drawList(); drawFoot(); const tag = document.querySelector(".tag.r"); if (!["LUT", "One moment", "Not up to date"].includes(tag.textContent)) tag.textContent = l.name || "This look"; }
  if (t.name === "mode") setMode(t.value === "Advanced");
  if (["base", "blacks"].includes(t.name)) {
    S.unsaved = true;
    if (t.name === "base") return void setBase(l, t.value);
    l[t.name] = t.value;
    const at = `input[name=${t.name}][value="${t.value}"]`; drawList(); drawDetail(); $("detail").querySelector(at).focus();
  }
});
function setMode(advanced) {
  S.advanced = advanced;
  const a = $("advanced"); a.hidden = !advanced; a.classList.toggle("slide", advanced);
  document.querySelector(`[name=mode][value=${advanced ? "Advanced" : "Basic"}]`).checked = true;
  if (advanced) photoInView();
}
function photoInView() {                                      // beside (phone: above) the sliders, so that both can be seen
  const r = document.querySelector("#preview .stage")?.getBoundingClientRect();
  if (phone() || !r || r.top < 0 || r.bottom > innerHeight * .9) $(phone() ? "preview" : "detail").scrollIntoView({block: "start"});
}
$("group").onclick = () => { S.byHand = false; S.unsaved = true; group(); drawList(); drawDetail(); };
$("build").onclick = askBuild;
$("open-set").onclick = () => pick(false, ([f]) => openSet(f));
$("save-set").onclick = saveSet;
for (const e of ["focusin", "pointerdown"]) addEventListener(e, () => refocus = null);      // moved on to something else
addEventListener("beforeunload", e => { if (S?.unsaved || (zip && !zip.saved)) e.preventDefault(); });

$("looks").addEventListener("keydown", e => {                 // the same without a mouse
  const b = e.target.closest(".look"), by = {ArrowUp: -1, ArrowDown: 1}[e.key];
  if (!b || !by || !e.altKey) return;
  e.preventDefault();
  const l = look(+b.dataset.look), to = S.looks.indexOf(l) + by;
  if (to >= 0 && to < S.looks.length) { move(l, to); drawDetail(); document.querySelector(`[data-look="${l.id}"]`).focus(); }
});
// ---- drag: looks in the list, files onto the page ----
let held;                                                     // a look being dragged
$("looks").addEventListener("dragstart", e => { held = +e.target.closest("li").dataset.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); });
$("looks").addEventListener("dragover", e => { if (held == null) return; e.preventDefault(); document.querySelectorAll("#looks .over").forEach(x => x.classList.remove("over")); e.target.closest("li")?.classList.add("over"); });
$("looks").addEventListener("drop", e => { const li = e.target.closest("li"); if (held == null || !li) return; e.preventDefault(); const l = look(held), to = look(+li.dataset.id); held = null; if (l !== to) { move(l, S.looks.indexOf(to)); drawDetail(); } });
$("looks").addEventListener("dragend", () => { held = null; document.querySelectorAll("#looks .over").forEach(x => x.classList.remove("over")); });
addEventListener("dragover", e => { if (held == null) { e.preventDefault(); $("drop").classList.add("over"); } });
addEventListener("dragleave", () => $("drop").classList.remove("over"));
addEventListener("drop", e => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); $("drop").classList.remove("over");
  if ($("dialog").open) return;
  const files = [...e.dataTransfer.files], is = (f, ...x) => x.some(y => f.name.toLowerCase().endsWith(y));
  const pictures = files.filter(f => f.type.startsWith("image/") || is(f, ".orf", ".dng")), luts = files.filter(f => is(f, ".cube", ".xmp") && f.size !== CAMERA.size);      // the firmware file is known by its size and then its hash, never by its name
  const fw = files.find(f => f.size === CAMERA.size || is(f, ".bin")), set = files.find(f => is(f, ".json")), rest = files.filter(f => ![...pictures, ...luts, fw, set].includes(f));
  if (fw) takeFirmware(fw);
  if (set) openSet(set);
  if (pictures.length) photo.add(pictures);
  if (luts.length) addAll(luts);
  if (rest.length) toast(`${rest[0].name}: this page reads .cube files, photos, look sets and the firmware file.`);
});

async function boot() {
  BASES = CAMERA.bases;
  engine?.python?.end(); engine?.rest(); engine = new Engine(CAMERA);
  [defaults] = await Promise.all([get(CAMERA.looks)]);
  flash = "untested";                                         // anything but a clear "tested" keeps the warning
  try { if ((await get("status.json", {cache: "no-store"}))[CAMERA.id].flash === "tested") flash = "tested"; } catch { /* stays untested */ }
  $("version").textContent = CAMERA.version || "";
  start();
  await Promise.all((await get(CAMERA.tables)).map(async ([k, v]) => {
    const t = new Uint8Array(await new Response(new Blob([Uint8Array.from(atob(v), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    for (let i = 3; i < t.length; i++) t[i] += t[i - 3];      // packed as differences
    ours[k] = t;
  }));
  keep(() => drawPhoto(look(S.chosen)));
}
photo.setup({say: toast, redraw: () => keep(drawDetail)});
$("scale").innerHTML = scale();
try { CAMERAS = await get("cameras.json", {cache: "no-store"}); CAMERA = CAMERAS[0]; await boot(); }
catch (e) { console.warn(e); $("warning").textContent = "The page could not be loaded completely. Reload it."; }
