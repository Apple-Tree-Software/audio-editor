# @boxkutter/audio-editor

An embeddable browser audio editor: a simple DAW. Record the microphone or MIDI, or upload sound files, and arrange them on a multi-track timeline with a piano roll, track mixer and effects. Every feature is an option, every word can be changed, and the look comes from CSS variables, so it can sit inside your own application. It is built the same way as `@boxkutter/video-editor` (same adapter, options, labels, undo state and layout ideas).

- **Everything runs in the browser** (Web Audio, MediaRecorder, Web MIDI). Nothing is sent anywhere except through *your* adapter. No server-side processing, no samples to download (instruments are synthesised).
- **You supply storage** through a small adapter (`mediaUrl`, `uploadMedia`, `saveProject`, `uploadExport`).
- **Three ways in:** a framework-free core, a React component, and an `<audio-editor>` web component (Vue, Angular, Svelte, plain HTML, Capacitor/Ionic shells).
- **Accessible:** every drag has a typed or button equivalent; keyboard, screen-reader labels, live status.

Browsers: current Chrome, Edge, Firefox, Safari. MIDI keyboards need Web MIDI (Chrome, Edge, Firefox; not Safari): the on-screen piano and computer keys work everywhere.

## Install

It is not published to a registry: apps in the stack vendor a build of a release tag (`vX.Y.Z`; current 0.2.1).

- **A bundled app** (React, Next.js): `npm pack` at the tag, put the tarball in the app's `vendor/` and depend on
  `"@boxkutter/audio-editor": "file:vendor/boxkutter-audio-editor-0.2.1.tgz"`. Or install from the repository
  (`npm install github:Apple-Tree-Software/audio-editor#v0.2.1`; the `prepare` script builds it).
- **A server-rendered app**: copy `element.js` and `styles.css` from `dist/` unchanged into `server/app/web/static/vendor/audio-editor/`, with a `README.md` there
  naming the version, tag and commit.

Used by Wave and Samba (a copy of 0.2.1 in `server/app/web/static/vendor/audio-editor`), and Pulse and the social kit (tarball 0.2.1).

React is an optional peer dependency (needed only for `/react`).

## React

```tsx
import { AudioEditor } from "@boxkutter/audio-editor/react";
import { emptyTimeline } from "@boxkutter/audio-editor";
import "@boxkutter/audio-editor/styles.css";

<AudioEditor
  project={{ title: "Song", timeline: emptyTimeline() }}
  adapter={{
    mediaUrl: (asset) => `/media/${asset.ref}`,
    uploadMedia: async (file, kind, onProgress) => ({ ref: await myUpload(file, onProgress), kind }),
    saveProject: async (project) => { await myApi.save(project); },
    uploadExport: async (file, onProgress, project, format) => ({ ref: await myUpload(file, onProgress), kind: "audio" }),
  }}
  options={{ features: { midi: false, effects: ["echo", "reverb"] } }}
  labels={{ play: "Listen" }}
/>
```

## Web component (no framework)

```html
<script type="module">
  import "@boxkutter/audio-editor/element";
  const el = document.querySelector("audio-editor");
  el.adapter = { mediaUrl, uploadMedia, saveProject };
  el.project = { title: "Demo", timeline: { assets: [], tracks: [], tempo: 120, beats_per_bar: 4, master_volume: 1 } };
  el.options = { features: { library: false } };
  el.addEventListener("ae-change", (e) => console.log(e.detail));   // the project
</script>
<audio-editor></audio-editor>
```

Set properties, not attributes. It renders in the light DOM so your CSS variables and `styles.css` apply. The bundle includes React.

## Using it

- **Upload:** sound files go on an audio track; a `.mid` file becomes one MIDI track and clip per track in the file (the tempo is adopted on an empty project).
- **Record:** arm a track (the **R** button, or *Record to* in the Record tab). An audio track records the microphone; a MIDI track records notes from a MIDI keyboard, the on-screen piano or the computer's keys (A W S E D F T G Y H U J K; Z and X change octave). Recording plays the other tracks (use headphones), with an optional count-in and metronome. A take never lands on top of existing clips: it goes on the first free track of that kind, or a new one.
- **Edit:** drag clips and their ends; the arrow keys nudge a selected clip. Select a MIDI clip to edit its notes in the piano roll (click to add, drag to move, drag the right edge to lengthen, Delete to remove).
- **Volume automation:** the **Vol** button on a track shows its volume line over the lane (the button is underlined when the track has one). Click the lane to add a point, drag a point to move it, double-click it or press Delete or Backspace to remove it. A focused point moves with Left and Right (a grid step; Shift: a bar) and Up and Down (5 %; Shift: 25 %). **+** adds a point at the playhead, on the line, and focuses it. While the line is shown the lane edits the line rather than the clips (clips still take the keyboard). Every change is one undo step.
- **Export:** *Mix to WAV* renders the whole mix offline (volume automation included, exactly as it plays); *MIDI file* writes the MIDI tracks. With `adapter.uploadExport` the file is stored by your server; the person can also download it unless `features.export.download` is false.

## The adapter

| Function | Needed for | Notes |
|---|---|---|
| `mediaUrl(asset)` | everything | A URL the browser can fetch (the sound is decoded in memory, so no `Range` support needed). Same origin, or CORS-enabled. |
| `uploadMedia(file, kind, onProgress)` | uploading and recording sound | Return `{ ref, kind: "audio" }`. Throw to refuse; the message is shown. Missing: sound upload and microphone recording are off. MIDI needs no storage: notes live in the project. |
| `saveProject(project)` | autosave, Save | Missing: no saving UI. |
| `uploadExport(file, onProgress, project, format)` | storing finished files | `format` is `"wav"` or `"midi"`. Optional. |
| `listMedia()` / `pickMedia()` | `features.library` | Your own sound library, in the editor or in your own window. |
| `onChange`, `onExported`, `onError` | | Hooks for your app. |

## Options

Pass only what differs from the defaults (`DEFAULT_CONFIG`).

```ts
options={{
  features: {
    upload: true | { accept: "audio/wav" },
    record: true | { microphone: true, midi: true, keyboard: true },
    library, midi, split, trim, fades, volume, pan, speed,
    effects: true | ["echo", "reverb"],
    mixer, automation, tracks, arrange, history, zoom, metronome, tempo,
    export: true | { wav: true, midi: true, download: true },
    preview, mediaPanel, inspector, projectBar,
  },
  limits: { maxDurationMs, maxTracks, maxClips, maxAssets, maxUploadBytes, maxRecordingMs },
  audio: { exportSampleRate: 44100, exportBitDepth: 16, recordingLatencyMs: 0, countInBeats: 4, microphoneProcessing: false },
  instruments: { ...INSTRUMENTS, harp: { label: "Harp", wave: "triangle", attack: 0.002, decay: 1, sustain: 0.1, release: 0.4, gain: 0.5, program: 46 } },
  autosave: 1500 | false,
  zoom: 40,
  layout: "workspace" | "stacked",
}}
```

`recordingLatencyMs`: a recording is placed this much earlier so it lines up with what was playing; measure it on your audio set-up (a loopback test works). The microphone is recorded raw (no echo cancelling or noise suppression), as music needs; `microphoneProcessing: true` suits speech through speakers.

## Fitting it in

- **Words:** `labels={{ ... }}` replaces any text (`DEFAULT_LABELS`), including translations.
- **Look:** set `--ae-accent`, `--ae-bg`, `--ae-text`, `--ae-border`, `--ae-audio`, `--ae-midi`, `--ae-record`, `--ae-radius`, `--ae-font` and the rest at the top of `styles.css` on any ancestor. Dark mode follows `prefers-color-scheme`, or set `data-theme="dark" | "light"` on `.ae-root`. Give it a height with `--ae-height` (default `calc(100vh - 2rem)`); below 62rem wide the parts stack.
- **Your own styles:** skip `styles.css`, target the `.ae-*` classes, or pass `classNames={{ button: "btn", input: "form-control", panel: "card" }}`.
- **Extra UI:** `header`, `barStart`, `exportActions(media, project, format)`. **Imperative:** `ref` gives `getProject()`, `save()` and `applyProject()` (below); the web component has the same three methods.

## Changing the open project (`applyProject`)

```ts
interface ApplyProjectOptions { asUndoStep?: boolean; label?: string }
applyProject(project: Project, options?: ApplyProjectOptions): Promise<void>   // on the React ref and on <audio-editor>
```

Replaces the open project's title and timeline (volume automation included) in place, without reopening the editor, for example after a host's own tool has changed the project. The timeline is normalised as on load (`normaliseTimeline`); limits are not applied, as on load.

- `asUndoStep: true` (default): one undo step. Undo returns the timeline to exactly what it was before; Redo applies the project again. `false`: the project replaces the open one and the history starts again.
- The playhead stays where it is (moved back to the new end if it is past it); zoom, snap, grid and the shown automation lines stay; the selection stays if its clip id is still there.
- It counts as an edit: the project is unsaved, `adapter.onChange` (and `ae-change`) fire, and autosave runs.
- The title is replaced but, like typing a title, it is not part of the undo history. `project.id`, when given, becomes the open project's id. `label` is for the host's own records.
- It resolves once the editor shows the new project; sound files it adds keep loading in the background (as on open). On `<audio-editor>` before the editor is showing, it simply sets `project`. Setting `el.project` (or a new React `key`) still opens a project afresh with an empty history.

## Volume automation

A track can carry a volume envelope in timeline time, `track.automation.gain`: a list of `{ at_ms, value }` points. `value` is a linear multiplier from 0 (silent) to 2 (1 is unchanged); the volume moves in straight lines between points and holds flat before the first and after the last; no points means no effect. Two points at the same time make a step. It multiplies with the track fader, clip volume and clip fades, and is applied after the track's effects (so an echo or reverb tail follows it). Playback (a gain node per track, scheduled from the play position and rescheduled on seek or edit, without a restart) and the WAV mix use the same schedule, so they match. Loading normalises it: sorted, times rounded and kept from 0 to the maximum length, values clamped to 0–2, non-numbers dropped, at most 5,000 points, and an empty envelope left out.

```ts
import { duckEnvelope, gainAt, setTrackAutomation } from "@boxkutter/audio-editor";

// lower a music track to 25 % under speech, 250 ms ramps, never past the end
const gain = duckEnvelope(speech /* { start_ms, end_ms }[] */, { level: 0.25, rampMs: 250, lengthMs: 30_000 });
timeline = setTrackAutomation(timeline, musicTrackId, gain);
gainAt(gain, 12_000); // the multiplier at 12 s
```

| Export | Signature | |
|---|---|---|
| `AutomationPoint` | `{ at_ms: number; value: number }` | |
| `TrackAutomation` | `{ gain?: AutomationPoint[] }` | `Track.automation?` |
| `TimeSpan` | `{ start_ms: number; end_ms: number }` | |
| `DuckOptions` | `{ level: number; rampMs?: number; releaseMs?: number; align?: "outside" \| "centre"; lengthMs?: number }` | `rampMs` default 250; `releaseMs` default `rampMs`; `align` default `"outside"` (fully lowered for the whole span) |
| `gainAt` | `(points, at_ms) => number` | 1 with no points |
| `duckEnvelope` | `(spans, options) => AutomationPoint[]` | Spans sorted and joined when the volume would not have time to come back up between them; a span at 0 starts lowered, one reaching `lengthMs` stays lowered |
| `normaliseAutomation` | `(points) => AutomationPoint[]` | |
| `setTrackAutomation` | `(timeline, trackId, points) => Timeline` | Normalised; `[]` removes it |
| `addAutomationPoint` | `(timeline, trackId, point) => { timeline, index }` | |
| `moveAutomationPoint` | `(timeline, trackId, index, { at_ms?, value? }) => Timeline` | Kept between its neighbours |
| `removeAutomationPoint` | `(timeline, trackId, index) => Timeline` | |
| `trackGain` | `(track) => AutomationPoint[]` | |
| `scheduleAutomation` | `(param, points, fromMs, startAt, atOf, scale?) => void` | For your own Web Audio graph |
| `MAX_AUTOMATION_GAIN`, `MAX_AUTOMATION_POINTS` | `2`, `5000` | |

`features.automation: false` hides the Vol button and the line; a project's automation still plays and mixes.

## Core (any UI)

`@boxkutter/audio-editor` exports the timeline model and operations (`addAssetClip`, `addMidiClip`, `splitClip`, `trimStart`, `moveClip`, `setTrackEffect`, …), note operations (`addNote`, `quantizeNotes`, …), the undo state (`reduce`), the engine (`AudioEngine`: play, record-side helpers, offline render), the mix (`scheduleTimeline`), recording (`Microphone`, `MidiInput`, `NoteRecorder`), Standard MIDI File reading and writing (`parseMidi`, `writeMidi`, `importMidi`), WAV encoding (`encodeWav`) and peaks, configuration (`resolveConfig`) and labels. The project data is described by `schema/project.schema.json`, so native apps and server-side renderers can read and write the same projects.

## Limits

- Sound files are decoded whole in memory: very long files (an hour of stereo is ~1 GB decoded) are impractical.
- Microphone takes are compressed (WebM/Opus, Ogg or MP4, whatever the browser records) and aligned by the latency setting, not sample-accurately.
- The WAV is rendered offline in the browser, so the tab must stay open. Compressed formats (MP3, AAC) are not produced; convert on your server if needed.
- Media files are not validated by the package; validate on your server. Your server should also validate saved projects against the schema.

## Development

```bash
cd audio-editor
npm install
npm run typecheck && npm test && npm run build
npm run browser-check     # needs `npx playwright install chromium` once
```

The browser check (`demo/check.mjs`) serves the built element on the demo page (`node demo/serve.mjs`) under a strict Content-Security-Policy and drives it in headless Chromium: `applyProject`, drawing volume automation with the pointer and keyboard, and the envelope in playback and in the WAV mix. Results go to `test-results/`.

`~/Code/stack/bin/check audio-editor` runs typecheck, tests and build. Release: bump `version`, run the checks (`npm run typecheck && npm test && npm run build && npm run browser-check && npm audit`), tag `vX.Y.Z` and push the tag (there is no hosted CI); apps then vendor it as in Install.
