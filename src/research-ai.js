// AI 주목 칸에 쓸 최신 AI 소식을 Claude가 웹에서 찾아 정리한다 (하루 묶음당 한 번 실행).
// Claude Code의 WebSearch·WebFetch 도구만 허용한다. 실패하면 호출한 쪽이 기본 설명 주제(topics.json의 ai 묶음)로 대신한다.
//   node src/research-ai.js [개수]    결과만 확인 (게시물은 만들지 않음)
import { z } from "zod";
import { pathToFileURL } from "node:url";
import { runClaude } from "./write-post.js";
import { todayKST, log } from "./common.js";

const Source = z.object({ name: z.string(), url: z.string().url(), published: z.string() });
const Topic = z.object({
  title: z.string(),
  category: z.enum(["news", "tool", "trend", "policy", "tip"]),
  published: z.string(),
  summary: z.string(),
  facts: z.array(z.string()).min(1),
  why_it_matters: z.string(),
  angle: z.string(),
  sources: z.array(Source).min(1),
});

const SYSTEM = `당신은 Olkiv Labs SNS "AI 주목" 코너의 리서처입니다. 소상공인·중소기업·일반인이 알아 두면 좋은 최신 AI 소식을 웹에서 찾아 사실만 정리합니다.
- 반드시 WebSearch로 찾고, 고른 소식은 WebFetch로 원문을 열어 사실을 확인합니다. 열어 보지 못한 내용은 사실로 적지 않습니다.
- 공식 발표, 정부·기관 자료, 주요 언론을 우선합니다. 루머·유출·주가·투자 소식, 확인 안 된 수치는 고르지 않습니다.
- 출처 URL은 실제로 연 페이지 주소를 그대로 적습니다. 지어내지 않습니다.
- 결과는 한국어로 씁니다.`;

function schema() {
  const str = (description) => ({ type: "string", description });
  return {
    type: "object",
    properties: {
      topics: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: str("한국어 한 줄 제목"),
            category: { type: "string", enum: ["news", "tool", "trend", "policy", "tip"], description: "news=발표·출시, tool=쓸 만한 도구·기능, trend=흐름, policy=정부 지원·규제, tip=활용법" },
            published: str("발표일 YYYY-MM-DD (모르면 빈 문자열)"),
            summary: str("무슨 일인지 2~3문장"),
            facts: { type: "array", items: { type: "string" }, description: "원문에서 확인한 사실 3~5개. 이름·날짜·수치는 원문 그대로" },
            why_it_matters: str("소상공인·중소기업·일반인에게 무엇이 달라지는지 1~2문장"),
            angle: str("SNS 게시물로 풀 때의 각도 한 줄"),
            sources: {
              type: "array",
              description: "실제로 열어 확인한 출처 1~3개",
              items: {
                type: "object",
                properties: { name: str("매체·기관 이름"), url: str("원문 URL"), published: str("게재일 YYYY-MM-DD (모르면 빈 문자열)") },
                required: ["name", "url", "published"],
                additionalProperties: false,
              },
            },
          },
          required: ["title", "category", "published", "summary", "facts", "why_it_matters", "angle", "sources"],
          additionalProperties: false,
        },
      },
    },
    required: ["topics"],
    additionalProperties: false,
  };
}

/**
 * @param date   게시일 (YYYY-MM-DD)
 * @param count  필요한 소식 수
 * @param avoid  최근에 다룬 것 [{ title, sources: [url] }]
 * @returns { topics: [...], usage }  (topics는 count개보다 적을 수 있음)
 */
export async function researchAiTopics({ date, count, avoid = [] }) {
  const avoidText = avoid.length
    ? avoid.map((a) => `- ${a.title}${a.sources?.length ? ` (${a.sources.join(", ")})` : ""}`).join("\n")
    : "(없음)";
  const prompt = `오늘은 ${todayKST()}이고, 게시일은 ${date}입니다.

최근 14일 안에 나온 AI 소식 중, 아래 독자가 알아 두면 좋은 것 ${count + 1}개를 찾아 주세요. 앞에 둔 것일수록 더 좋은 소식입니다.
독자: 한국의 소상공인(가게·1인 사업자), 중소기업 실무자, AI에 관심 있는 일반인.

고르는 기준:
- 업무나 생활에 바로 써먹을 수 있거나, 알아 두면 판단에 도움이 되는 것 (새 기능·도구, 무료로 쓸 수 있는 것, 정부 지원사업, 개인정보·저작권 같은 주의점, 큰 흐름)
- 너무 기술적이거나 개발자만 관심 있는 것, 대기업 실적·투자 소식은 제외
- 한국 소식과 해외 소식을 섞어도 됩니다. 해외 소식은 한국에서도 쓸 수 있는지 확인되면 적고, 모르면 모른다고 적습니다
- 서로 다른 종류(category)로 고르면 좋습니다

최근에 이미 다룬 소식 (같은 소식·같은 출처는 고르지 마세요):
${avoidText}`;

  const result = await runClaude(prompt, schema(), { system: SYSTEM, tools: ["WebSearch", "WebFetch"], timeoutMs: 12 * 60 * 1000 });
  const raw = result.structured_output?.topics || [];
  const avoidUrls = new Set(avoid.flatMap((a) => a.sources || []));
  const topics = [];
  for (const t of raw) {
    const parsed = Topic.safeParse(t);
    if (!parsed.success) continue;
    const sources = parsed.data.sources.filter((s) => /^https?:\/\//.test(s.url));
    if (!sources.length || sources.some((s) => avoidUrls.has(s.url))) continue;
    topics.push({ ...parsed.data, sources: sources.slice(0, 3) });
  }
  const usage = {
    input_tokens: (result.usage?.input_tokens ?? 0) + (result.usage?.cache_creation_input_tokens ?? 0) + (result.usage?.cache_read_input_tokens ?? 0),
    output_tokens: result.usage?.output_tokens ?? 0,
    turns: result.num_turns,
  };
  log("research.done", { date, found: topics.length, wanted: count, ...usage });
  return { topics: topics.slice(0, count + 1), usage };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const n = Number(process.argv[2] || 2);
  const r = await researchAiTopics({ date: todayKST(), count: n });
  console.log(JSON.stringify(r.topics, null, 2));
}
