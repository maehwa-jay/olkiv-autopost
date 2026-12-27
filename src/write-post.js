// Claude로 오늘의 게시물 문구를 만든다.
// Claude 구독 계정으로 돌리기 위해 Claude Code CLI(`claude -p`)를 실행한다.
// 인증: CI에서는 CLAUDE_CODE_OAUTH_TOKEN(`claude setup-token`으로 발급), 로컬에서는 이미 로그인된 Claude Code.
import { spawn } from "node:child_process";
import { z } from "zod";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";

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

// 글쓰기만 하도록 도구·MCP·스킬·설정 파일을 모두 끈다 (입력 토큰도 최소화)
const CLI_ARGS = [
  "-p",
  "--model", MODEL,
  "--effort", "medium",
  "--system-prompt", SYSTEM,
  "--tools", "",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--setting-sources", "",
  "--no-session-persistence",
  "--output-format", "json",
  "--json-schema", JSON.stringify(JSON_SCHEMA),
];

function runClaude(prompt, { timeoutMs = 5 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", CLI_ARGS, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e.code === "ENOENT" ? new Error("claude CLI가 없습니다: npm i -g @anthropic-ai/claude-code") : e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let result;
      try {
        result = JSON.parse(out);
      } catch {
        return reject(new Error(`claude 실행 실패 (exit ${code}): ${(err || out).slice(0, 500)}`));
      }
      if (result.is_error || result.subtype !== "success") {
        return reject(new Error(`Claude 응답 오류: ${result.subtype} ${result.api_error_status ?? ""} ${String(result.result ?? "").slice(0, 300)}`));
      }
      resolve(result);
    });
    child.stdin.end(prompt);
  });
}

export async function writePost({ brand, topic, recentHeadlines }) {
  const prompt = `<brand_profile>\n${brand}\n</brand_profile>

<today_topic pillar="${topic.pillar}">\n${topic.brief}\n</today_topic>

<recent_headlines>\n${recentHeadlines.join("\n") || "(없음)"}\n</recent_headlines>

오늘 주제로 게시물 하나를 작성하세요. 최근 제목과 겹치는 표현은 피하세요.`;

  const result = await runClaude(prompt);
  const post = PostSchema.parse(result.structured_output);
  return {
    post,
    model: MODEL,
    usage: {
      input_tokens: (result.usage?.input_tokens ?? 0) + (result.usage?.cache_creation_input_tokens ?? 0) + (result.usage?.cache_read_input_tokens ?? 0),
      output_tokens: result.usage?.output_tokens ?? 0,
    },
  };
}
