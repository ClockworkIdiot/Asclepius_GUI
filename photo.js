// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 ClockworkIdiot
// The look on a photo: before on the left, the look on the right, with a line to drag. Photos are read here in the page and go nowhere.
const SIZE = 25, LONGEST = 1400;                              // points of a table along one side; longest side of a photo on the page, in pixels
const NAMES = [["photos/snow.jpg", "Snow"], ["photos/hummingbird.jpg", "Hummingbird"], ["photos/night-street.jpg", "Night street"]];
const photos = [];                                            // {title, thumb, data: ImageData, own}
let chosen = 0, left = "original", at = 50, say, redraw, box, now;

export function setup(o) {
  ({say, redraw} = o);
  NAMES.forEach(([src, title], i) => photos[i] = {src, thumb: src, title});
}

async function load(p) {
  p.data ??= read(await (await fetch(p.src)).blob());
  return p.data = await p.data;
}
async function read(file) {
  const b = await createImageBitmap(file), k = Math.min(1, LONGEST / Math.max(b.width, b.height));      // turned the right way by the browser
  const c = Object.assign(document.createElement("canvas"), {width: Math.max(1, Math.round(b.width * k)), height: Math.max(1, Math.round(b.height * k))});
  const g = c.getContext("2d", {willReadFrequently: true});
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height); b.close();
  return g.getImageData(0, 0, c.width, c.height);
}
export async function add(files) {
  let last;
  for (const f of files) {
    try {
      const data = await read(f), c = Object.assign(document.createElement("canvas"), {width: data.width, height: data.height});
      c.getContext("2d").putImageData(data, 0, 0);
      last = photos.push({title: f.name, data, own: true, thumb: URL.createObjectURL(await new Promise(r => c.toBlob(r, "image/jpeg", .8)))}) - 1;
    } catch { say(/\.(orf|dng|raw)$/i.test(f.name) ? `${f.name} is a RAW file. Choose a JPEG.` : `${f.name} cannot be shown. Choose a JPEG or PNG.`); }
  }
  if (last !== undefined) { chosen = last; redraw(); }
}

/** the photo through a table (SIZE^3 x 3 bytes, red slowest), straight lines between its points */
export function apply(data, table) {
  const s = data.data, out = new Uint8ClampedArray(s.length), n = SIZE, step = [n * n * 3, n * 3, 3];
  const low = new Uint16Array(256), part = new Float32Array(256);
  for (let v = 0; v < 256; v++) { const x = v / 255 * (n - 1); low[v] = Math.min(n - 2, x | 0); part[v] = x - low[v]; }
  for (let i = 0; i < s.length; i += 4) {
    const r = part[s[i]], g = part[s[i + 1]], b = part[s[i + 2]], o = low[s[i]] * step[0] + low[s[i + 1]] * step[1] + low[s[i + 2]] * 3;
    for (let c = 0; c < 3; c++) {
      const p = o + c, q = p + step[0];
      const x = (table[p] * (1 - b) + table[p + 3] * b) * (1 - g) + (table[p + step[1]] * (1 - b) + table[p + step[1] + 3] * b) * g;
      const y = (table[q] * (1 - b) + table[q + 3] * b) * (1 - g) + (table[q + step[1]] * (1 - b) + table[q + step[1] + 3] * b) * g;
      out[i + c] = x * (1 - r) + y * r;
    }
    out[i + 3] = 255;
  }
  return new ImageData(out, data.width, data.height);
}

/** lut, look, before (the look without its tweaks): tables. look is missing while the look is being worked out: then the LUT stands on the right. known: there is a LUT to compare with. ready: the look is fitted */
export function show(where, o) {
  box = where; now = o;
  const waiting = !o.look, l = waiting || !(left === "lut" ? o.lut : left === "before" ? o.before : 1) ? "original" : left;
  box.innerHTML = `<div class="photo"><div class="stage" style="--at:${at}%;--ratio:${photos[chosen].data?.width / photos[chosen].data?.height || 1.34}"><canvas></canvas><canvas class="right"></canvas><span class="knob"></span>
      <span class="tag l">${{lut: "LUT", before: "Untweaked"}[l] || "Original"}</span><span class="tag r"></span>
      <input type="range" id="line" min="0" max="100" step="0.5" value="${at}" aria-label="Move the line between before and after"></div></div>
    <div class="under"><div class="thumbs"><button class="plus" id="add-photo">Add photos</button>${photos.map((p, i) => `<button data-photo="${i}" aria-pressed="${i === chosen}"><img alt=""></button>`).join("")}<input type="file" id="photo-files" accept="image/*" multiple hidden></div>
      ${o.known || o.before ? `<span class="side">Left side <span class="pick" role="group" aria-label="Left side">${[["original", "Original", true], ["lut", "LUT", o.known], ["before", "Untweaked", o.before]].map(([v, t, there]) => there ? `<label><input type="radio" name="left" value="${v}" ${l === v ? "checked" : ""} ${waiting && v !== "original" ? "disabled" : ""}>${t}</label>` : "").join("")}</span></span>` : ""}</div>
    <p class="soft" style="margin-top:8px">${photos[chosen].own ? `<button class="link" id="drop-photo">Remove this photo</button> ` : ""}${!o.look && !o.known ? "Choose your firmware file to see this look. " : ""}${o.toned ? "The toning is not shown. " : ""}Any of your own images stay on your device</p>`;
  box.querySelector(".tag.r").textContent = !waiting ? o.name : !o.lut ? "Original" : o.ready ? "One moment" : "LUT";
  box.querySelectorAll("[data-photo]").forEach((b, i) => { b.title = photos[i].title; b.setAttribute("aria-label", photos[i].title); b.firstChild.src = photos[i].thumb; });
  box.querySelector("#line").oninput = e => { at = +e.target.value; box.querySelector(".stage").style.setProperty("--at", at + "%"); };
  box.querySelectorAll("[data-photo]").forEach(b => b.onclick = () => { chosen = +b.dataset.photo; again(`[data-photo="${chosen}"]`); });
  box.querySelectorAll("[name=left]").forEach(b => b.onchange = () => { left = b.value; again(`[value=${left}]`); });
  box.querySelector("#add-photo").onclick = () => box.querySelector("#photo-files").click();
  box.querySelector("#photo-files").onchange = e => add([...e.target.files]);
  const gone = box.querySelector("#drop-photo");
  if (gone) gone.onclick = () => { URL.revokeObjectURL(photos[chosen].thumb); photos.splice(chosen, 1); chosen = Math.max(0, chosen - 1); again(`[data-photo="${chosen}"]`); };
  paint(l);
}
function again(focus) {
  const scroll = box.querySelector(".thumbs").scrollLeft;
  show(box, now); box.querySelector(".thumbs").scrollLeft = scroll; box.querySelector(focus).focus({preventScroll: true});
}
async function paint(l) {
  const [a, b] = box.querySelectorAll("canvas"), o = now, p = photos[chosen], known = p.data instanceof ImageData;
  const data = known ? p.data : await load(p);
  if (!a.isConnected) return;                                 // another look was opened meanwhile
  a.parentNode.style.setProperty("--ratio", data.width / data.height);
  a.width = b.width = data.width; a.height = b.height = data.height;
  const put = (c, table) => c.getContext("2d").putImageData(table ? apply(data, table) : data, 0, 0);
  put(a, l === "original" ? null : o[l]);
  if (o.look || o.lut) put(b, o.look || o.lut); else put(b, null);
}
