// The demo host: an adapter that keeps everything in this browser.
const KEY = "audio-editor-demo";
const media = new Map();
const exports = [];

const keep = (file, kind) => {
  const ref = `local-${crypto.randomUUID()}`;
  media.set(ref, URL.createObjectURL(file));
  return { ref, name: file.name, kind };
};

const adapter = {
  mediaUrl: (asset) => media.get(asset.ref) ?? asset.ref,
  uploadMedia: async (file) => keep(file, "audio"),
  saveProject: async (project) => {
    // object URLs do not outlive the page, so the demo keeps only the title
    localStorage.setItem(KEY, JSON.stringify({ title: project.title }));
    return {};
  },
  uploadExport: async (file) => {
    exports.push(file);
    return keep(file, "audio");
  },
  onError: (error) => console.warn("editor:", error),
};

await customElements.whenDefined("audio-editor");
const el = document.querySelector("audio-editor");
const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
el.adapter = adapter;
el.project = { title: saved?.title ?? "Demo song", timeline: { assets: [], tracks: [], tempo: 120, beats_per_bar: 4, master_volume: 1 } };
// for the browser check: the element, the stored exports, and a way to put a sound in the store
window.__editor = el;
window.__exports = exports;
window.__keep = (file) => keep(file, "audio").ref;
