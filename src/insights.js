// 게시물 인사이트(조회·반응)를 모으고, 칸(오전·오후·저녁)·형식별로 비교한다.
//   node src/insights.js collect          최근 8일 게시물의 지표를 insights.json에 쌓는다 (6시간마다)
//   node src/insights.js report [일수]     칸·형식별 24시간 지표 비교를 Slack과 Actions 요약에 남긴다 (기본 7일)
// 권한: Threads는 threads_manage_insights, Instagram은 instagram_manage_insights가 필요하다.
//       권한이 없으면 그 플랫폼은 "권한 필요"로 표시하고 나머지는 계속한다.
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, loadHistory, readJSON, writeJSON, draftDir, log } from "./common.js";
import { graph } from "./platforms/meta-http.js";
import { base as igBase } from "./platforms/instagram.js";
import { slackReply } from "./slack.js";

const FILE = path.join(ROOT, "insights.json");
const THREADS = "https://graph.threads.com/v1.0";
const METRICS = {
  threads: ["views", "likes", "replies", "reposts", "quotes", "shares"],
  instagram: ["views", "reach", "likes", "comments", "saved", "shares", "total_interactions"],
};
const TOKEN = { threads: "THREADS_ACCESS_TOKEN", instagram: "INSTAGRAM_ACCESS_TOKEN" };
const FORMAT_LABEL = { single: "카드 1장", carousel: "카드뉴스", reel: "릴스", motion: "3D 모션 릴스" };
const ROLE_LABEL = { brand: "홍보", ai: "AI" };

function valueOf(d) {
  return d.total_value?.value ?? d.values?.at(-1)?.value ?? null;
}

/** 지표를 한 번에 요청하고, 일부가 지원되지 않아 실패하면 하나씩 다시 요청한다 */
async function fetchMetrics(platform, mediaId, token) {
  const B = platform === "threads" ? THREADS : igBase();
  const get = (metric) => graph("GET", `${B}/${mediaId}/insights`, token, { metric });
  const out = {};
  try {
    for (const d of (await get(METRICS[platform].join(","))).data || []) out[d.name] = valueOf(d);
    return { metrics: out };
  } catch (e) {
    if (/permission|code 10\b|code 200\b|OAuthException/i.test(e.message) && !/metric/i.test(e.message)) return { error: e.message };
    for (const m of METRICS[platform]) {
      try {
        for (const d of (await get(m)).data || []) out[d.name] = valueOf(d);
      } catch {}
    }
    return Object.keys(out).length ? { metrics: out } : { error: e.message };
  }
}

async function collect() {
  const history = await loadHistory();
  const store = await readJSON(FILE, { posts: {} });
  const now = Date.now();
  let n = 0;
  for (const [id, entry] of Object.entries(history.posts)) {
    for (const platform of ["threads", "instagram"]) {
      const p = entry[platform];
      const token = process.env[TOKEN[platform]];
      if (!p?.id || !token) continue;
      const hours = (now - Date.parse(p.at)) / 3600e3;
      if (hours > 8 * 24) continue;
      const draft = await readJSON(path.join(draftDir(id), "post.json"), {});
      const rec = (store.posts[id] ||= {
        slot: draft.slot?.label || "예전(하루 1회)",
        slotKey: draft.slot?.key || "legacy",
        format: draft.media?.style === "motion" ? "motion" : draft.media?.type || entry.format || "single",
        role: draft.slot?.role || "brand",
        topic: draft.topic?.pillar || entry.topicId,
        headline: (draft.post?.slides?.[0]?.title || entry.headline || "").replace(/\\n/g, " "),
      });
      const r = await fetchMetrics(platform, p.id, token);
      const snaps = ((rec[platform] ||= { publishedAt: p.at, snapshots: [] }).snapshots);
      rec[platform].error = r.error || undefined;
      if (r.metrics) {
        snaps.push({ at: new Date(now).toISOString(), h: Math.round(hours * 10) / 10, ...r.metrics });
        n++;
      }
      log("insights.collect", { id, platform, hours: Math.round(hours), ok: !!r.metrics, error: r.error?.slice(0, 120) });
    }
  }
  await writeJSON(FILE, store);
  log("insights.done", { snapshots: n });
}

/** 24시간 무렵 지표 (18시간 이상 지난 것 중 24에 가장 가까운 것, 없으면 최신) */
function at24(snaps = []) {
  const ok = snaps.filter((s) => s.h >= 18);
  if (!ok.length) return snaps.at(-1) ? { ...snaps.at(-1), early: true } : null;
  return ok.reduce((a, b) => (Math.abs(b.h - 24) < Math.abs(a.h - 24) ? b : a));
}

const sum = (o, keys) => keys.reduce((a, k) => a + (o?.[k] || 0), 0);
const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : "-");

async function report(days = 7) {
  const store = await readJSON(FILE, { posts: {} });
  const since = Date.now() - days * 86400e3;
  const rows = [];
  const errors = new Set();
  for (const [id, r] of Object.entries(store.posts)) {
    const pub = r.instagram?.publishedAt || r.threads?.publishedAt;
    if (!pub || Date.parse(pub) < since) continue;
    if (r.instagram?.error) errors.add("Instagram");
    if (r.threads?.error) errors.add("Threads");
    const ig = at24(r.instagram?.snapshots);
    const th = at24(r.threads?.snapshots);
    rows.push({
      id, slot: r.slot, slotKey: r.slotKey, format: r.format, role: r.role || "brand", headline: r.headline,
      igViews: ig?.views ?? null, igReach: ig?.reach ?? null,
      igAct: ig ? ig.total_interactions ?? sum(ig, ["likes", "comments", "saved", "shares"]) : null,
      igSaved: ig?.saved ?? null,
      thViews: th?.views ?? null, thAct: th ? sum(th, ["likes", "replies", "reposts", "quotes", "shares"]) : null,
      early: ig?.early || th?.early,
    });
  }
  const groups = new Map();
  for (const r of rows) {
    const k = `${r.slot} · ${ROLE_LABEL[r.role] || r.role} · ${FORMAT_LABEL[r.format] || r.format}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(r);
  }
  const nums = (g, f) => g.map(f).filter((x) => typeof x === "number");
  const table = [...groups.entries()].map(([k, g]) =>
    `| ${k} | ${g.length} | ${avg(nums(g, (r) => r.igViews))} | ${avg(nums(g, (r) => r.igReach))} | ${avg(nums(g, (r) => r.igAct))} | ${avg(nums(g, (r) => r.thViews))} | ${avg(nums(g, (r) => r.thAct))} |`,
  );
  const top = [...rows].filter((r) => r.igViews != null).sort((a, b) => b.igViews - a.igViews).slice(0, 3);
  const md = `### 📊 최근 ${days}일 인사이트 (게시 후 약 24시간 기준)
| 칸 · 역할 · 형식 | 게시물 | IG 조회 | IG 도달 | IG 반응 | Threads 조회 | Threads 반응 |
|---|---|---|---|---|---|---|
${table.join("\n") || "| (데이터 없음) | | | | | | |"}

${top.length ? `**IG 조회 상위**\n${top.map((r, i) => `${i + 1}. ${r.slot} ${FORMAT_LABEL[r.format]} · ${r.headline} · 조회 ${r.igViews}`).join("\n")}` : ""}
${errors.size ? `\n⚠️ ${[...errors].join(", ")} 인사이트 권한이 없어 일부 지표를 못 읽었습니다 (README '인사이트 권한' 참고).` : ""}
${rows.some((r) => r.early) ? "\n_24시간이 안 된 게시물은 현재까지의 값입니다._" : ""}
반응 = 좋아요·댓글·저장·공유 (Threads는 좋아요·답글·리포스트·인용·공유)`;
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  // Slack은 마크다운 표를 그리지 못하므로 목록으로 보낸다
  const fmt = (x) => (typeof x === "number" ? x.toLocaleString("ko-KR") : x);
  const lines = [...groups.entries()].map(([k, g]) =>
    `• *${k}* (${g.length}개): IG 조회 ${fmt(avg(nums(g, (r) => r.igViews)))} · 도달 ${fmt(avg(nums(g, (r) => r.igReach)))} · 반응 ${fmt(avg(nums(g, (r) => r.igAct)))}  |  Threads 조회 ${fmt(avg(nums(g, (r) => r.thViews)))} · 반응 ${fmt(avg(nums(g, (r) => r.thAct)))}`,
  );
  const slack = [
    `📊 *최근 ${days}일 인사이트* (게시 후 약 24시간 기준, 평균)`,
    lines.join("\n") || "(데이터 없음)",
    top.length ? `\n*IG 조회 상위*\n${top.map((r, i) => `${i + 1}. ${r.slot} ${FORMAT_LABEL[r.format]} · ${r.headline} · 조회 ${fmt(r.igViews)}`).join("\n")}` : "",
    errors.size ? `\n⚠️ ${[...errors].join(", ")} 인사이트 권한이 없어 일부 지표를 못 읽었습니다.` : "",
    "_반응 = 좋아요·댓글·저장·공유_",
  ].filter(Boolean).join("\n");
  await slackReply(null, slack);
}

const [mode, arg] = process.argv.slice(2);
if (mode === "collect") await collect();
else if (mode === "report") await report(Number(arg) || 7);
else {
  console.error("사용법: insights.js collect | report [일수]");
  process.exit(2);
}
