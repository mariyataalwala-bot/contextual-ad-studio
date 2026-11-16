// Shared shell behaviour for the four studio pages (YouTube · In-Image · 2-in-1 · Open Web).
// Every page works without this file; pages call it as window.mk?.busy(true) so a missing script is never an error.
(() => {
  const root = document.documentElement;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  window.mk = {
    // the signal line under the top bar sweeps while a job is running
    busy(on) { root.toggleAttribute("data-busy", !!on); },
    // the monitor's state chip (#mkState): mk.state("Running", "sig") — tones: "" | "sig" | "ok" | "warn" | "bad"
    state(text, tone = "") { const el = document.getElementById("mkState"); if (!el) return; el.textContent = text; el.className = "mk-chip" + (tone ? " " + tone : ""); },
  };

  // top bar: which AI answers, and whether renders are queued
  const st = document.getElementById("mkStatus");
  const paint = (s) => {
    if (!st) return;
    const ok = !!s.hasKey;
    st.innerHTML = `<i class="mk-lamp ${ok ? "ok" : "bad"}"></i><span>${ok ? "AI · " + esc(s.provider || "ready") : "No AI key"}${s.queue ? " · " + esc(s.queue) + " queued" : ""}</span>`;
    st.title = ok ? "The AI that reads pictures and writes copy is connected." : "No AI key is set. Add one under Settings on the YouTube tab, on the computer running the app.";
  };
  const poll = () => fetch("/api/status").then((r) => (r.ok ? r.json() : null)).then((s) => s && paint(s)).catch(() => {});
  poll(); setInterval(() => { if (!document.hidden) poll(); }, 30000);

  // Ctrl / ⌘ + Enter presses the page's main action: [data-mk-go], else #go
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter") return;
    const b = [...document.querySelectorAll("[data-mk-go], #go")].find((x) => !x.disabled && x.offsetParent !== null);
    if (b) { e.preventDefault(); b.click(); }
  });
})();
