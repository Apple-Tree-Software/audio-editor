// Headless browser check of the built element on the demo page, under a strict CSP. It drives the
// editor the way a host and a person would and asserts on the project and on the sound, not just
// "no error": changing the open project with applyProject (one undo step, or a fresh history; the
// playhead, selection and zoom kept; autosave), volume automation drawn with the pointer and the
// keyboard (add, drag, nudge, remove, undo), and the envelope heard the same in playback (read from
// the output's analyser) and in the WAV mix. It fails on any console error or CSP violation.
//
// Run `npm run build` first; `npx playwright install chromium` once. Every step runs even when an
// earlier one fails, so one run lists every problem. ONLY=<regular expression> runs matching steps.
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { serve } from "./serve.mjs";

const results = [];
let failures = 0;
const only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
const step = async (name, fn) => {
  if (only && name !== "load the page" && !only.test(name)) return;
  const t0 = Date.now();
  try { await fn(); results.push(`ok   ${name} (${Date.now() - t0} ms)`); }
  catch (e) { failures += 1; results.push(`FAIL ${name}: ${String(e?.message ?? e).split("\n")[0]}`); await shot(name).catch(() => {}); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.setDefaultTimeout(10000);
const problems = [];
page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
const out = (f) => new URL(`../test-results/${f}`, import.meta.url).pathname;
await mkdir(out(""), { recursive: true });
const shot = (name) => page.screenshot({ path: out(`fail-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`) });

// Keep the output's analyser (the editor's level meter reads it) so the check can hear playback,
// and record every CSP violation.
await page.addInitScript(() => {
  const make = AudioContext.prototype.createAnalyser;
  AudioContext.prototype.createAnalyser = function () { const a = make.call(this); window.__analyser = a; return a; };
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
});

const pause = (ms = 200) => page.waitForTimeout(ms);
const project = () => page.evaluate(() => window.__editor.getProject());
const gain = async (trackId = "t-music") => (await project()).timeline.tracks.find((t) => t.id === trackId)?.automation?.gain ?? [];
const undo = page.getByRole("button", { name: "Undo", exact: true });
const redo = page.getByRole("button", { name: "Redo", exact: true });
const playhead = page.locator(".ae-timeline__playhead");
const playheadMs = async () => Number(await playhead.getAttribute("aria-valuenow"));
const musicRow = page.locator('.ae-track[data-track-id="t-music"]');

/** A project with a steady 440 Hz tone (amplitude 0.5) on one track; `ms` long; the sound is put in the demo's store. */
async function toneProject({ title = "Tone", ms = 6000, automation, clipMs = ms, extraClip = false } = {}) {
  return page.evaluate(async ({ title, ms, automation, clipMs, extraClip }) => {
    window.__toneRef ??= (() => {
      const rate = 44100, n = Math.round(rate * 8);
      const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      const str = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
      str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 0.5 * 32767), true);
      return window.__keep(new File([buf], "tone.wav", { type: "audio/wav" }));
    })();
    const clip = (id, start, length) => ({ id, start_ms: start, duration_ms: length, fade_in_ms: 0, fade_out_ms: 0, asset_id: "a-tone", in_ms: 0, speed: 1, volume: 1, pan: 0 });
    const clips = [clip("c-tone", 0, Math.min(clipMs, ms))];
    if (extraClip) clips.push(clip("c-extra", Math.min(clipMs, ms), 500));
    return {
      title,
      timeline: {
        assets: [{ id: "a-tone", kind: "audio", ref: window.__toneRef, name: "tone.wav", duration_ms: 8000 }],
        tracks: [{ id: "t-music", kind: "audio", name: "Music", muted: false, solo: false, volume: 1, pan: 0, effects: [], clips, ...(automation ? { automation: { gain: automation } } : {}) }],
        tempo: 120, beats_per_bar: 4, master_volume: 1,
      },
    };
  }, { title, ms, automation, clipMs, extraClip });
}
const apply = (p, options) => page.evaluate(([p, o]) => window.__editor.applyProject(p, o), [p, options]);

await step("load the page", async () => {
  await page.goto(base);
  await page.locator(".ae-root").waitFor();
  assert(await page.evaluate(() => typeof window.__editor.applyProject === "function"), "the element has no applyProject");
});

await step("applyProject is one undo step, keeps the editor, and saves", async () => {
  const changes = await page.evaluate(() => { window.__changes = 0; window.__editor.addEventListener("ae-change", () => { window.__changes += 1; }); return 0; });
  const root = await page.locator(".ae-root").elementHandle();
  const before = await project();
  assert(await undo.isDisabled(), "undo should start disabled");
  const p = await toneProject({ title: "Applied song" });
  await apply(p);
  assert(await page.locator(".ae-topbar__title").inputValue() === "Applied song", "title not applied");
  assert(await page.locator(".ae-track__name", { hasText: "Music" }).count() === 1, "track not shown");
  assert(await page.evaluate((r) => r.isConnected, root), "the editor was remounted");
  assert((await page.evaluate(() => window.__changes)) > changes, "no ae-change");
  assert(await page.locator(".ae-topbar__save").getAttribute("data-state") !== "saved", "not marked unsaved");
  await page.locator('.ae-topbar__save[data-state="saved"]').waitFor({ timeout: 5000 });
  assert(await page.evaluate(() => JSON.parse(localStorage.getItem("audio-editor-demo")).title) === "Applied song", "autosave did not save the applied project");
  assert(await undo.isEnabled(), "undo should be enabled");
  await undo.click();
  assert(JSON.stringify((await project()).timeline) === JSON.stringify(before.timeline), "undo did not return to the previous timeline");
  await redo.click();
  const again = await project();
  assert(again.timeline.tracks.length === 1 && again.timeline.tracks[0].id === "t-music", "redo did not apply it again");
  await undo.click();
  assert(await undo.isDisabled(), "more than one undo step");
  await redo.click();
});

await step("applyProject keeps the playhead (clamped), selection and zoom; asUndoStep false clears the history", async () => {
  await apply(await toneProject({ title: "Long" }), { asUndoStep: false });
  assert(await undo.isDisabled(), "history not cleared");
  const zoom = page.locator(".ae-toolbar input[type=range]");
  await zoom.evaluate((el) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, "80"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.locator('[data-clip-id="c-tone"] .ae-clip').click();
  assert(await page.locator('[data-clip-id="c-tone"] .ae-clip').getAttribute("aria-pressed") === "true", "clip not selected");
  await playhead.focus();
  await page.keyboard.press("End");
  await pause();
  assert(await playheadMs() === 6000, `playhead at ${await playheadMs()}, not the end`);
  await apply(await toneProject({ title: "Short", ms: 2000 }));
  await pause();
  assert(await playheadMs() === 2000, `playhead not clamped: ${await playheadMs()}`);
  assert(await page.locator('[data-clip-id="c-tone"] .ae-clip').getAttribute("aria-pressed") === "true", "selection lost though its clip is still there");
  assert(await zoom.inputValue() === "80", "zoom changed");
  await apply({ title: "Other", timeline: { assets: [], tracks: [{ id: "t-x", kind: "audio", name: "X", clips: [] }] } });
  assert((await project()).timeline.tracks[0].id === "t-x", "not applied");
  await undo.click();
  assert(await page.locator('[data-clip-id="c-tone"] .ae-clip').getAttribute("aria-pressed") !== "true", "a selection came back with undo though it was dropped");
});

await step("volume automation: draw, drag, keyboard, remove, undo", async () => {
  await apply(await toneProject({ title: "Draw" }), { asUndoStep: false });
  const toggle = musicRow.locator('[data-role="automation"]');
  assert(await toggle.getAttribute("aria-pressed") === "false", "automation shown before asked");
  await toggle.click();
  const layer = musicRow.locator(".ae-automation");
  await layer.waitFor();
  assert(await layer.getAttribute("data-empty") !== null, "an empty envelope is not marked");
  const box = await layer.boundingBox();
  const zoom = Number(await page.locator(".ae-toolbar input[type=range]").inputValue());
  const x = (ms) => box.x + (ms / 1000) * zoom; // the layer starts at 0 on the timeline, wherever it is scrolled
  const y = (value) => box.y + 6 + (1 - value / 2) * (box.height - 12);
  await page.mouse.click(x(2000), y(0.5));
  let g = await gain();
  assert(g.length === 1 && near(g[0].at_ms, 2000, 30) && near(g[0].value, 0.5, 0.06), `click did not add a point at 2 s, 50%: ${JSON.stringify(g)}`);
  await page.mouse.click(x(4000), y(1.5));
  g = await gain();
  assert(g.length === 2 && near(g[1].at_ms, 4000, 30) && near(g[1].value, 1.5, 0.06), `second point wrong: ${JSON.stringify(g)}`);
  assert(await toggle.getAttribute("data-has") !== null, "the toggle does not show the track has automation");
  // drag the first point later and lower: one undo step
  const first = layer.locator(".ae-automation__point").first();
  const pb = await first.boundingBox();
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.mouse.move(x(2600), y(0.3), { steps: 6 });
  await page.mouse.move(x(3000), y(0.25), { steps: 6 });
  await page.mouse.up();
  g = await gain();
  assert(g.length === 2 && near(g[0].at_ms, 3000, 30) && near(g[0].value, 0.25, 0.06), `drag did not move the point: ${JSON.stringify(g)}`);
  await undo.click();
  g = await gain();
  assert(near(g[0].at_ms, 2000, 30) && near(g[0].value, 0.5, 0.06), `undo after a drag is not one step: ${JSON.stringify(g)}`);
  await redo.click();
  // keyboard: up a step, right a beat (500 ms at 120 bpm), then delete
  const before = (await gain())[0];
  await layer.locator(".ae-automation__point").first().focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  g = await gain();
  assert(near(g[0].value, before.value + 0.05, 0.001) && g[0].at_ms === before.at_ms + 500, `keys did not move the point: ${JSON.stringify(g)} from ${JSON.stringify(before)}`);
  assert(await page.evaluate(() => document.activeElement?.classList.contains("ae-automation__point")), "focus left the point");
  const label = await page.evaluate(() => document.activeElement.getAttribute("aria-label"));
  assert(/^Volume point at 0:03\.\d, \d+%$/.test(label), `point label: ${label}`);
  await page.keyboard.press("Delete");
  g = await gain();
  assert(g.length === 1 && near(g[0].at_ms, 4000, 30), `Delete did not remove the point: ${JSON.stringify(g)}`);
  assert(await page.evaluate(() => document.activeElement?.classList.contains("ae-automation__point")), "focus not moved to the remaining point");
  await layer.locator(".ae-automation__point").first().dblclick();
  assert((await gain()).length === 0, "double-click did not remove the point");
  assert((await project()).timeline.tracks[0].automation === undefined, "an empty envelope is still stored");
  // + adds at the playhead, on the line, and focuses the point
  await playhead.focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
  const at = await playheadMs();
  await musicRow.locator('[data-role="automation-add"]').click();
  g = await gain();
  assert(g.length === 1 && g[0].at_ms === at && g[0].value === 1, `+ did not add at the playhead: ${JSON.stringify(g)} (playhead ${at})`);
  assert(await page.evaluate(() => document.activeElement?.classList.contains("ae-automation__point")), "the new point is not focused");
  await page.screenshot({ path: out("automation.png") });
  await toggle.click();
  assert(await musicRow.locator(".ae-automation").count() === 0, "the toggle did not hide the envelope");
});

const ENV = [{ at_ms: 1000, value: 1 }, { at_ms: 1500, value: 0.25 }, { at_ms: 3000, value: 0.25 }, { at_ms: 3500, value: 1 }];
const gainAt = (ms) => { if (ms <= ENV[0].at_ms) return ENV[0].value; for (let i = 1; i < ENV.length; i += 1) if (ms <= ENV[i].at_ms) { const a = ENV[i - 1], b = ENV[i]; return a.value + ((b.value - a.value) * (ms - a.at_ms)) / (b.at_ms - a.at_ms); } return ENV[ENV.length - 1].value; };

await step("the WAV mix follows the envelope", async () => {
  await apply(await toneProject({ title: "Mix", automation: ENV }), { asUndoStep: false });
  const count = await page.evaluate(() => window.__exports.length);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Mix to WAV" }).click();
  await page.waitForFunction((n) => window.__exports.length > n, count, { timeout: 20000 });
  // RMS in 20 ms windows every 100 ms, as a share of the unautomated level (first half second)
  const windows = await page.evaluate(async () => {
    const file = window.__exports[window.__exports.length - 1];
    const ctx = new OfflineAudioContext(2, 1, 44100);
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    const data = buffer.getChannelData(0), rate = buffer.sampleRate;
    const rms = (fromMs, toMs) => { let s = 0, n = 0; for (let i = Math.round((fromMs / 1000) * rate); i < Math.round((toMs / 1000) * rate); i += 1) { s += data[i] ** 2; n += 1; } return Math.sqrt(s / n); };
    const ref = rms(100, 600);
    const out = [];
    for (let ms = 100; ms < 5800; ms += 100) out.push([ms + 10, rms(ms, ms + 20) / ref]);
    return { ref, out };
  });
  assert(windows.ref > 0.2, `the mix is too quiet: ${windows.ref}`);
  const off = windows.out.filter(([ms, r]) => !near(r, gainAt(ms), 0.03));
  assert(off.length === 0, `mix differs from the envelope at ${off.map(([ms, r]) => `${ms} ms: ${r.toFixed(3)} (want ${gainAt(ms).toFixed(3)})`).slice(0, 4).join("; ")}`);
});

await step("playback follows the envelope, and a change while playing applies at once", async () => {
  await page.keyboard.press("Escape");
  await apply(await toneProject({ title: "Play", automation: ENV }), { asUndoStep: false });
  await playhead.focus();
  await page.keyboard.press("Home");
  const play = page.locator(".ae-transport__play");
  await play.click();
  // sample the output level against the playhead for four and a half seconds
  const samples = await page.evaluate(async () => {
    const pos = () => Number(document.querySelector(".ae-timeline__playhead").getAttribute("aria-valuenow"));
    const a = window.__analyser, buf = new Float32Array(a.fftSize), out = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 4500) {
      await new Promise((r) => setTimeout(r, 40));
      a.getFloatTimeDomainData(buf);
      let max = 0; for (const v of buf) max = Math.max(max, Math.abs(v));
      out.push([pos(), max]);
    }
    return out;
  });
  const level = (from, to) => { const v = samples.filter(([ms]) => ms >= from && ms <= to).map(([, l]) => l).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
  const full = level(250, 850), low = level(1800, 2700), back = level(3800, 4300);
  assert(full > 0.2, `playback too quiet before the dip: ${full} (${samples.length} samples)`);
  assert(near(low / full, 0.25, 0.06), `playback under the dip is ${(low / full).toFixed(3)} of full, want 0.25`);
  assert(near(back / full, 1, 0.08), `playback after the dip is ${(back / full).toFixed(3)} of full, want 1`);
  // still playing: silence the track from here on through applyProject; it must apply without stopping
  assert(await play.getAttribute("aria-pressed") === "true", "playback stopped early");
  await apply(await toneProject({ title: "Play", automation: [{ at_ms: 0, value: 0 }] }));
  await pause(250);
  const quiet = await page.evaluate(() => { const a = window.__analyser, b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); return m; });
  assert(quiet < 0.01, `a changed envelope was not applied while playing (level ${quiet})`);
  assert(await play.getAttribute("aria-pressed") === "true", "applying stopped playback");
  await play.click();
});

await step("no CSP violations, inline styles or console errors", async () => {
  const csp = await page.evaluate(() => window.__csp);
  assert(csp.length === 0, `CSP: ${csp.join("; ")}`);
  assert(problems.length === 0, problems.slice(0, 3).join(" | "));
});

await browser.close();
server.close();
const report = `${results.join("\n")}\n\n${failures ? `${failures} failed` : "all passed"}\n`;
await writeFile(out("browser-check.txt"), report);
console.log(report);
process.exit(failures ? 1 : 0);
