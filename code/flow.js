// Receptionist flow: one incoming WhatsApp message in, replies out.
// Order: an open booking step first, then person / booking / greeting, then answers from the facts.
// Bookings and hand-offs are decided here in code, never by a model.

import * as wa from "../wa.js";
import { matchFacts, priceGuard } from "./brain.js";

const HUMAN = /\b(person|human|real person|agent|manager|owner|call me|phone call|talk to)\b/i;
const BOOK = /\b(book|booking|appointment|schedule|send someone|come out|come over|availab\w*|free time|estimate visit)\b/i;
const HELLO = /^(hi+|hello|hey|hiya|good (morning|afternoon|evening))[\s!.,]*$/i;
const THANKS = /^(thanks|thank you|thx|ok|okay|great|perfect|cool|got it)[\s!.,]*$/i;
const CHANGE = /^\s*change\s*$/i;
const CANCEL = /^\s*cancel\s*$/i;

const prettyPhone = (d) => d.startsWith("1") && d.length === 11 ? `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : "+" + d;

// Next 3 working days (Mon to Sat) x the business's time windows = up to 9 rows.
export function freeSlots(biz, now = new Date()) {
  const rows = [];
  const d = new Date(now);
  while (rows.length < 9) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 0) continue; // Sunday closed
    const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    for (const w of biz.slots) rows.push({ id: `slot:${day}:${w}`, title: `${day.replace(",", "")}, ${w}`.slice(0, 24), description: "Diagnostic visit" });
  }
  return rows.slice(0, 9);
}

async function offerSlots(biz, to, st, intro) {
  st.step = "slot";
  await wa.sendList(to, intro || "Here are the next free times. Tap one:", "Pick a time", freeSlots(biz), "Free times");
}

async function handoff(biz, to, st, name, last, say) {
  if (say) await wa.sendText(to, say);
  await wa.sendTemplate(biz.ownerPhone, "handoff_alert", biz.templates.handoff_alert.lang, [name || "Customer", prettyPhone(to), String(last).slice(0, 120)]);
  st.handoffs = (st.handoffs || 0) + 1;
}

async function menu(biz, to, text) {
  await wa.sendButtons(to, text, [{ id: "book", title: "Book a visit" }, { id: "prices", title: "Prices" }, { id: "human", title: "Talk to a person" }]);
}

// store: get/set by key. ai: null (no-AI mode) or async (history) => { reply, action }.
// info: callback for the log (what matched, what the guard did).
export async function handle(biz, store, m, { ai = null, info = () => {} } = {}) {
  const to = m.from;
  const st = store.get("chat:" + to) || { step: null, history: [], booking: null };
  const text = (m.text || "").trim();
  const id = m.buttonId || m.listId || "";
  st.name = st.name || (m.name || "").split(" ")[0];
  st.history.push({ role: "user", text });
  const save = () => store.set("chat:" + to, st);

  // 1. Asking for a person always works, even in the middle of a booking.
  if (id === "human" || (!id && HUMAN.test(text))) {
    st.step = null;
    await handoff(biz, to, st, st.name, text, `Sure! I've asked ${biz.ownerName} from our office to message you here. During open hours that's usually within 15 minutes.`);
    return save();
  }

  // 2. An open booking step takes the message next.
  if (st.step === "slot") {
    if (id.startsWith("slot:")) {
      st.pending = { slotTitle: m.text };
      st.step = "zip";
      await wa.sendText(to, `Got it: *${m.text}*. What's the ZIP code of the home?`);
      return save();
    }
    await offerSlots(biz, to, st, "Please tap one of the times in the list (or type *person* to talk to us).");
    return save();
  }
  if (st.step === "zip") {
    const zip = (text.match(/\b\d{5}\b/) || [])[0];
    if (!zip) { await wa.sendText(to, "Please send a 5-digit ZIP code, like 85016."); return save(); }
    if (!biz.serviceZips.includes(zip)) {
      st.step = null;
      await handoff(biz, to, st, st.name, `Booking outside area, ZIP ${zip}`, `Sorry, ${zip} is outside our usual area (Phoenix, Tempe, Scottsdale, Mesa). I've asked ${biz.ownerName} if we can still help. He'll reply here.`);
      info("data", `ZIP ${zip} not in serviceZips: no booking, hand-off to the owner`);
      return save();
    }
    st.pending.zip = zip;
    st.step = "problem";
    await wa.sendText(to, "Last one: what's going on? For example: AC blowing warm air.");
    return save();
  }
  if (st.step === "problem") {
    if (text.length < 2) { await wa.sendText(to, "Just a few words about the problem, please."); return save(); }
    st.pending.problem = text.slice(0, 140);
    st.step = "confirm";
    await wa.sendButtons(to, `Please check:\n*${st.pending.slotTitle}*\nZIP ${st.pending.zip}\nProblem: ${st.pending.problem}\n\nDiagnostic visit $89, taken off the bill if you go ahead with the repair.`, [{ id: "confirm", title: "Confirm" }, { id: "retime", title: "Change time" }]);
    return save();
  }
  if (st.step === "confirm") {
    if (id === "retime" || /change|another|different/i.test(text)) { await offerSlots(biz, to, st, "No problem. Pick another time:"); return save(); }
    if (id === "confirm" || /^(y|yes|yep|confirm|ok|okay|sure)\b/i.test(text)) {
      const moved = !!st.booking;
      st.booking = { ...st.pending, name: st.name, phone: prettyPhone(to) };
      st.step = null;
      await wa.sendText(to, `${moved ? "Moved" : "You're booked"}, ${st.name || "thanks"}! ✅\n*${st.booking.slotTitle}*\nThe tech will text you when he's on the way. Reply CHANGE to pick another time or CANCEL to cancel.`);
      await wa.sendTemplate(biz.ownerPhone, "booking_alert", biz.templates.booking_alert.lang, [st.name || "Customer", st.booking.slotTitle, st.booking.zip, st.booking.problem, st.booking.phone]);
      info("booking", moved ? "Booking moved" : "New booking", st.booking);
      return save();
    }
    await wa.sendButtons(to, "Shall I book it?", [{ id: "confirm", title: "Confirm" }, { id: "retime", title: "Change time" }]);
    return save();
  }

  // 3. Commands and clear intents.
  if (CHANGE.test(text) && st.booking) { await offerSlots(biz, to, st, "Sure. Pick a new time:"); return save(); }
  if (CANCEL.test(text) && st.booking) {
    info("booking", "Booking cancelled", { ...st.booking, cancelled: true });
    st.booking = null;
    await wa.sendText(to, "Cancelled. No charge. Message us any time if you need us again.");
    return save();
  }
  if (id === "book" || id === "estimate" || BOOK.test(text)) { await offerSlots(biz, to, st, "Happy to book a visit. Here are the next free times. Tap one:"); return save(); }
  if (HELLO.test(text)) { await menu(biz, to, `Hi${st.name ? " " + st.name : ""}! 👋 This is ${biz.name}. Ask me anything about prices, hours or our area, or book a visit.`); return save(); }
  if (THANKS.test(text)) { await wa.sendText(to, "You're welcome! Anything else, just message here."); return save(); }
  if (id === "prices") {
    const f = biz.facts.filter((x) => ["diag", "tuneup", "install"].includes(x.id));
    await wa.sendText(to, f.map((x) => x.a).join("\n\n"));
    return save();
  }

  // 4. Answer from the business facts.
  let reply = "", action = "none", matched = [];
  if (ai) {
    try {
      ({ reply, action } = await ai(st.history));
      info("ai", "AI reply (JSON)", { reply, action });
    } catch (e) {
      info("bad", "AI failed (" + e.message + "), using no-AI mode for this message");
    }
  }
  if (!reply) {
    matched = /^\d{5}$/.test(text) ? [] : matchFacts(biz, text);
    if (!/^\d{5}$/.test(text)) info("match", matched.length ? "Matched facts: " + matched.map((x) => `${x.fact.id} (score ${x.score})`).join(", ") : "No fact matched", matched.map((x) => ({ clause: x.clause, fact: x.fact.id, score: x.score })));
    if (/^\d{5}$/.test(text)) {
      const ok = biz.serviceZips.includes(text);
      reply = ok ? `Yes, we serve ${text}. Want me to book a visit?` : `Sorry, ${text} is outside our usual area. I can ask ${biz.ownerName} if we can still help.`;
      action = ok ? "offer" : "none";
    } else if (matched.length) {
      reply = matched.map((x) => x.fact.a).join("\n\n");
      if (matched.some((x) => ["emergency", "install"].includes(x.fact.id))) action = "offer";
    } else {
      action = "handoff";
    }
  }

  const g = priceGuard(biz, reply);
  if (!g.ok) { info("bad", `Price guard: ${g.bad.join(", ")} is not in the business facts. Reply blocked, hand-off instead.`); reply = ""; action = "handoff"; }

  if (action === "handoff") {
    await handoff(biz, to, st, st.name, text, reply || `Good question. I don't have that in my notes, so I won't guess. I've asked ${biz.ownerName} from our office and he'll reply here.`);
  } else if (action === "book") {
    if (reply) await wa.sendText(to, reply);
    await offerSlots(biz, to, st);
  } else if (action === "offer") {
    await wa.sendButtons(to, reply, [{ id: "book", title: "Book a visit" }, { id: "human", title: "Talk to a person" }]);
  } else {
    await wa.sendText(to, reply);
  }
  st.history.push({ role: "model", text: reply });
  return save();
}
