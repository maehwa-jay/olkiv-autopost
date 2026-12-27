// 오늘의 초안을 만든다: 주제·형식 선택 → Claude 문구 작성 → 카드/릴스 렌더링 → drafts/YYYY-MM-DD/
//   node src/generate-draft.js                    실제 생성 (로그인된 Claude Code 또는 CLAUDE_CODE_OAUTH_TOKEN 필요)
//   node src/generate-draft.js --mock             Claude 없이 예시 문구로 확인 (캐러셀)
//   node src/generate-draft.js --mock=single|carousel|reel
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { ROOT, todayKST, weekdayKST, readJSON, writeJSON, loadHistory, draftDir, publicUrl, log } from "./common.js";
import { writePost, normalize } from "./write-post.js";
import { renderCards, renderReel } from "./render-media.js";
import { buildIssueBody } from "./issue-body.js";

const mockArg = process.argv.find((a) => a.startsWith("--mock"));
const MOCK = mockArg ? mockArg.split("=")[1] || "carousel" : null;
const date = process.env.DRAFT_DATE || todayKST();

const MOCK_SLIDES = [
  { kind: "cover", tag: "가상 사례", title: "카페 자동화,\\n뭐부터\\n시작할까요?", body: "단골 관리·원두 재고·마감 정산, 순서를 정해 봤습니다", narration: "마감하고 계산기 앞에 다시 앉는 밤, 있으시죠?" },
  { kind: "point", tag: "", title: "마감 정산", body: "매일 하는 일이라 가장 먼저 봅니다.\n카드·현금·배달 매출을 한 화면에 모읍니다.", narration: "매일 하는 일부터 줄이는 게 효과가 큽니다." },
  { kind: "point", tag: "", title: "원두 재고", body: "기준 아래로 내려가면 알림이 옵니다.\n주말 아침에 원두가 모자라는 일을 줄입니다.", narration: "떨어지기 전에 알려 주면 장사가 멈추지 않죠." },
  { kind: "point", tag: "", title: "단골 관리", body: "자주 드시는 메뉴와 마지막 방문일을 기록합니다.", narration: "여유가 생기면 단골을 챙길 차례입니다." },
  { kind: "cta", tag: "", title: "우리 가게는\\n뭐부터 할까요?", body: "DM으로 \"카페\"라고 보내 주세요. 무료로 상담해 드립니다.", narration: "우리 가게는 뭐부터 할지, 편하게 물어보세요." },
];

function mockPost(format) {
  return normalize({
    format,
    slides: MOCK_SLIDES,
    threads_text: "마감하고 계산기 앞에 다시 앉는 밤, 있으시죠.\n\n예를 들어 동네 카페라면 마감 정산 → 원두 재고 → 단골 관리 순서로 자동화를 봅니다.\n사장님 가게는 뭐가 제일 번거로우세요?",
    instagram_caption: "☕ 문 닫고 영수증과 엑셀 앞에 다시 앉는 밤.\n\n예를 들어 동네 카페라고 가정하고 자동화 순서를 정해 봤습니다. (가상의 예시입니다)\n\n👉 DM으로 \"카페\"라고 보내 주세요.",
    hashtags: ["#카페운영", "#소상공인", "#업무자동화", "#맞춤개발", "#OlkivLabs"],
    audio: { music: process.env.MOCK_MUSIC || "warm", narration: true, reason: "예시: 가상 사례라 따뜻한 음악, 순서를 설명하므로 나레이션" },
  });
}

async function pickTopic(history) {
  const { topics } = await readJSON(path.join(ROOT, "brand/topics.json"), { topics: [] });
  if (!topics.length) throw new Error("brand/topics.json에 주제가 없습니다");
  const recent = Object.entries(history.posts)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 7)
    .map(([, p]) => p.topicId);
  const dayIndex = Math.floor(Date.parse(date) / 86400000);
  for (let i = 0; i < topics.length; i++) {
    const t = topics[(dayIndex + i) % topics.length];
    if (!recent.includes(t.id)) return t;
  }
  return topics[dayIndex % topics.length];
}

async function main() {
  const history = await loadHistory();
  if (history.posts[date]?.threads || history.posts[date]?.instagram) {
    log("draft.skip", { date, reason: "이미 게시된 날짜" });
    return;
  }
  const topic = await pickTopic(history);
  const { reel_weekdays = [] } = await readJSON(path.join(ROOT, "brand/schedule.json"), {});
  const reelDay = MOCK ? MOCK === "reel" : reel_weekdays.includes(weekdayKST(date));
  const brand = await readFile(path.join(ROOT, "brand/brand.md"), "utf8");
  const recentHeadlines = Object.values(history.posts).slice(-14).map((p) => p.headline).filter(Boolean);
  log("draft.start", { date, topic: topic.id, reelDay, mock: MOCK });

  let post, meta = {};
  if (MOCK) {
    post = mockPost(MOCK);
  } else {
    const r = await writePost({ brand, topic, recentHeadlines, reelDay });
    post = r.post;
    meta = { model: r.model, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens };
  }

  const dir = draftDir(date);
  await mkdir(dir, { recursive: true });
  let media;
  if (post.format === "reel") {
    const seed = Math.floor(Date.parse(date) / 86400000);
    const r = await renderReel(post.slides, dir, { audio: post.audio, seed });
    media = { type: "reel", video: r.video, cover: r.cover, duration: Math.round(r.duration * 10) / 10, audio: r.audio };
    if (r.audio.note) log("draft.warn", { date, message: r.audio.note });
  } else {
    media = { type: post.format, images: await renderCards(post.slides, dir) };
  }
  await writeJSON(path.join(dir, "post.json"), { date, topic, post, media, meta });

  // 이슈 미리보기는 브랜치 기준 주소를 쓴다 (게시할 때는 커밋 SHA 기준 주소를 다시 만든다)
  const ref = process.env.GITHUB_REF_NAME || "main";
  const url = (f) => publicUrl(date, f, { ref }) || f;
  await writeFile(path.join(dir, "issue.md"), buildIssueBody({ date, topic, post, media, url }));
  log("draft.done", { date, format: post.format, slides: post.slides.length, dir: path.relative(ROOT, dir), ...meta });
}

main().catch((e) => {
  log("draft.error", { message: e.message });
  process.exit(1);
});
