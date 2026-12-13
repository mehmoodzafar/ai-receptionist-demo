# WhatsApp receptionist demo (sample HVAC business)

Live demo: https://mehmoodzafar.github.io/ai-receptionist-demo/

A WhatsApp receptionist for a home services business. It answers from the business's own info, never makes up a price, books visits (time, ZIP, problem) and hands the chat to a person when asked or when it doesn't know.

- `code/business.json`: everything the receptionist may say. A new business is a new copy of this file.
- `code/flow.js`: one incoming WhatsApp message in, replies out. Booking steps, hand-offs, CHANGE / CANCEL.
- `code/brain.js`: the answer step. No-AI mode (keyword match on the business info) or AI mode (Gemini, JSON reply). `priceGuard` blocks any dollar amount that is not in the business info.
- `wa.js`, `kit.js`: WhatsApp Cloud API message formats, webhook signature check (X-Hub-Signature-256), chat UI for the demo.
- `api/chat.js`: optional server for AI mode. Deploy on Vercel and set `GEMINI_API_KEY`; the page switches to AI mode by itself.

Sample business and test data. WhatsApp sends are shown as the exact Graph API JSON, not sent to a phone. Built by Mehmood Zafar.
