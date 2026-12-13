import { createKit } from "./kit.js";
import * as wa from "./wa.js";
import { handle } from "./code/flow.js";
import { geminiReply } from "./code/brain.js";

const biz = await (await fetch("./code/business.json")).json();
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Chat memory (the server keeps this in Redis or a database).
const mem = new Map();
const store = { get: (k) => mem.get(k), set: (k, v) => mem.set(k, v) };

let seq = 148;
const customer = { wa_id: "1555010" + String(seq).padStart(4, "0"), name: "Sarah Lee" };

// ---- Answer mode: server AI (only where /api/chat exists), the visitor's own key, or no AI.
let mode = "none", userKey = "", fakeAI = null;
async function serverAI(history) {
  const r = await fetch("./api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ history: history.slice(-10) }) });
  if (!r.ok) throw new Error("server " + r.status);
  return r.json();
}
function currentAI() {
  if (fakeAI) return fakeAI;
  if (mode === "server") return serverAI;
  if (mode === "key" && userKey) return (h) => geminiReply(biz, h, userKey);
  return null;
}
function showMode() {
  $("#mode").innerHTML = mode === "server" ? "Answer mode: <b>AI</b> (Gemini, key kept on the server)"
    : mode === "key" ? "Answer mode: <b>AI</b> (Gemini, your key, this tab only)"
    : "Answer mode: <b>No-AI</b> (keyword match on the business info)";
}
try {
  const h = await fetch("./api/chat", { method: "GET" });
  if (h.ok && (await h.json()).ai) mode = "server";
} catch {}
showMode();
$("#keyform").addEventListener("submit", (e) => {
  e.preventDefault();
  userKey = $("#key").value.trim();
  $("#key").value = "";
  mode = userKey ? "key" : (mode === "server" ? "server" : "none");
  showMode();
});

const kit = createKit({
  customer,
  onMessage: (m) => handle(biz, store, m, { ai: currentAI(), info })
});

function info(kind, title, json) {
  kit.logStep(kind === "bad" ? "bad" : "data", title, json ?? null);
  if (kind === "booking") renderBookings(title, json);
}

// ---- Business info: the only source of answers
$("#facts").innerHTML = `<tr><th>Topic</th><th>What the receptionist may say</th></tr>` +
  biz.facts.map((f) => `<tr><td><b>${esc(f.q)}</b></td><td>${esc(f.a)}</td></tr>`).join("") +
  `<tr><td><b>Area ZIPs</b></td><td>${biz.serviceZips.join(", ")}</td></tr>`;

// ---- Bookings
const bookings = [];
function renderBookings(title, b) {
  if (title === "New booking") bookings.push({ ...b, status: "Booked" });
  else {
    const last = bookings.findLast((x) => x.phone === b.phone && x.status !== "Cancelled");
    if (last) Object.assign(last, title === "Booking moved" ? { ...b, status: "Moved" } : { status: "Cancelled" });
  }
  $("#bookings").innerHTML = `<tr><th>Name</th><th>Time</th><th>ZIP</th><th>Problem</th><th>WhatsApp</th><th>Status</th></tr>` +
    bookings.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.slotTitle)}</td><td>${esc(x.zip)}</td><td>${esc(x.problem)}</td><td>${esc(x.phone)}</td><td>${esc(x.status)}</td></tr>`).join("");
  showPane("p-book");
}

// ---- Owner alerts (templates to the owner's number)
wa.onSend((p) => {
  if (p.type !== "template" || p.to === customer.wa_id) return;
  const params = p.template.components[0].parameters.map((x) => x.text);
  const text = biz.templates[p.template.name].text.replace(/\{\{(\d+)\}\}/g, (_, i) => params[i - 1] ?? "");
  if (!document.querySelector("#alerts .alert")) $("#alerts").innerHTML = "";
  $("#alerts").insertAdjacentHTML("afterbegin", `<div class="alert"><div class="tpl">WhatsApp template "${esc(p.template.name)}" to the owner (${esc(biz.ownerName)})</div>${esc(text)}</div>`);
  if (p.template.name === "handoff_alert") setTimeout(() => showPane("p-alert"), 700);
});

// ---- Tabs
function showPane(id) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.pane === id));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.id === id));
}
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showPane(b.dataset.pane)));

// ---- Try buttons
function newChat() {
  seq += 1;
  customer.wa_id = "1555010" + String(seq).padStart(4, "0");
  $("#chat").innerHTML = "";
}
let running = false;
async function play(steps, opts = {}) {
  if (running) return;
  running = true;
  document.querySelectorAll(".try button").forEach((b) => (b.disabled = true));
  if (!opts.keep) newChat();
  try { await kit.script(steps); } finally {
    running = false;
    fakeAI = null;
    document.querySelectorAll(".try button").forEach((b) => (b.disabled = false));
  }
}
$("#t-two").onclick = () => play([{ text: "Hi" }, { text: "What are your hours and how much is a tune up?" }]);
$("#t-price").onclick = () => play([{ text: "How much for a new AC unit?" }]);
$("#t-unknown").onclick = () => play([{ text: "Do you clean air ducts?" }]);
$("#t-emerg").onclick = () => play([{ text: "My AC stopped working and it's 110 outside" }]);
$("#t-book").onclick = () => play([{ text: "Can you send someone out this week?" }, { tap: "" }, { text: "85016" }, { text: "AC blowing warm air" }, { tap: "Confirm" }]);
$("#t-guard").onclick = () => {
  fakeAI = async () => ({ reply: "A new 3-ton AC is about $4,500 installed.", action: "none" });
  kit.logStep("data", "Price guard test: the next answer is a SIMULATED AI reply with a made-up price", null);
  play([{ text: "Ballpark, what does a new AC cost?" }]);
};
$("#t-human").onclick = () => play([{ text: "Can I talk to a real person?" }]);
$("#t-forged").onclick = () => { showPane("p-log"); kit.forged(); };
$("#t-new").onclick = () => { newChat(); kit.bubble("them", "<i>New chat. Type anything to start.</i>"); $("#msg").focus(); };

kit.bubble("them", "<i>Type a question like a customer would, or press a button on the left.</i>");
