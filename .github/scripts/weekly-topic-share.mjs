import { writeFile, rename } from "node:fs/promises";
import pg from "pg";

// Use the original text so changes to the digest prompts do not change the measure.
const namedTopic = /\b(?:x402|agentic (?:commerce|payments?|checkout|treasury)|agent[- ](?:led|assisted) shopping|agentic shopping|agents?[- ](?:payments?|wallets?|checkout)|agent payments protocol|machine payments protocol|universal commerce protocol|machine[- ]to[- ]machine payments?|agent pay|trusted agent protocol|visa intelligent commerce|payments? for (?:ai )?agents?)\b/i;
const agent = /\b(?:agents?|agentic|machine.to.machine|autonomous software)\b/gi;
const payment = /\b(?:payments?|checkout|paying|wallets?|purchases?|stablecoins?|settlement|treasury|micropayments?|merchants?|invoic(?:e|ing))\b/i;
const protocol = /\b(?:MPP|AP2|ACP|UCP)\b/i;
const context = /\b(?:payments?|commerce|checkout|merchants?|stripe|tempo|stablecoins?)\b/i;

function matchesTopic(text) {
  const clean = text.replace(/https?:\/\/\S+/gi, " ");
  if (namedTopic.test(clean)) return true;
  return clean.split(/[.!?\n]+/).some(sentence => {
    if (protocol.test(sentence) && context.test(sentence)) return true;
    return Array.from(sentence.matchAll(agent)).some(match =>
      payment.test(sentence.slice(Math.max(0, match.index - 65), match.index + match[0].length + 65))
    );
  });
}

const destination = process.argv[2];
if (!destination) throw new Error("Expected output JSON path");
const start = Date.UTC(2026, 7, 2);
const weekMs = 7 * 86400000;
const end = start + Math.floor((Date.now() - start) / weekMs) * weekMs;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const weeks = [];
  for (let time = start; time < end; time += weekMs) {
    const { rows } = await db.query(`
      SELECT title, left(content_text, 2500) AS body
      FROM content
      WHERE published_at >= $1 AND published_at < $2 AND source_type <> 'clip'
        AND (lower(raw_entry->'feed'->>'url') ~
          'reddit[.]com/r/(claudeai|ai_agents|mcp|openclaw|hermesagent|localllama|llmdevs)/?[.]rss') IS NOT TRUE
    `, [new Date(time), new Date(time + weekMs)]);
    const matched = rows.filter(row => matchesTopic(row.title ?? "") || matchesTopic(row.body ?? "")).length;
    weeks.push({ start: new Date(time).toISOString().slice(0, 10), matched, total: rows.length });
  }
  await db.query("COMMIT");
  if (!weeks.some(week => week.total)) throw new Error("No archive data found");
  const temporary = destination + "." + process.pid + ".tmp";
  await writeFile(temporary, JSON.stringify(weeks, null, 2) + "\n");
  await rename(temporary, destination);
} finally {
  await db.end();
}
