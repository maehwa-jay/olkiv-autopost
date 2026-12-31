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

function jsonSchema(formats, reelDay, { threadsMax = 450 } = {}) {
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
      threads_text: str(`Threads 본문, 해시태그 최대 1개 포함, 공백 포함 ${threadsMax}자 이내`),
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

const SYSTEM_AI = `당신은 Olkiv Labs SNS의 "AI 주목" 코너 에디터입니다. 소상공인·중소기업·일반인이 알아 두면 좋은 AI 소식·도구·흐름을 쉽고 정확하게 풀어 줍니다.
- <research>에 있는 사실만 씁니다. 이름·날짜·수치는 그대로 옮기고, 추측·과장·효과 약속은 하지 않습니다.
- 확인되지 않은 것(출시 일정, 가격, 국내 제공 여부 등)은 쓰지 않거나 "아직 발표되지 않았다"고 씁니다.
- 첫 문장은 독자의 일상·업무 장면과 연결합니다. 전문 용어는 한 번 풀어서 씁니다.
- "그래서 나에게 뭐가 달라지나"를 한두 가지로 정리합니다.
- Olkiv Labs 이야기는 끝에 한 줄만 가볍게 (예: 우리 일에 맞게 쓰는 법이 궁금하면 DM). 홍보 글처럼 쓰지 않습니다.
- 출처 줄은 쓰지 마세요. 게시할 때 자동으로 붙입니다.`;

const MOTION_TYPES = ["hook", "chaos", "order", "flow", "device", "steps", "outro"];

function motionSchema() {
  const str = (description) => ({ type: "string", description });
  return {
    type: "object",
    properties: {
      scenes: {
        type: "array",
        description: "장면 목록 (5~7개). 첫 장면 hook, 마지막 장면 outro",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: MOTION_TYPES },
            title: str("화면 아래 큰 글자. 줄바꿈은 \\n, 한 줄 11자 이내 2줄까지. 강조할 단어 하나를 *별표*로 감쌀 수 있음"),
            body: str("작은 보조 글 30자 이내. 없으면 빈 문자열"),
            items: { type: "array", items: { type: "string" }, description: "3D 그래픽에 들어갈 짧은 낱말들 (각 6자 이내). 장면 종류별 규칙을 따름" },
            label: str("flow: 가운데 처리 단계 이름 7자 이내 / device: 앱 이름 9자 이내 / 그 외 빈 문자열"),
            narration: str("이 장면 나레이션 (30자 안팎). 나레이션을 쓰지 않으면 빈 문자열"),
          },
          required: ["type", "title", "body", "items", "label", "narration"],
          additionalProperties: false,
        },
      },
      threads_text: str("Threads 본문, 해시태그 최대 1개 포함, 공백 포함 450자 이내"),
      instagram_caption: str("Instagram 캡션 본문 (해시태그 제외), 600자 이내"),
      hashtags: { type: "array", items: { type: "string" }, description: "Instagram 해시태그 8~15개, # 포함" },
      audio: {
        type: "object",
        properties: {
          music: { type: "string", enum: ["calm", "warm", "upbeat", "tech", "none"] },
          narration: { type: "boolean" },
          reason: str("음악과 나레이션을 이렇게 정한 이유 한두 문장"),
        },
        required: ["music", "narration", "reason"],
        additionalProperties: false,
      },
    },
    required: ["scenes", "threads_text", "instagram_caption", "hashtags", "audio"],
    additionalProperties: false,
  };
}

const MOTION_GUIDE = `이 칸은 주 1회 Olkiv Labs 브랜드 릴스입니다. 카드뉴스가 아니라 3D 모션 그래픽 영상입니다.
화면 위쪽에는 3D 그래픽, 아래쪽에는 큰 글자(title)와 작은 글자(body)가 나옵니다. 장면 종류를 골라 이야기를 만드세요.
- hook: 떠다니는 3D 블록들. 첫 장면 전용. 시선을 잡는 질문이나 장면 한 줄. items는 빈 배열.
- chaos: 업무 카드들이 어지럽게 떠다님. items에 반복 업무·도구 이름 3~5개 (예: 엑셀, 카톡, 영수증). 반드시 바로 다음에 order가 옵니다.
- order: chaos의 카드들이 한 줄로 정리되고 체크 표시가 붙음. items는 chaos와 같게.
- flow: 위쪽 입력 카드들이 가운데 처리 단계를 거쳐 아래 결과 카드로 흐름. items는 입력 1~3개 + 마지막에 결과 1개 (예: 주문, 예약, 문의, 오늘 정리표). label은 가운데 단계 이름 (예: 맞춤 도구).
- device: 3D 휴대폰 화면에 할 일 목록이 하나씩 체크됨. items는 목록 2~4개 (각 9자 이내), label은 앱 이름.
- steps: 블록이 하나씩 떨어져 쌓임. items는 순서대로 2~4단계.
- outro: 브랜드 마크가 돌며 마무리. 마지막 장면 전용. title은 문의를 부르는 한 마디, body는 부담 없는 행동 유도. items는 빈 배열.
규칙: 5~7장면, hook으로 시작해 outro로 끝냅니다. chaos·order는 한 번씩만 씁니다. 같은 종류를 두 번 쓰지 마세요.
장면 그래픽이 말하는 것과 글자가 맞아야 합니다. 브랜드 프로필에 없는 사실(고객사, 수치, 후기, 가격)은 쓰지 않습니다.
캡션 첫 줄은 영상을 끝까지 보고 싶게 만드는 한 문장으로 씁니다.
소리 연출(audio): 보통 tech 또는 upbeat. narration은 이야기를 말로 이어 주면 좋을 때 true (장면당 30자 안팎, 화면 글을 그대로 읽지 않기). false면 모든 narration은 빈 문자열.`;

/** 모션 장면 규칙에 맞게 다듬는다 */
export function normalizeMotion(raw) {
  const seen = new Set();
  let scenes = [];
  for (const sc of raw.scenes) {
    if (!sc.title?.trim() || !MOTION_TYPES.includes(sc.type)) continue;
    if (seen.has(sc.type)) continue; // 같은 종류는 한 번만
    seen.add(sc.type);
    scenes.push({ ...sc, items: (sc.items || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 5) });
  }
  // chaos 다음에 order가 없으면 chaos를 order로 바꾼다 (order는 혼자서도 동작)
  scenes = scenes.map((sc, i) => (sc.type === "chaos" && scenes[i + 1]?.type !== "order" ? { ...sc, type: seen.has("order") ? "steps" : "order" } : sc));
  const hook = scenes.find((x) => x.type === "hook") || { ...scenes[0], type: "hook", items: [] };
  const outro = scenes.find((x) => x.type === "outro") || { type: "outro", title: "우리 일에 맞는\\n도구, 같이 만들어요", body: "DM으로 편하게 물어보세요", items: [], label: "", narration: "" };
  const middle = scenes.filter((x) => x !== hook && x !== outro && x.type !== "hook" && x.type !== "outro").slice(0, 5);
  scenes = [hook, ...middle, outro];
  const audio = raw.audio || { music: "tech", narration: false, reason: "기본값" };
  if (!audio.narration) scenes = scenes.map((x) => ({ ...x, narration: "" }));
  const kind = (t) => (t === "hook" ? "cover" : t === "outro" ? "cta" : "point");
  return {
    format: "reel",
    style: "motion",
    scenes,
    // 이슈·Slack·나레이션 대본 표시는 slides를 쓴다
    slides: scenes.map((x) => ({ kind: kind(x.type), tag: "", title: x.title.replace(/\*/g, ""), body: x.body, narration: x.narration })),
    threads_text: raw.threads_text,
    instagram_caption: raw.instagram_caption,
    hashtags: raw.hashtags,
    audio,
  };
}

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

function cliArgs(schema, { system = SYSTEM, tools = [], allowed } = {}) {
  // 기본은 글쓰기만: 도구·MCP·스킬·설정 파일을 모두 끈다 (입력 토큰도 최소화). tools를 주면 그 도구만 허용
  // allowed로 허용 범위를 좁힐 수 있다 (예: Read(./.scrap-tmp/**) — 그 폴더만 읽기)
  return [
    "-p", "--model", MODEL, "--effort", "medium",
    "--system-prompt", system,
    "--tools", tools.join(","), ...(tools.length ? ["--allowedTools", (allowed || tools).join(",")] : []),
    "--strict-mcp-config", "--disable-slash-commands",
    "--setting-sources", "", "--no-session-persistence",
    "--output-format", "json", "--json-schema", JSON.stringify(schema),
  ];
}

export function runClaude(prompt, schema, { timeoutMs = 5 * 60 * 1000, system, tools, allowed } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", cliArgs(schema, { system, tools, allowed }), { stdio: ["pipe", "pipe", "pipe"] });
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

function usageOf(result) {
  return {
    input_tokens: (result.usage?.input_tokens ?? 0) + (result.usage?.cache_creation_input_tokens ?? 0) + (result.usage?.cache_read_input_tokens ?? 0),
    output_tokens: result.usage?.output_tokens ?? 0,
  };
}

function researchBlock(topic) {
  if (topic.fallback) {
    return `<research kind="기본 설명">\n주제: ${topic.brief}\n이번 각도: ${topic.angle}\n이번 글은 최신 소식이 아니라 기본기를 알려 주는 설명 글입니다. 특정 제품의 최신 기능·가격·수치는 쓰지 마세요.\n</research>`;
  }
  const r = topic.research;
  return `<research kind="최신 소식" category="${r.category}">
제목: ${r.title}
발표일: ${r.published || "확인 안 됨"}
요약: ${r.summary}
확인된 사실:
${r.facts.map((f) => `- ${f}`).join("\n")}
독자에게 의미: ${r.why_it_matters}
제안 각도: ${r.angle}
출처: ${r.sources.map((x) => `${x.name} (${x.published || "날짜 미상"})`).join(", ")}
</research>`;
}

export async function writePost({ brand, topic, recentHeadlines, reelDay, slot }) {
  const when = slot ? `${slot.date} (${slot.weekday}) ${slot.label} ${slot.time} 게시. 독자 상황: ${slot.tone}` : "";

  // 주 1회 Olkiv 3D 모션 릴스
  if (slot?.style === "motion") {
    const prompt = `<brand_profile>\n${brand}\n</brand_profile>

<post_slot>\n${when}\n</post_slot>

<today_topic pillar="${topic.pillar}">\n${topic.brief}${topic.angle ? `\n이번 각도: ${topic.angle}` : ""}\n</today_topic>

<recent_headlines>\n${recentHeadlines.join("\n") || "(없음)"}\n</recent_headlines>

<format_guide>\n${MOTION_GUIDE}\n</format_guide>

이 주제로 Olkiv Labs 모션 릴스 하나를 기획하고 문구를 쓰세요.`;
    const result = await runClaude(prompt, motionSchema());
    return { post: normalizeMotion(result.structured_output), model: MODEL, usage: usageOf(result) };
  }

  // AI 주목 칸: 리서치 결과(또는 기본 설명 주제)로 정보 글을 쓴다
  if (topic.kind === "ai") {
    const formats = reelDay ? ["reel"] : ["single", "carousel"];
    const prompt = `<brand_profile>\n${brand}\n</brand_profile>

<post_slot>\n${when}\n</post_slot>

${researchBlock(topic)}

<recent_headlines>\n${recentHeadlines.join("\n") || "(없음)"}\n</recent_headlines>

<format_guide>\n${reelDay ? FORMAT_GUIDE.reel : FORMAT_GUIDE.choose}\n</format_guide>

위 내용으로 "AI 주목" 게시물 하나를 쓰세요. cover의 tag는 "AI 주목"으로 하세요. 최근 제목과 겹치는 표현은 피하세요.`;
    const result = await runClaude(prompt, jsonSchema(formats, reelDay, { threadsMax: 380 }), { system: SYSTEM_AI });
    return { post: normalize(PostSchema.parse(result.structured_output)), model: MODEL, usage: usageOf(result) };
  }

  const formats = reelDay ? ["reel"] : ["single", "carousel"];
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
  return { post: normalize(PostSchema.parse(result.structured_output)), model: MODEL, usage: usageOf(result) };
}
