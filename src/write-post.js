// Claude로 오늘의 게시물 문구를 만든다.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

export const PostSchema = z.object({
  card_tag: z.string().describe("카드 위쪽 작은 태그, 6자 이내 (예: 업무 자동화 팁)"),
  card_headline: z.string().describe("카드 큰 제목, 줄바꿈은 \\n, 한 줄 12자 이내, 최대 3줄"),
  card_subline: z.string().describe("카드 보조 문장, 40자 이내"),
  threads_text: z.string().describe("Threads 본문, 해시태그 최대 1개 포함, 공백 포함 450자 이내"),
  instagram_caption: z.string().describe("Instagram 캡션 본문 (해시태그 제외), 600자 이내"),
  hashtags: z.array(z.string()).describe("Instagram 해시태그 8~15개, # 포함"),
});

const JSON_SCHEMA = {
  type: "object",
  properties: Object.fromEntries(
    Object.entries(PostSchema.shape).map(([k, v]) => [
      k,
      v instanceof z.ZodArray
        ? { type: "array", items: { type: "string" }, description: v.description }
        : { type: "string", description: v.description },
    ]),
  ),
  required: Object.keys(PostSchema.shape),
  additionalProperties: false,
};

const SYSTEM = `당신은 Olkiv Labs의 SNS 마케터입니다. 브랜드 프로필의 사실과 말투 규칙을 반드시 지킵니다.
목표: 소상공인·중소기업·개인이 "내 일에도 저런 도구가 있으면 좋겠다"고 느끼고 문의하게 만드는 것.
- 첫 문장에서 독자가 겪는 구체적인 장면을 보여 줍니다.
- 브랜드 프로필에 없는 사실(고객사, 후기, 수치, 가격)은 지어내지 않습니다.
- 끝에는 부담 없는 행동 유도(CTA)를 하나 넣습니다.
- Threads는 대화하듯 짧게, Instagram은 카드 이미지를 보완하는 설명으로 씁니다.`;

export async function writePost({ brand, topic, recentHeadlines }) {
  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: "claude-opus-5-6",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: JSON_SCHEMA },
    },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `<brand_profile>\n${brand}\n</brand_profile>

<today_topic pillar="${topic.pillar}">\n${topic.brief}\n</today_topic>

<recent_headlines>\n${recentHeadlines.join("\n") || "(없음)"}\n</recent_headlines>

오늘 주제로 게시물 하나를 작성하세요. 최근 제목과 겹치는 표현은 피하세요.`,
      },
    ],
  });

  if (response.stop_reason !== "end_turn") {
    const detail = response.stop_details ? ` (${response.stop_details.category}: ${response.stop_details.explanation})` : "";
    throw new Error(`Claude 응답을 쓸 수 없습니다: stop_reason=${response.stop_reason}${detail}`);
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const post = PostSchema.parse(JSON.parse(text));
  return { post, usage: response.usage, model: response.model };
}
