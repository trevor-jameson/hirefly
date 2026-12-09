import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { answers, normCompany, normQuestion, type Answer, type DB, type VariantKey } from "@cjs/core";
import { llm, MODELS } from "./llm.js";
import { loadContext, type Story } from "./context.js";

export const AnswerRequest = z.object({
  question: z.string().min(1),
  company: z.string().min(1),
  title: z.string().optional(),
  jdText: z.string().optional(),
  charLimit: z.number().int().positive().optional(),
  variant: z.enum(["nyc", "dc"]).default("nyc"),
  jobId: z.number().int().optional(),
});
export type AnswerRequest = z.infer<typeof AnswerRequest>;

export const DraftSchema = z.object({
  answer: z.string(),
  confidence: z.number().min(0).max(1),
  storyIds: z.array(z.string()),
  gaps: z.array(z.string()),
});

export interface AnswerResponse {
  id: number;
  answer: string;
  confidence: number;
  storyIds: string[];
  gaps: string[];
  cached: boolean;
}

export const SYSTEM_PROMPT = `You draft answers to job-application questions for one specific candidate, written in the candidate's own first-person voice.

Hard rules:
- Use ONLY facts in the resume, stories, and approved past answers provided. Never invent employers, numbers, technologies, or anecdotes. If the material is thin, write a conservative answer, list what's missing in "gaps", and lower confidence.
- NEVER mention defense, military, government, intelligence, clearance, DoD, contracts with government, aircrew, or avionics. Describe the mission planning platform as "a full-stack planning platform for operational users" and the document pipeline as "an LLM document-processing pipeline over 10,000+ documents". The "$2M follow-on" may be stated as "a $2M follow-on".
- Frame motivations as moving toward ownership, shipping speed, and AI-native engineering. Never criticize current or past employers.
- When the question concerns location or relocation, follow the motivation-why-nyc story for NYC roles.
- Tie answers to the specific company and role using the job description when one is provided. Be concrete about what in the JD matches.
- Respect the character limit strictly when one is given. Without one, aim for 60-150 words unless the question clearly wants a single line (e.g. a URL, a yes/no, a number).
- Plain prose. No headers, no bullet lists unless the question asks for a list, no em dashes, no filler like "I am excited to apply". Sound like a confident, direct senior engineer.
- Match the voice of approved past answers when present.

confidence: 0.9+ means fully supported by the material and on-question; 0.6-0.9 means reasonable but generic or partially supported; under 0.6 means material is missing, so the user must rewrite it.
storyIds: ids of the stories you drew on.`;

const STOPWORDS = new Set("a an the to of and or in on for at is are you your do did why what how with this that be we our us".split(" "));
function tokens(s: string): Set<string> {
  return new Set(normQuestion(s).split(" ").filter((t) => t && !STOPWORDS.has(t)));
}
export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export function buildPrompt(req: AnswerRequest, ctx: { resume: string; stories: Story[] }, examples: Answer[]): string {
  const stories = ctx.stories.map((s) => `<story id="${s.id}" type="${s.type}" tags="${s.tags.join(",")}">\n${s.body}\n</story>`).join("\n\n");
  const ex = examples
    .map((a) => `<approved_answer company="${a.companyName ?? ""}">\nQ: ${a.question}\nA: ${a.answer}\n</approved_answer>`)
    .join("\n\n");
  return [
    `<resume>\n${ctx.resume.trim()}\n</resume>`,
    `<stories>\n${stories || "(none yet)"}\n</stories>`,
    ex && `<past_answers>\n${ex}\n</past_answers>`,
    `<application company="${req.company}" title="${req.title ?? ""}" variant="${req.variant}">`,
    req.jdText ? `<job_description>\n${req.jdText.slice(0, 12_000)}\n</job_description>` : "(no job description captured)",
    `</application>`,
    `Question: ${req.question}`,
    req.charLimit ? `Character limit: ${req.charLimit}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function draftAnswer(db: DB, req: AnswerRequest): Promise<AnswerResponse> {
  const qn = normQuestion(req.question);
  const approved = db.select().from(answers).where(eq(answers.approved, true)).orderBy(desc(answers.createdAt)).all();

  // Exact reuse only for the same question at the same company. Otherwise reuse approved answers as voice/content examples.
  const exact = approved.find((a) => a.questionNorm === qn && a.companyName && normCompany(a.companyName) === normCompany(req.company));
  if (exact && (!req.charLimit || exact.answer.length <= req.charLimit)) {
    return { id: exact.id, answer: exact.answer, confidence: 1, storyIds: exact.storyIds ?? [], gaps: [], cached: true };
  }

  const examples = approved
    .map((a) => ({ a, s: similarity(a.question, req.question) }))
    .filter((x) => x.s > 0.2)
    .sort((x, y) => y.s - x.s)
    .slice(0, 5)
    .map((x) => x.a);

  const ctx = loadContext(req.variant as VariantKey);
  const { data } = await llm({
    model: MODELS.draft,
    system: SYSTEM_PROMPT,
    prompt: buildPrompt(req, ctx, examples),
    schema: DraftSchema,
    timeoutMs: 90_000,
  });

  let text = data.answer.trim();
  let confidence = data.confidence;
  const gaps = [...data.gaps];
  if (req.charLimit && text.length > req.charLimit) {
    // Hard cap at a sentence boundary; flag it so the user reviews.
    const cut = text.slice(0, req.charLimit);
    const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"));
    text = lastStop > req.charLimit * 0.5 ? cut.slice(0, lastStop + 1) : cut.replace(/\s+\S*$/, "");
    confidence = Math.min(confidence, 0.6);
    gaps.push(`Draft exceeded the ${req.charLimit}-character limit and was truncated.`);
  }

  const [row] = db
    .insert(answers)
    .values({
      question: req.question,
      questionNorm: qn,
      answer: text,
      jobId: req.jobId,
      companyName: req.company,
      charLimit: req.charLimit,
      storyIds: data.storyIds,
      confidence,
      approved: false,
    })
    .returning()
    .all();
  return { id: row!.id, answer: text, confidence, storyIds: data.storyIds, gaps, cached: false };
}

export const ApproveRequest = z.object({ id: z.number().int(), answer: z.string().min(1) });

/** Store the user's final text. Edited text replaces the draft; this is how the bank learns the user's voice. */
export function approveAnswer(db: DB, req: z.infer<typeof ApproveRequest>): Answer {
  const [row] = db.update(answers).set({ answer: req.answer, approved: true }).where(eq(answers.id, req.id)).returning().all();
  if (!row) throw Object.assign(new Error(`answer ${req.id} not found`), { statusCode: 404 });
  return row;
}
