// Optional server for AI mode (Vercel serverless function, Node 20+).
// The Gemini key lives only in the GEMINI_API_KEY environment variable, never in the page.
// GET  /api/chat -> { ai: true } when a key is set (the page then switches to AI mode)
// POST /api/chat { history: [{ role, text }] } -> { reply, action }
// The prompt is built here from business.json, so this cannot be used as a free general chatbot.
import fs from "node:fs";
import path from "node:path";
import { geminiReply } from "../code/brain.js";

const biz = JSON.parse(fs.readFileSync(path.join(process.cwd(), "code", "business.json"), "utf8"));
const hits = new Map(); // best-effort limit per IP: 30 messages per 10 minutes

export default async function handler(req, res) {
  const key = process.env.GEMINI_API_KEY;
  if (req.method === "GET") return res.status(200).json({ ai: !!key });
  if (req.method !== "POST") return res.status(405).end();
  if (!key) return res.status(503).json({ error: "AI mode is off" });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0] || "x";
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 600000);
  if (list.length >= 30) return res.status(429).json({ error: "Too many messages, try again in a few minutes" });
  list.push(now); hits.set(ip, list);

  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10)
    .filter((m) => m && (m.role === "user" || m.role === "model"))
    .map((m) => ({ role: m.role, text: String(m.text || "").slice(0, 500) })) : [];
  if (!history.length) return res.status(400).json({ error: "No messages" });
  try {
    return res.status(200).json(await geminiReply(biz, history, key));
  } catch (e) {
    return res.status(502).json({ error: "AI error" });
  }
}
