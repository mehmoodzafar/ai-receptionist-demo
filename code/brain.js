// The answer step. Two modes, same business facts, same guards:
//   1. No-AI mode: finds the matching facts by keywords and replies with their exact wording.
//   2. AI mode: Gemini writes the reply from the same facts (server key, or a visitor's own key).
// Either way the code, not the model, decides bookings and hand-offs, and a price that is
// not in the facts never reaches the customer (priceGuard).

const norm = (s) => " " + String(s || "").toLowerCase().replace(/[^a-z0-9/ ]+/g, " ")
  .split(/\s+/).filter(Boolean).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)).join(" ") + " ";

// Score one clause against every fact. Phrases count more than single words.
// A key used by several facts ("service") counts less than a key only one fact has ("goodman").
function scoreFacts(biz, clause) {
  const t = norm(clause);
  const uses = {};
  biz.facts.forEach((f) => new Set(f.keys.map((k) => norm(k).trim())).forEach((k) => (uses[k] = (uses[k] || 0) + 1)));
  return biz.facts.map((f) => {
    let s = 0;
    for (const k of f.keys) {
      const nk = norm(k).trim();
      if (!nk) continue;
      if (t.includes(" " + nk + " ")) s += (nk.includes(" ") ? 2 * nk.split(" ").length : 1) / uses[nk];
    }
    s = Math.round(s * 100) / 100;
    return { fact: f, score: s };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}

// Split "what are your hours and how much is a tune up?" into clauses, best fact per clause.
export function matchFacts(biz, text) {
  const clauses = String(text).split(/[?.!;\n]+|\band\b|\balso\b/i).map((c) => c.trim()).filter((c) => c.length > 1);
  const out = [];
  for (const c of clauses) {
    const best = scoreFacts(biz, c)[0];
    if (best && !out.some((o) => o.fact.id === best.fact.id)) out.push({ ...best, clause: c });
  }
  return out.slice(0, 3);
}

// Every $ amount in a reply must appear in the business facts, or the reply is blocked.
export function priceGuard(biz, reply) {
  const known = new Set(biz.facts.flatMap((f) => (f.a.match(/\$\d[\d,]*(\.\d+)?/g) || [])));
  const used = reply.match(/\$\d[\d,]*(\.\d+)?/g) || [];
  const bad = used.filter((p) => !known.has(p));
  return { ok: bad.length === 0, bad };
}

export function buildPrompt(biz) {
  return `You are the WhatsApp receptionist for ${biz.name} (HVAC: heating and air conditioning) in ${biz.city}.
Business facts (the ONLY things you know):
${biz.facts.map((f) => `- ${f.q}: ${f.a}`).join("\n")}

Rules:
- Answer ONLY from the facts. NEVER invent a price, service, time or policy. If the answer is not in the facts, set action "handoff" and say you'll ask ${biz.ownerName} from the office.
- Short, warm, plain English. 1 to 3 sentences. No markdown except *bold*.
- If the customer wants a visit, an estimate or a time, set action "book". Do not offer times yourself: the system sends the free times.
- If the customer asks for a person, a call or a manager, set action "handoff".
- Answer every question in the message.
Reply with JSON only: {"reply": "...", "action": "none" | "book" | "handoff"}`;
}

const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent";

// history: [{ role: "user" | "model", text }]
export async function geminiReply(biz, history, apiKey) {
  const r = await fetch(GEMINI, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: buildPrompt(biz) }] },
      contents: history.slice(-10).map((m) => ({ role: m.role, parts: [{ text: String(m.text).slice(0, 500) }] })),
      generationConfig: { temperature: 0.3, responseMimeType: "application/json" }
    })
  });
  if (!r.ok) throw new Error("Gemini " + r.status);
  const j = await r.json();
  const text = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text).join("");
  const out = JSON.parse(text);
  return { reply: String(out.reply || ""), action: ["book", "handoff"].includes(out.action) ? out.action : "none" };
}
