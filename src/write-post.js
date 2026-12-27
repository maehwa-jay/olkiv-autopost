// Claude로 오늘의 게시물 문구를 만든다.
// Claude 구독 계정으로 돌리기 위해 Claude Code CLI(`claude -p`)를 실행한다.
// 인증: CI에서는 CLAUDE_CODE_OAUTH_TOKEN(`claude setup-token`으로 발급), 로컬에서는 이미 로그인된 Claude Code.
import { spawn } from "node:child_process";
import { z } from "zod";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";

export const SlideSchema = z.object({
  kind: z.enum(["cover", "point", "cta"]),
  tag: z.string(),
  title: z.string(),
  body: z.string(),
  narration: z.string().optional(),
});

export const AudioSchema = z.object({
  music: z.enum(["calm", "warm", "upbeat", "tech", "none"]),
  narration: z.boolean(),
  reason: z.string(),
});

export const PostSchema = z.object({
  format: z.enum(["single", "carousel", "reel"]),
  slides: z.array(SlideSchema).min(1),
  threads_text: z.string(),
  instagram_caption: z.string(),
  hashtags: z.array(z.string()),
  audio: AudioSchema.optional(),
});

function jsonSchema(formats, reelDay) {
  const str = (description) => ({ type: "string", description });
  return {
    type: "object",
    properties: {
      format: { type: "string", enum: formats, description: "single=카드 1장, carousel=카드뉴스 여러 장, reel=세로 영상" },
      slides: {
        type: "array",
        description: "장면 목록. 순서대로 카드 또는 영상 장면이 된다",
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["cover", "point", "cta"] },
            tag: str("cover에만: 작은 태그 8자 이내 (예: 업무 자동화 팁). 나머지는 빈 문자열"),
            title: str("큰 제목. 줄바꿈은 \\n. 한 줄 12자 이내"),
            body: str("보조 설명. cover는 40자 이내, point는 80자 이내, cta는 50자 이내"),
            ...(reelDay ? { narration: str("이 장면에서 읽을 나레이션 (말하듯 자연스럽게, 30자 안팎). 나레이션을 쓰지 않으면 빈 문자열") } : {}),
          },
          required: ["kind", "tag", "title", "body", ...(reelDay ? ["narration"] : [])],
          additionalProperties: false,
        },
      },
      threads_text: str("Threads 본문, 해시태그 최대 1개 포함, 공백 포함 450자 이내"),
      instagram_caption: str("Instagram 캡션 본문 (해시태그 제외), 600자 이내"),
      hashtags: { type: "array", items: { type: "string" }, description: "Instagram 해시태그 8~15개, # 포함" },
      ...(reelDay
        ? {
            audio: {
              type: "object",
              description: "이 릴스의 소리 연출",
              properties: {
                music: { type: "string", enum: ["calm", "warm", "upbeat", "tech", "none"], description: "배경음악 분위기" },
                narration: { type: "boolean", description: "나레이션을 넣을지" },
                reason: str("음악과 나레이션을 이렇게 정한 이유 한두 문장"),
              },
              required: ["music", "narration", "reason"],
              additionalProperties: false,
            },
          }
        : {}),
    },
    required: ["format", "slides", "threads_text", "instagram_caption", "hashtags", ...(reelDay ? ["audio"] : [])],
    additionalProperties: false,
  };
}

const SYSTEM = `당신은 Olkiv Labs의 SNS 마케터입니다. 브랜드 프로필의 사실과 말투 규칙을 반드시 지킵니다.
목표: 소상공인·중소기업·개인이 "내 일에도 저런 도구가 있으면 좋겠다"고 느끼고 문의하게 만드는 것.
- 첫 문장에서 독자가 겪는 구체적인 장면을 보여 줍니다.
- 브랜드 프로필에 없는 사실(고객사, 후기, 수치, 가격)은 지어내지 않습니다.
- 끝에는 부담 없는 행동 유도(CTA)를 하나 넣습니다.
- Threads는 대화하듯 짧게, Instagram은 이미지·영상을 보완하는 설명으로 씁니다.`;

const FORMAT_GUIDE = {
  choose: `형식을 주제에 맞게 고르세요.
- single(카드 1장): 질문·참여 유도, 짧은 한 마디, 공지처럼 한 장으로 충분한 주제. slides는 cover 1개.
- carousel(카드뉴스): 단계, 목록, 비교, 사례처럼 나눠 볼 내용이 3가지 이상인 주제. slides는 cover 1개 → point 3~5개 → cta 1개 (총 5~7장).
  point 하나에는 핵심 하나만. 제목만 읽어도 흐름이 이어지게 쓰세요.`,
  reel: `이 칸은 릴스(세로 영상)입니다. format은 reel입니다.
slides는 cover 1개 → point 2~4개 → cta 1개 (총 4~6장면). 장면당 3~4초만 보이므로 아주 짧게 씁니다.
제목은 한 줄 10자 이내 2줄까지, body는 40자 이내. cta의 title은 문의를 부르는 한 마디로 씁니다.
캡션 첫 줄은 영상을 끝까지 보고 싶게 만드는 한 문장으로 씁니다.

소리 연출(audio)도 이 릴스에 맞게 판단하세요.
- music: calm(차분, 공감·고민), warm(따뜻, 사람 이야기·가상 사례), upbeat(경쾌, 팁·변화), tech(테크, 제작 사례·자동화 시연), none(음악 없이 나레이션만 또렷하게 들려야 할 때)
- narration: 화면 글만으로 전달이 어렵거나 단계·방법을 설명하는 릴스면 true. 한 문장 훅이나 분위기 위주면 false.
- 나레이션을 넣으면 장면마다 narration에 화면 글을 그대로 읽지 말고 보완하는 말을 씁니다. 장면당 2~4초 분량(30자 안팎).
  첫 장면은 질문이나 공감으로 시작하고, 마지막 장면은 문의를 부드럽게 권합니다. 없는 사실은 말하지 않습니다.
- 나레이션을 넣지 않으면 모든 narration은 빈 문자열입니다.`,
};

function cliArgs(schema) {
  // 글쓰기만 하도록 도구·MCP·스킬·설정 파일을 모두 끈다 (입력 토큰도 최소화)
  return [
    "-p", "--model", MODEL, "--effort", "medium",
    "--system-prompt", SYSTEM,
    "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
    "--setting-sources", "", "--no-session-persistence",
    "--output-format", "json", "--json-schema", JSON.stringify(schema),
  ];
}

function runClaude(prompt, schema, { timeoutMs = 5 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", cliArgs(schema), { stdio: ["pipe", "pipe", "pipe"] });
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

/** 형식별 장면 수 규칙에 맞게 다듬는다 (모델이 살짝 벗어나도 게시가 깨지지 않게) */
export function normalize(post) {
  let slides = post.slides.filter((s) => s.title.trim());
  const cover = slides.find((s) => s.kind === "cover") || { ...slides[0], kind: "cover" };
  const points = slides.filter((s) => s.kind === "point");
  const cta = slides.find((s) => s.kind === "cta");
  let format = post.format;
  if (format === "single" || points.length === 0) {
    format = format === "reel" ? "reel" : "single";
    slides = format === "single" ? [cover] : [cover, ...(cta ? [cta] : [])];
  } else {
    const maxPoints = format === "reel" ? 4 : 5;
    slides = [cover, ...points.slice(0, maxPoints), ...(cta ? [cta] : [])];
  }
  if (format === "carousel" && slides.length < 3) {
    format = "single";
    slides = [cover];
  }
  const audio = format === "reel" ? post.audio || { music: "calm", narration: false, reason: "기본값" } : undefined;
  return { ...post, format, slides, audio };
}

export async function writePost({ brand, topic, recentHeadlines, reelDay, slot }) {
  const formats = reelDay ? ["reel"] : ["single", "carousel"];
  const when = slot ? `${slot.date} (${slot.weekday}) ${slot.label} ${slot.time} 게시. 독자 상황: ${slot.tone}` : "";
  const request = topic.queueIssue
    ? "\n이 주제는 운영자가 직접 요청한 주제입니다. 내용을 충실히 반영하되, 브랜드 프로필에 없는 사실은 지어내지 마세요."
    : "";
  const prompt = `<brand_profile>\n${brand}\n</brand_profile>

<post_slot>\n${when}\n날짜·계절을 억지로 넣지는 마세요. 자연스러울 때만 씁니다.\n</post_slot>

<today_topic pillar="${topic.pillar}">\n${topic.brief}${topic.angle ? `\n이번 각도: ${topic.angle}` : ""}${request}\n</today_topic>

<recent_headlines>\n${recentHeadlines.join("\n") || "(없음)"}\n</recent_headlines>

<format_guide>\n${reelDay ? FORMAT_GUIDE.reel : FORMAT_GUIDE.choose}\n</format_guide>

이 주제로 게시물 하나를 작성하세요. 최근 제목과 겹치는 표현은 피하세요.`;

  const result = await runClaude(prompt, jsonSchema(formats, reelDay));
  const post = normalize(PostSchema.parse(result.structured_output));
  return {
    post,
    model: MODEL,
    usage: {
      input_tokens: (result.usage?.input_tokens ?? 0) + (result.usage?.cache_creation_input_tokens ?? 0) + (result.usage?.cache_read_input_tokens ?? 0),
      output_tokens: result.usage?.output_tokens ?? 0,
    },
  };
}
