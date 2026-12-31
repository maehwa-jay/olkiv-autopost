// 하루치(오전·오후·저녁) 초안을 만든다: 주제 선택 → Claude 문구 → 카드/릴스 렌더링 → drafts/<YYYY-MM-DD_HHMM>/
// 칸 역할(brand/schedule.json roles): 홍보 칸은 topics.json에서 주제를 고르고, AI 칸은 Claude가 웹에서 찾은 최신 AI 소식을 쓴다.
// 주 1회(roles.brand_reel) 릴스 칸은 Olkiv 3D 모션 릴스가 된다.
//   node src/generate-draft.js                 내일(한국 시간) 세 칸 생성. DRAFT_DATE=YYYY-MM-DD 로 날짜 지정
//   node src/generate-draft.js --mock          Claude 없이 예시 문구로 확인
//   SLOTS=afternoon node src/generate-draft.js 특정 칸만
// 이미 초안이 있는 칸은 건너뛴다. 한 칸이 실패해도 나머지는 만든다.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT, todayKST, writeJSON, loadHistory, draftDir, publicUrl, log, loadSchedule, slotsFor, slotTitle, recentDrafts } from "./common.js";
import { writePost, normalize, normalizeMotion } from "./write-post.js";
import { renderCards, renderReel } from "./render-media.js";
import { buildIssueBody } from "./issue-body.js";
import { pickTopics, loadTopics, pickAiFallback } from "./topics.js";
import { researchAiTopics } from "./research-ai.js";
import { loadScraps, markScrap } from "./scraps.js";

const MOCK = process.argv.includes("--mock");

function tomorrowKST() {
  return new Date(Date.parse(todayKST()) + 86400000).toISOString().slice(0, 10);
}
const date = process.env.DRAFT_DATE || tomorrowKST();

const MOCK_SLIDES = [
  { kind: "cover", tag: "가상 사례", title: "카페 자동화,\\n뭐부터\\n시작할까요?", body: "단골 관리·원두 재고·마감 정산, 순서를 정해 봤습니다", narration: "마감하고 계산기 앞에 다시 앉는 밤, 있으시죠?" },
  { kind: "point", tag: "", title: "마감 정산", body: "매일 하는 일이라 가장 먼저 봅니다.\n카드·현금·배달 매출을 한 화면에 모읍니다.", narration: "매일 하는 일부터 줄이는 게 효과가 큽니다." },
  { kind: "point", tag: "", title: "원두 재고", body: "기준 아래로 내려가면 알림이 옵니다.\n주말 아침에 원두가 모자라는 일을 줄입니다.", narration: "떨어지기 전에 알려 주면 장사가 멈추지 않죠." },
  { kind: "point", tag: "", title: "단골 관리", body: "자주 드시는 메뉴와 마지막 방문일을 기록합니다.", narration: "여유가 생기면 단골을 챙길 차례입니다." },
  { kind: "cta", tag: "", title: "우리 가게는\\n뭐부터 할까요?", body: "DM으로 \"카페\"라고 보내 주세요. 무료로 상담해 드립니다.", narration: "우리 가게는 뭐부터 할지, 편하게 물어보세요." },
];

const MOCK_SCENES = [
  { type: "hook", title: "퇴근하고 또\\n*엑셀* 여세요?", body: "반복 업무, 도구 하나로 줄여 봅니다", items: [], label: "", narration: "퇴근하고 또 엑셀 여시나요?" },
  { type: "chaos", title: "하루가 이런\\n일들로 채워지죠", body: "옮겨 적고, 확인하고, 다시 보내고", items: ["엑셀", "카톡", "영수증", "예약표"], label: "", narration: "옮겨 적고 확인하는 일이 하루를 채우죠." },
  { type: "order", title: "한 화면에\\n정리합니다", body: "흩어진 일을 하나의 흐름으로", items: ["엑셀", "카톡", "영수증", "예약표"], label: "", narration: "흩어진 일을 한 화면에 모읍니다." },
  { type: "flow", title: "입력은 그대로,\\n결과는 자동으로", body: "", items: ["주문", "예약", "문의", "오늘 정리표"], label: "맞춤 도구", narration: "들어오는 건 그대로, 정리는 자동으로." },
  { type: "device", title: "우리 가게에\\n맞춘 화면", body: "필요한 것만 담습니다", items: ["예약 확인", "재고 체크", "정산 마감"], label: "가게 관리", narration: "우리 가게에 필요한 것만 담습니다." },
  { type: "outro", title: "우리 일에 맞는\\n도구, 같이 만들어요", body: "DM으로 편하게 물어보세요", items: [], label: "", narration: "어떤 일이 제일 번거로운지 들려주세요." },
];

const MOCK_RESEARCH = {
  title: "예시: 무료 AI 비서 기능이 한국어로 나왔다", category: "tool", published: "2026-12-15",
  summary: "예시 소식입니다. 실제 게시물에는 Claude가 웹에서 찾은 소식이 들어갑니다.",
  facts: ["예시 사실 1", "예시 사실 2"], why_it_matters: "메일·일정 정리 시간을 줄일 수 있습니다.", angle: "1인 사업자의 아침 메일 정리",
  sources: [{ name: "예시 매체", url: "https://example.com/ai-news", published: "2026-12-15" }],
};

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


/** Slack /topic 으로 들어온 요청 주제 (GitHub Issue, topic 라벨). gh가 없거나 실패하면 빈 목록 */
function loadQueue() {
  try {
    const out = execFileSync("gh", ["issue", "list", "--label", "topic", "--state", "open", "--json", "number,title,body", "--limit", "20"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(out)
      .sort((a, b) => a.number - b.number)
      .map((i) => ({ number: i.number, text: (i.body || "").split("\n---")[0].trim() || i.title.replace(/^💡\s*주제:\s*/, "") }));
  } catch {
    return [];
  }
}

function seedOf(id) {
  return [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
}

/** AI 소식 글: 본문 끝에 출처를 붙인다 (Threads 500자 제한 안에서) */
export function withSources(post, sources) {
  if (!sources?.length) return post;
  const names = [...new Set(sources.map((x) => x.name))].join(", ");
  const LIMIT = 500;
  let suffix = `\n\n출처: ${names}`;
  let body = post.threads_text.trim();
  if (body.length + suffix.length + sources[0].url.length + 1 <= LIMIT) suffix += `\n${sources[0].url}`;
  if (body.length + suffix.length > LIMIT) body = body.slice(0, LIMIT - suffix.length - 1) + "…";
  return { ...post, threads_text: body + suffix, instagram_caption: `${post.instagram_caption.trim()}\n\n출처: ${names}`, sources };
}

async function makeDraft({ slot, topic, brand, recentHeadlines }) {
  const id = slot.id;
  log("draft.start", { id, role: slot.role, style: slot.style, topic: topic.id, angle: topic.angle, mock: MOCK });
  let post, meta = {};
  if (MOCK) {
    post = slot.style === "motion" ? normalizeMotion({ scenes: MOCK_SCENES, ...mockPost("reel"), audio: { music: "tech", narration: true, reason: "예시: 모션 릴스라 테크 음악" } }) : mockPost(slot.reel ? "reel" : "carousel");
  } else {
    const r = await writePost({ brand, topic, recentHeadlines, reelDay: slot.reel, slot });
    post = r.post;
    meta = { model: r.model, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens };
  }
  if (topic.kind === "ai") post = withSources(post, topic.sources);
  const dir = draftDir(id);
  await mkdir(dir, { recursive: true });
  let media;
  if (post.format === "reel") {
    const motion = post.style === "motion";
    const r = await renderReel(motion ? post.scenes : post.slides, dir, { audio: post.audio, seed: seedOf(id), motion });
    media = { type: "reel", ...(motion ? { style: "motion" } : {}), video: r.video, cover: r.cover, duration: Math.round(r.duration * 10) / 10, audio: r.audio };
    if (r.audio.note) log("draft.warn", { id, message: r.audio.note });
  } else {
    media = { type: post.format, images: await renderCards(post.slides, dir) };
  }
  const slotInfo = { key: slot.key, label: slot.label, time: slot.time, publishAt: slot.publishAt, title: slotTitle(slot), reel: slot.reel, role: slot.role, style: slot.style };
  await writeJSON(path.join(dir, "post.json"), { id, date: slot.date, slot: slotInfo, topic, post, media, meta });
  // 이슈 미리보기는 브랜치 기준 주소를 쓴다 (게시할 때는 커밋 SHA 기준 주소를 다시 만든다)
  const ref = process.env.GITHUB_REF_NAME || "main";
  const url = (f) => publicUrl(id, f, { ref }) || f;
  await writeFile(path.join(dir, "issue.md"), buildIssueBody({ id, slot: slotInfo, topic, post, media, url }));
  log("draft.done", { id, format: post.format, slides: post.slides.length, ...meta });
  return post;
}

async function main() {
  const schedule = await loadSchedule();
  const only = (process.env.SLOTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const history = await loadHistory();
  const slots = slotsFor(schedule, date).filter(
    (s) => (!only.length || only.includes(s.key)) && !existsSync(path.join(draftDir(s.id), "post.json")) && !history.posts[s.id],
  );
  if (!slots.length) {
    log("draft.skip", { date, reason: "만들 칸 없음 (이미 초안이 있음)" });
    return;
  }
  const recent = await recentDrafts(40);
  const catalog = await loadTopics();
  const queue = MOCK ? [] : loadQueue();
  const brandSlots = slots.filter((s) => s.role !== "ai");
  const aiSlots = slots.filter((s) => s.role === "ai");
  const picks = pickTopics({ slots: brandSlots, recent, queue, catalog, seed: seedOf(date) });
  let scrapReviews = [];

  // AI 칸: 하루 한 번 웹에서 소식을 찾아 칸에 나눈다 (가장 좋은 소식을 릴스 칸에). 모자라면 기본 설명 주제로 채운다
  if (aiSlots.length) {
    let found = [];
    if (MOCK) {
      found = aiSlots.map(() => MOCK_RESEARCH);
    } else {
      const avoid = recent.filter((r) => r.aiTitle).slice(0, 30).map((r) => ({ title: r.aiTitle, sources: r.sources }));
      let scraps = [];
      try {
        scraps = await loadScraps();
      } catch (e) {
        log("scraps.error", { message: e.message });
      }
      try {
        const r = await researchAiTopics({ date, count: aiSlots.length, avoid, scraps });
        found = r.topics;
        scrapReviews = r.reviews;
      } catch (e) {
        log("research.error", { date, message: e.message });
      }
    }
    const ordered = [...aiSlots].sort((a, b) => Number(b.reel) - Number(a.reel));
    const fallback = pickAiFallback({ catalog, recent, n: Math.max(ordered.length - found.length, 0), seed: seedOf(date) });
    ordered.forEach((s, i) => {
      const r = found[i];
      picks.set(
        s.id,
        r
          ? { id: `ai-${s.id}`, kind: "ai", pillar: "AI 주목", pillarKey: "ai-news", title: r.title, brief: r.summary, angle: r.angle, research: r, sources: r.sources }
          : fallback[i - found.length],
      );
      if (!r) log("research.fallback", { id: s.id, topic: fallback[i - found.length]?.id });
    });
  }
  const brand = await readFile(path.join(ROOT, "brand/brand.md"), "utf8");
  const recentHeadlines = recent.slice(0, 21).map((r) => r.headline).filter(Boolean);

  let failed = 0;
  const usedScraps = new Set();
  for (const slot of slots) {
    const topic = picks.get(slot.id);
    try {
      const post = await makeDraft({ slot, topic, brand, recentHeadlines });
      recentHeadlines.unshift(post.slides[0].title);
      const ts = topic?.research?.scrap_ts;
      if (ts) {
        usedScraps.add(ts);
        await markScrap(ts, "used", `✅ ${slotTitle(slot)} AI 주목 초안으로 만들었어요. 승인은 초안 채널에서 해 주세요.`);
      }
    } catch (e) {
      failed++;
      log("draft.error", { id: slot.id, message: e.message });
    }
  }
  // 나머지 스크랩: 쓰지 않기로 한 것은 💤 + 이유, 보류한 것은 👀 (다음 날 다시 검토)
  for (const r of scrapReviews) {
    if (usedScraps.has(r.ts)) continue;
    if (r.decision === "skip") await markScrap(r.ts, "skip", `💤 이번엔 쓰지 않을게요: ${r.reason}`);
    else await markScrap(r.ts, "later");
  }
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  log("draft.error", { message: e.message });
  process.exit(1);
});
