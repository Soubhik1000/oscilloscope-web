"use strict";

// ---------- constants & persisted state ----------
const BAUD = 2000000, MAXS = 65536, MASK = MAXS - 1, H1 = 0xA5, H2 = 0x5A, H3 = 0x5B, HD = 10, VD = 8, FPS = 20;
const TS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200];   // ms/div
const VS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20];       // V/div
const $ = id => document.getElementById(id);
const load = (k, d) => { try { return Object.assign(d, JSON.parse(localStorage.getItem(k))); } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };

let S = load("nanoScopeSettingsV1", { theme: "dark", bits: 10, ti: 5, vi: 3, pos: 0, edge: "rising", lvl: 0, auto: true, sr: "A" });
if (S.bits !== 12) S.bits = 10;
// each device type (10-bit Nano, 12-bit ESP32) keeps its own calibration
const calKey = b => b === 10 ? "nanoScopeCalibrationV2" : "nanoScopeCalibrationV2_" + b;
const calDef = b => b === 10 ? { zero: 314, cpv: 8.93 } : { zero: 1950, cpv: 59 };   // cpv = ADC counts per volt
let cal = load(calKey(S.bits), calDef(S.bits));
const saveS = () => store("nanoScopeSettingsV1", S);
const saveCal = () => store(calKey(S.bits), cal);
const adcMax = () => (1 << S.bits) - 1;

// ---------- serial + sample buffer ----------
let port, reader, writer, readTask;
let connected = false, streaming = false, paused = false;
const samples = new Uint16Array(MAXS);
let idx = 0, cnt = 0, latest = 0, total = 0;
let rate = 0, smRate = 0, rc = 0, rt = performance.now();
let ps = 0, pc = 0, lo = 0, pb = 10, det = 0, rxBytes = 0, noDataT = Infinity;

// parses a chunk; a packet is only kept if its XOR checksum matches
const pk = new Uint16Array(255);
let pn = 0, px = 0, bad = 0, good = 0;

function parse(d) {
  rxBytes += d.length;
  let st = ps, c = pc, l = lo, i = idx, n = cnt, add = 0, last = latest, k2 = pn, x = px;
  for (let k = 0, len = d.length; k < len; k++) {
    const b = d[k];
    if (st === 3) { l = b; st = 4; }
    else if (st === 4) {
      pk[k2++] = l | (b << 8); x ^= l ^ b;
      st = --c > 0 ? 3 : 5;
    }
    else if (st === 5) {
      if (b === x) {
        good++; det = pb;
        const mx = (1 << pb) - 1;
        for (let j = 0; j < k2; j++) {
          const a = pk[j];
          if (a <= mx) { samples[i] = a; i = (i + 1) & MASK; if (n < MAXS) n++; last = a; add++; }
        }
      } else bad++;
      st = 0;
    }
    else if (st === 0) { if (b === H1) st = 1; }
    else if (st === 1) { if (b === H2 || b === H3) { pb = b === H3 ? 12 : 10; st = 2; } else st = b === H1 ? 1 : 0; }
    else { c = b; k2 = 0; x = 0; st = c ? 3 : 0; }
  }
  ps = st; pc = c; lo = l; pn = k2; px = x; idx = i; cnt = n; latest = last; total += add; rc += add;
  if (det && det !== S.bits) applyBits(det);
  const now = performance.now();
  if (now - rt >= 1000) {
    rate = rc / ((now - rt) / 1000); rc = 0; rt = now;
    smRate = smRate ? smRate * 0.5 + rate * 0.5 : rate;
  }
}

async function readLoop() {
  reader = port.readable.getReader();
  try {
    while (connected) { const { value, done } = await reader.read(); if (done) break; if (value) parse(value); }
  } catch (e) { if (connected) console.error(e); }
  finally { try { reader.releaseLock(); } catch { } reader = null; }
  if (connected) disconnectNano();   // cable pulled
}

const send = async c => { try { if (writer && connected) await writer.write(new Uint8Array([c.charCodeAt(0)])); } catch (e) { console.error(e); } };

// sample rate: F ~77k, M ~38k, S ~19k S/s (ADC prescaler on the Nano). Auto steps down if packets get corrupted.
const LV = ["F", "M", "S"];
let lvlNow = "F", awB = 0, awG = 0, awT = 0;
const sendRate = () => { smRate = 0; rc = 0; rt = performance.now(); return send(S.sr === "A" ? lvlNow : S.sr); };
function resetAuto() { lvlNow = S.sr === "A" ? "F" : S.sr; awB = bad; awG = good; awT = performance.now() + 5000; }
function autoRate() {
  const now = performance.now();
  if (S.sr !== "A" || !streaming || now < awT) return;
  const db = bad - awB, dg = good - awG; awB = bad; awG = good; awT = now + 3000;
  const i = LV.indexOf(lvlNow);
  if (db / Math.max(1, db + dg) > 0.05 && i < 2) { lvlNow = LV[i + 1]; sendRate(); toast("Auto: slower sampling for a clean link"); }
}

async function connectNano() {
  if (!("serial" in navigator)) return toast("Web Serial needs Chrome or Edge (HTTPS or localhost)");
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: BAUD, bufferSize: 1 << 20 });
    connected = true; ps = 0; rxBytes = 0;
    writer = port.writable.getWriter();
    await send("0");
    readTask = readLoop();
    setUI();
  } catch (e) { console.error(e); toast("Could not connect"); connected = false; port = null; setUI(); }
}

async function toggleStream() {
  if (!connected) return;
  streaming = !streaming;
  if (streaming) { idx = cnt = 0; bad = good = rxBytes = 0; noDataT = performance.now() + 3000; paused = false; resetAuto(); await sendRate(); }
  await send(streaming ? "1" : "0");
  setUI();
}

async function disconnectNano() {
  if (!connected) return;
  connected = streaming = false;
  try { if (writer) { await writer.write(new Uint8Array([48])); writer.releaseLock(); } } catch { }
  try { if (reader) await reader.cancel(); } catch { }
  try { await readTask; } catch { }
  try { await port.close(); } catch { }
  reader = writer = port = null; setUI();
}

function setUI() {
  dirty = true;
  $("connect").disabled = connected;
  $("stream").disabled = $("disconnect").disabled = !connected;
  $("pause").disabled = !connected;
  $("stream").textContent = streaming ? "Stop" : "Run";
  $("pause").textContent = paused ? "Resume" : "Hold";
  $("dot").className = streaming ? "run" : connected ? "on" : "";
  $("stat").textContent = streaming ? "Running" : connected ? "Connected" : "Disconnected";
}

// ---------- analysis (volts buffer, trigger, measurements) ----------
const lin = new Uint16Array(MAXS), volts = new Float32Array(MAXS);
let vn = 0, vRate = 0, lastFreq = null;
const view = { start: 0, win: 2, trig: false, level: 0, pre: 0 };

// copies only the newest samples that the current time/div and trigger search need
function snapshot() {
  const need = Math.min(cnt, Math.ceil(Math.max(smRate * TS[S.ti] * HD / 1000 * 1.6, smRate * 0.06)) + 64);
  const first = (idx - need + MAXS) % MAXS;
  if (first + need <= MAXS) lin.set(samples.subarray(first, first + need));
  else {
    const a = MAXS - first;
    lin.set(samples.subarray(first), 0);
    lin.set(samples.subarray(0, need - a), a);
  }
  return need;
}

function computeView() {
  const n = vn;
  if (n < 2) { view.ok = false; return; }
  view.ok = true;
  let win = Math.round(vRate * TS[S.ti] * HD / 1000);
  if (!(win >= 2)) win = Math.min(n, 500);
  win = Math.min(win, n);
  let mn = Infinity, mx = -Infinity;
  for (let i = n - Math.min(n, win * 2); i < n; i++) { const v = volts[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
  const level = S.auto ? (mn + mx) / 2 : S.lvl;
  const hy = Math.max(2 / Math.abs(cal.cpv), 0.05 * (mx - mn));
  const pre = Math.floor(win * 0.1);
  view.win = win; view.level = level; view.trig = false; view.pre = pre; view.start = n - win;
  if (S.edge === "off" || n <= win + 8) return;
  const up = S.edge === "rising";
  for (let t = n - (win - pre) - 1; t >= Math.max(pre, 4); t--) {
    const a = volts[t - 1], b = volts[t], f = volts[t - 4], g = volts[Math.min(n - 1, t + 3)];
    const hit = up ? (a < level && b >= level && f < level - hy && g > level + hy)
                   : (a > level && b <= level && f > level + hy && g < level - hy);
    if (hit) {
      const frac = b !== a ? (level - a) / (b - a) : 0;   // sub-sample position keeps the wave steady
      view.start = (t - 1 + frac) - pre; view.trig = true; break;
    }
  }
}

// frequency from the raw ring buffer (counts), up to 32768 samples, so slow signals work too
function freq() {
  const m = Math.min(cnt, 32768), r = smRate;
  if (m < 50 || r <= 0) return null;
  const o = (idx - m + MAXS) & MASK;
  let mn = 65535, mx = 0;
  for (let k = 0; k < m; k++) { const v = samples[(o + k) & MASK]; if (v < mn) mn = v; if (v > mx) mx = v; }
  const pp = mx - mn;
  if (pp < Math.max(0.25 * Math.abs(cal.cpv), 4)) return null;
  const mid = (mn + mx) / 2, low = mid - pp * 0.25, high = mid + pp * 0.25;
  let armed = false, first = 0, last = 0, c = 0;
  for (let k = 1; k < m; k++) {
    const v = samples[(o + k) & MASK];
    if (v < low) armed = true;
    else if (armed && v >= high) {
      let j = k;
      while (j > 1 && samples[(o + j - 1) & MASK] >= mid) j--;   // walk back to where it crossed the middle
      const a = samples[(o + j - 1) & MASK], b = samples[(o + j) & MASK];
      const p = j - 1 + (mid - a) / (b - a || 1);
      if (!c) first = p; last = p; c++; armed = false;
    }
  }
  return c >= 2 ? (c - 1) / ((last - first) / r) : null;
}

// ---------- drawing ----------
const cv = $("scope"), x = cv.getContext("2d", { alpha: false, desynchronized: true });
let W = 1, H = 1, col = {};
let dirty = true, lastTotal = -1, lastR = 0, lastF = 0;

function readColors() {
  const c = getComputedStyle(document.documentElement), g = n => c.getPropertyValue(n).trim();
  col = { bg: g("--s-bg"), grid: g("--s-grid"), axis: g("--s-axis"), text: g("--s-text"), trig: g("--trig"), trace: g("--accent") };
}
function resize() {
  dirty = true;
  const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d);
  x.setTransform(d, 0, 0, d, 0, 0);
}
new ResizeObserver(resize).observe(cv);

const ln = (a, b, c, d) => { x.beginPath(); x.moveTo(a, b); x.lineTo(c, d); x.stroke(); };
const fmtT = ms => ms < 1 ? ms * 1000 + " \u00b5s" : ms + " ms";
const fmtV = v => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2) + " V";

// grid is drawn once into an offscreen canvas and reused every frame
let gridCv = null, gridKey = "";
function gridLayer() {
  const d = window.devicePixelRatio || 1, key = `${W}|${H}|${d}|${S.theme}`;
  if (key !== gridKey) {
    gridKey = key;
    gridCv = document.createElement("canvas");
    gridCv.width = Math.round(W * d); gridCv.height = Math.round(H * d);
    const g = gridCv.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0);
    const dw = W / HD, dh = H / VD;
    const L = (a, b, c, e) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c, e); g.stroke(); };
    g.fillStyle = col.bg; g.fillRect(0, 0, W, H); g.lineWidth = 1;
    for (let i = 0; i <= HD; i++) { g.strokeStyle = i === HD / 2 ? col.axis : col.grid; L(i * dw, 0, i * dw, H); }
    for (let i = 0; i <= VD; i++) { g.strokeStyle = i === VD / 2 ? col.axis : col.grid; L(0, i * dh, W, i * dh); }
    g.strokeStyle = col.axis;
    for (let i = 0; i <= HD * 5; i++) L(i * dw / 5, H / 2 - 3, i * dw / 5, H / 2 + 3);
    for (let i = 0; i <= VD * 5; i++) L(W / 2 - 3, i * dh / 5, W / 2 + 3, i * dh / 5);
  }
  return gridCv;
}

function draw() {
  const dw = W / HD, dh = H / VD, vdiv = VS[S.vi];
  const Y = v => H / 2 - (v / vdiv + S.pos) * dh;
  x.drawImage(gridLayer(), 0, 0, W, H);

  x.font = "12px ui-monospace,Consolas,monospace"; x.fillStyle = col.text; x.textAlign = "left";
  x.fillText(`${fmtT(TS[S.ti])}/div   ${vdiv} V/div`, 10, 18);
  x.textAlign = "right";
  x.fillText(paused ? "HOLD" : S.edge === "off" ? "FREE" : view.trig ? "TRIG'D" : "AUTO", W - 10, 18);
  if (!view.ok) { x.textAlign = "center"; x.fillText("No signal: Connect, then press Run", W / 2, H / 2 - 12); return; }

  // trace
  const { start, win } = view, spp = win / W;
  x.beginPath();
  if (spp > 2) {   // min/max per pixel column when zoomed far out
    for (let px = 0; px < W; px++) {
      const a = Math.max(0, Math.floor(start + px * spp)), b = Math.min(vn - 1, Math.floor(start + (px + 1) * spp));
      if (b < a) continue;
      let mn = Infinity, mx = -Infinity;
      for (let i = a; i <= b; i++) { const v = volts[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      px ? x.lineTo(px, Y(mx)) : x.moveTo(px, Y(mx)); x.lineTo(px, Y(mn));
    }
  } else {
    const i0 = Math.max(0, Math.ceil(start) - 1), i1 = Math.min(vn - 1, Math.floor(start + win) + 1);
    for (let i = i0; i <= i1; i++) {
      const px = (i - start) / win * W;
      i === i0 ? x.moveTo(px, Y(volts[i])) : x.lineTo(px, Y(volts[i]));
    }
  }
  x.strokeStyle = col.trace; x.lineWidth = 2; x.lineJoin = "round";
  x.stroke();

  // markers: ground (left), trigger level (right)
  x.fillStyle = col.trace; x.textAlign = "left";
  const gy = Y(0); x.beginPath(); x.moveTo(0, gy - 6); x.lineTo(10, gy); x.lineTo(0, gy + 6); x.fill();
  if (S.edge !== "off") {
    const ty = Y(view.level);
    x.lineWidth = 1; x.strokeStyle = col.trig; x.setLineDash([4, 6]); x.globalAlpha = .5; ln(0, ty, W, ty); x.setLineDash([]); x.globalAlpha = 1;
    x.fillStyle = col.trig; x.beginPath(); x.moveTo(W, ty - 6); x.lineTo(W - 10, ty); x.lineTo(W, ty + 6); x.fill();
    if (view.trig) { const tx = view.pre / win * W; x.beginPath(); x.moveTo(tx - 5, 0); x.lineTo(tx + 5, 0); x.lineTo(tx, 8); x.fill(); }
  }
}

// ---------- readouts ----------
const CARDS = [["fq", "Frequency"], ["pd", "Period"], ["vpp", "Peak-Peak"], ["mx", "Max"], ["mn", "Min"], ["av", "Average"], ["rms", "RMS"], ["now", "Live"]];
$("cards").innerHTML = CARDS.map(([i, l]) => `<div class="m"><span>${l}</span><b id="c_${i}">-</b></div>`).join("");
const setC = (i, t) => $("c_" + i).textContent = t;

function readouts() {
  autoRate();
  if (view.ok) {
    const a = Math.max(0, Math.ceil(view.start)), b = Math.min(vn - 1, Math.floor(view.start + view.win));
    let mn = Infinity, mx = -Infinity, s = 0, q = 0;
    for (let i = a; i <= b; i++) { const v = volts[i]; if (v < mn) mn = v; if (v > mx) mx = v; s += v; q += v * v; }
    const c = b - a + 1;
    setC("mx", fmtV(mx)); setC("mn", fmtV(mn)); setC("vpp", fmtV(mx - mn));
    setC("av", fmtV(s / c)); setC("rms", fmtV(Math.sqrt(q / c)));
    if (!paused) lastFreq = freq();
    const f = lastFreq;
    setC("fq", f === null ? "-" : f >= 1000 ? (f / 1000).toFixed(2) + " kHz" : f.toFixed(1) + " Hz");
    setC("pd", f === null ? "-" : 1 / f < 1 ? (1000 / f).toFixed(2) + " ms" : (1 / f).toFixed(2) + " s");
  }
  setC("now", fmtV((latest - cal.zero) / cal.cpv));
  $("fRate").textContent = `Rate: ${Math.round(vRate)} S/s`;
  $("fAdc").textContent = `ADC: ${latest} | Bad: ${bad} (${(100 * bad / Math.max(1, bad + good)).toFixed(2)}%) | RX: ${(rxBytes / 1024) | 0} KB`;
  if (!$("modal").hidden) calStatus();
}

function frame(t) {
  requestAnimationFrame(frame);
  if (t - lastF < 1000 / FPS - 1) return;                  // frame cap (FPS at the top)
  if (!dirty && (paused || total === lastTotal)) return;   // nothing changed
  lastF = t; lastTotal = total; dirty = false;
  if (!paused) {
    vn = snapshot(); vRate = smRate;
    for (let i = 0; i < vn; i++) volts[i] = (lin[i] - cal.zero) / cal.cpv;
  }
  computeView(); draw();
  if (t - lastR > 250) { lastR = t; readouts(); }
}

// ---------- calibration ----------
function avgADC(n = 256) {
  n = Math.min(n, cnt); if (n < 20 || !streaming) return null;
  let t = 0; for (let i = 0; i < n; i++) t += samples[(idx - 1 - i + MAXS) % MAXS];
  return t / n;
}
function calStatus() {
  const a = avgADC();
  $("calStat").innerHTML = `Zero ADC: ${cal.zero.toFixed(2)}<br>Counts/Volt: ${cal.cpv.toFixed(4)}<br>Live ADC avg: ${a === null ? "start sampling" : a.toFixed(2)}`;
}
$("capZero").onclick = () => {
  const a = avgADC(); if (a === null) return toast("Connect and press Run first");
  cal.zero = a; saveCal(); calStatus(); dirty = true; toast("Zero captured: " + a.toFixed(1));
};
$("capRef").onclick = () => {
  const a = avgADC(), v = +$("known").value;
  if (a === null) return toast("Connect and press Run first");
  if (!v) return toast("Enter a non-zero voltage");
  const d = a - cal.zero; if (Math.abs(d) < 2) return toast("Too close to zero, check the reference");
  const c = d / v; if (Math.abs(c) < 0.01 || Math.abs(c) > adcMax()) return toast("Result out of range");
  cal.cpv = c; saveCal(); calStatus(); dirty = true; toast("Counts/Volt: " + c.toFixed(3));
};
$("resetCal").onclick = () => { cal = calDef(S.bits); saveCal(); calStatus(); dirty = true; toast("Calibration reset"); };
// the device announces its resolution in every packet header (5A = 10-bit Nano, 5B = 12-bit ESP32)
function applyBits(b) {
  if (b === S.bits) return;
  S.bits = b; saveS();
  cal = load(calKey(b), calDef(b));
  smRate = 0; dirty = true; syncControls(); calStatus();
  toast(b === 12 ? "12-bit device detected (ESP32)" : "10-bit device detected (Nano)");
}

// ---------- controls ----------
function pct(el) { el.style.setProperty("--p", (el.value - el.min) / (el.max - el.min) * 100 + "%"); }
function syncControls() {
  dirty = true;
  $("tS").value = S.ti; $("vS").value = S.vi; $("pS").value = S.pos; $("lS").value = S.lvl;
  $("sr").value = S.sr; $("autoLvl").checked = S.auto; $("lS").disabled = S.auto; $("bits").value = S.bits;
  $("tL").textContent = fmtT(TS[S.ti]); $("vL").textContent = VS[S.vi] + " V";
  $("pL").textContent = (+S.pos).toFixed(1) + " div"; $("lL").textContent = S.auto ? "auto" : (+S.lvl).toFixed(1) + " V";
  ["tS", "vS", "pS", "lS"].forEach(i => pct($(i)));
  document.querySelectorAll("#edgeSeg button").forEach(b => b.classList.toggle("active", b.dataset.v === S.edge));
  document.querySelectorAll("#themeSeg button").forEach(b => b.classList.toggle("active", b.dataset.v === S.theme));
}
[["tS", "ti"], ["vS", "vi"], ["pS", "pos"], ["lS", "lvl"]].forEach(([id, k]) =>
  $(id).oninput = e => { S[k] = +e.target.value; if (k === "lvl") S.auto = false; syncControls(); saveS(); });
$("sr").onchange = e => { S.sr = e.target.value; saveS(); resetAuto(); sendRate(); };
$("autoLvl").onchange = e => { S.auto = e.target.checked; syncControls(); saveS(); };
document.querySelectorAll("#edgeSeg button").forEach(b => b.onclick = () => { S.edge = b.dataset.v; syncControls(); saveS(); });
document.querySelectorAll("#themeSeg button").forEach(b => b.onclick = () => { S.theme = b.dataset.v; applyTheme(); syncControls(); saveS(); });
function applyTheme() { document.documentElement.dataset.theme = S.theme; readColors(); }

$("connect").onclick = connectNano;
$("stream").onclick = toggleStream;
$("disconnect").onclick = disconnectNano;
$("pause").onclick = () => { paused = !paused; setUI(); };
$("settingsBtn").onclick = () => { $("modal").hidden = false; calStatus(); };
const closeM = () => $("modal").hidden = true;
$("closeModal").onclick = closeM;
$("modal").onclick = e => { if (e.target.id === "modal") closeM(); };
addEventListener("keydown", e => { if (e.key === "Escape") closeM(); });

let tt; function toast(m) { const t = $("toast"); t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2200); }

// ---------- start ----------
applyTheme(); syncControls(); setUI(); resize();
requestAnimationFrame(frame);

// warn if Run was pressed and the board never sent a single byte
setInterval(() => {
  if (streaming && rxBytes === 0 && performance.now() > noDataT) {
    noDataT = Infinity;
    toast("No data from the board. Check the port, USB CDC On Boot, then Stop and Run");
  }
}, 500);