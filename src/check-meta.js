// 게시하지 않고 Meta 연결 상태만 확인한다. 토큰은 출력하지 않는다.
//   GitHub Actions의 meta-check 워크플로에서 실행 (Secrets 사용), 또는 로컬 .env로 실행
import { graph } from "./platforms/meta-http.js";
import { base as igBase, resolveAccount, IG_MODE } from "./platforms/instagram.js";
import { log } from "./common.js";

const THREADS = "https://graph.threads.com/v1.0";
const IG = igBase();

const lines = [];
let failed = false;

async function check(label, envNames, fn) {
  const missing = envNames.filter((n) => !process.env[n]);
  if (missing.length) {
    lines.push(`- ⏭️ **${label}**: 설정 안 됨 (${missing.join(", ")})`);
    return;
  }
  try {
    lines.push(`- ✅ **${label}**: ${await fn()}`);
  } catch (e) {
    failed = true;
    lines.push(`- ❌ **${label}**: ${e.message}`);
  }
}

await check("Threads", ["THREADS_ACCESS_TOKEN"], async () => {
  const t = process.env.THREADS_ACCESS_TOKEN;
  const me = await graph("GET", `${THREADS}/me`, t, { fields: "id,username" });
  let quota = "";
  try {
    const q = await graph("GET", `${THREADS}/${me.id}/threads_publishing_limit`, t, { fields: "quota_usage,config" });
    const d = q.data?.[0];
    if (d) quota = ` · 오늘 게시 ${d.quota_usage}/${d.config?.quota_total ?? "?"}`;
  } catch {}
  return `@${me.username}${quota}`;
});

await check("Instagram", ["INSTAGRAM_ACCESS_TOKEN"], async () => {
  const t = process.env.INSTAGRAM_ACCESS_TOKEN;
  const me = await resolveAccount(t);
  const id = process.env.INSTAGRAM_USER_ID || me.id;
  let note = ` · ${IG_MODE === "unified" ? "통합 로그인" : "Instagram 로그인"}`;
  if (process.env.INSTAGRAM_USER_ID && String(me.id) !== process.env.INSTAGRAM_USER_ID) {
    note += ` · ⚠️ INSTAGRAM_USER_ID가 토큰의 계정(${me.id})과 다릅니다`;
  }
  let quota = "";
  try {
    const q = await graph("GET", `${IG}/${id}/content_publishing_limit`, t, { fields: "quota_usage,config" });
    const d = q.data?.[0];
    if (d) quota = ` · 오늘 게시 ${d.quota_usage}/${d.config?.quota_total ?? "?"}`;
  } catch {}
  return `@${me.username}${me.account_type ? ` (${me.account_type})` : ""}${quota}${note}`;
});

// 인사이트 권한: 가장 최근 게시물로 지표 하나를 읽어 본다
{
  const { loadHistory } = await import("./common.js");
  const posts = Object.values((await loadHistory()).posts);
  const latest = (k) => posts.filter((p) => p[k]?.id).sort((a, b) => b[k].at.localeCompare(a[k].at))[0]?.[k];
  await check("Threads 인사이트", ["THREADS_ACCESS_TOKEN"], async () => {
    const p = latest("threads");
    if (!p) return "게시물이 없어 확인 생략";
    const d = await graph("GET", `${THREADS}/${p.id}/insights`, process.env.THREADS_ACCESS_TOKEN, { metric: "views" });
    return `최근 게시물 조회 ${d.data?.[0]?.values?.[0]?.value ?? d.data?.[0]?.total_value?.value ?? "?"}`;
  });
  await check("Instagram 인사이트", ["INSTAGRAM_ACCESS_TOKEN"], async () => {
    const p = latest("instagram");
    if (!p) return "게시물이 없어 확인 생략";
    const d = await graph("GET", `${IG}/${p.id}/insights`, process.env.INSTAGRAM_ACCESS_TOKEN, { metric: "views" });
    return `최근 게시물 조회 ${d.data?.[0]?.values?.[0]?.value ?? d.data?.[0]?.total_value?.value ?? "?"}`;
  });
}

await check("Slack", ["SLACK_BOT_TOKEN", "SLACK_CHANNEL_ID"], async () => {
  const res = await fetch("https://slack.com/api/auth.test", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` },
  });
  const d = await res.json();
  if (!d.ok) throw new Error(`auth.test 실패: ${d.error}`);
  return `${d.team} 워크스페이스 · 봇 @${d.user} · 채널 ${process.env.SLACK_CHANNEL_ID}`;
});

await check("스크랩 채널", ["SLACK_BOT_TOKEN", "SLACK_SCRAP_CHANNEL_ID"], async () => {
  const { loadScraps } = await import("./scraps.js");
  const list = await loadScraps();
  return `읽기 정상 · 처리 전 스크랩 ${list.length}개`;
});

await check("나레이션 (Google TTS)", ["GOOGLE_TTS_API_KEY"], async () => {
  const voice = process.env.TTS_VOICE || "ko-KR-Neural2-A";
  const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(process.env.GOOGLE_TTS_API_KEY)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input: { text: "올키브 랩스 연결 확인입니다." }, voice: { languageCode: "ko-KR", name: voice }, audioConfig: { audioEncoding: "MP3" } }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.audioContent) throw new Error(`합성 실패 (${res.status}): ${d.error?.message || "응답 없음"}`);
  return `${voice} · 시험 음성 ${Math.round((d.audioContent.length * 3) / 4 / 1024)}KB 생성`;
});

const summary = `### 연결 확인\n${lines.join("\n")}`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFile } = await import("node:fs/promises");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}
log("meta.check", { failed });
if (failed) process.exit(1);
