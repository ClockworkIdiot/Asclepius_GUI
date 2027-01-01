// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 ClockworkIdiot
// The log reader's page. The file is read here in the browser and goes nowhere.
import {read, text, sentence, levelName, NotALog} from "./log-decode.js";

const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const PAGE = 500;                                             // rows at a time
let legend = {tags: {}}, log, file, names = {}, session = 0, many = PAGE, turn = 0;

function toast(t) { $("toast").innerHTML = `<span>${esc(t)}</span>`; clearTimeout(toast.timer); toast.timer = setTimeout(() => $("toast").innerHTML = "", 6000); }
function pick(then) { const i = Object.assign(document.createElement("input"), {type: "file"}); i.onchange = () => i.files[0] && then(i.files[0]); i.click(); }

async function open(f) {
  const me = ++turn;
  let why = "", got;
  try {
    if (f.size > 64 << 20) throw new NotALog();
    got = read(new Uint8Array(await f.arrayBuffer()));
    if (got.probe) why = "This log is from an early test version. There is nothing to show in it.";
  } catch (e) { why = e instanceof NotALog ? "This is not a diagnostic log. Choose EPL8LOG.DAT from the camera's memory card." : "The file could not be read. Check that it is still there, then choose it again."; }
  if (me !== turn) return;
  $("fault").hidden = !why; $("fault").textContent = why && `${f.name}: ${why}`;
  if (why) { $("result").hidden = true; log = null; return; }
  log = got; file = f.name; session = log.sessions.length - 1; many = PAGE;      // the newest one first
  $("session").innerHTML = log.sessions.map((s, i) => `<option value="${i}">${i + 1} of ${log.sessions.length}${i === log.sessions.length - 1 && i ? " (newest)" : ""}, ${s.records.length} events</option>`).join("");
  $("session").value = session; $("find").value = ""; $("level").value = "all"; $("result").hidden = false;
  draw();
}
async function openSet(f) {
  try {
    const looks = JSON.parse(await f.text()).looks;
    names = Object.fromEntries(looks.map(l => [l.slot, String(l.name)]));
    toast("Look names added"); if (log) draw();
  } catch { toast(`${f.name} is not a look set.`); }
}

function draw() {
  const s = log.sessions[session], gaps = s.records.filter(r => r.gap).length, all = s.records.map((r, i) => ({...r, i, ...sentence(r, legend.tags, names)})), number = l => all.filter(r => r.level === l).length, warnings = number("warning"), errors = number("error");
  const notes = [s.dropped && `The log was full: ${s.dropped} events before this start were not kept.`, s.fails && `The card could not be opened ${s.fails} times before this start.`, gaps && `${gaps} ${gaps === 1 ? "place has" : "places have"} missing events.`].filter(Boolean);
  const sum = [errors + gaps && `${errors + gaps} ${errors + gaps === 1 ? "error" : "errors"}`, warnings && `${warnings} ${warnings === 1 ? "warning" : "warnings"}`].filter(Boolean).join(", ") || "No errors or warnings";
  $("about").innerHTML = `<b>${esc(file)}</b>, log level ${levelName(s.level)}. <b>${sum}.</b> ${esc(notes.join(" "))}`;
  const raw = $("raw").checked, words = $("find").value.toLowerCase().split(/\s+/).filter(Boolean), level = $("level").value;
  const rows = all.filter(r => (level === "all" || (level === "basic" ? !(r.tag & 0x8000) : r.gap || r.level === "error" || (level === "warning" && r.level === "warning"))) && words.every(w => `${r.what} ${r.more} 0x${r.tag.toString(16).padStart(4, "0")}`.toLowerCase().includes(w)));
  const only = level === "warning" || level === "error";      // then a gap is shown without the ordinary event behind it
  $("found").textContent = rows.length === all.length ? `${all.length} events` : `${rows.length} of ${all.length} events`;
  $("events").classList.toggle("raw", raw);
  $("events").innerHTML = rows.slice(0, many).map(r => `${r.gap ? `<li class="l-error"><span></span><b>Events are missing here</b><span></span><em>Error</em></li>` : ""}${only && (r.level === "info" || (level === "error" && r.level !== "error")) ? "" : `<li class="l-${r.level}"><span class="no">${r.i}</span><b>${esc(r.what)}</b><span>${esc(r.more)}</span><em>${{info: "Info", warning: "Warning", error: "Error"}[r.level]}</em>
    ${raw ? `<code title="${esc(legend.tags[`0x${r.tag.toString(16).padStart(4, "0")}`] ?? "")}">0x${r.tag.toString(16).padStart(4, "0")} 0x${r.value.toString(16).padStart(8, "0")}</code>` : ""}</li>`}`).join("") || `<li><span></span><span>Nothing found.</span></li>`;
  $("more").hidden = rows.length <= many; $("more").textContent = `Show ${Math.min(PAGE, rows.length - many)} more`;
}

$("choose").onclick = () => pick(open);
$("names").onclick = () => pick(openSet);
$("more").onclick = () => { many += PAGE; draw(); };
$("session").onchange = e => { session = +e.target.value; many = PAGE; draw(); };
for (const id of ["level", "find", "raw"]) $(id).oninput = () => { many = PAGE; draw(); };
$("save").onclick = () => {
  const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(new Blob([text(log, legend.tags)], {type: "text/plain"})), download: `${file.replace(/\.[^.]*$/, "")}.txt`});
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
addEventListener("dragover", e => { e.preventDefault(); $("start").classList.add("over"); });
addEventListener("dragleave", () => $("start").classList.remove("over"));
addEventListener("drop", e => { e.preventDefault(); $("start").classList.remove("over"); const f = e.dataTransfer?.files[0]; if (f) (/\.json$/i.test(f.name) ? openSet : open)(f); });
try { const r = await fetch("log-tags.json", {cache: "no-store"}); if (!r.ok) throw 0; legend = await r.json(); $("choose").disabled = false; }
catch { $("fault").hidden = false; $("fault").textContent = "The page could not be loaded completely. Reload it."; }
