// Slack과 GitHub 사이를 잇는 Cloudflare Worker.
// - POST /slack/interactivity : [승인] 버튼 → Issue에 approved 라벨 (publish-approved 워크플로가 게시 시각에 올린다)
// - POST /slack/command       : /topic <주제> → topic 라벨 Issue로 저장 (다음 초안에 먼저 반영), /topic 만 치면 대기 목록
//
// 환경 변수
//   SLACK_SIGNING_SECRET (secret)  Slack 앱 → Basic Information → Signing Secret
//   GITHUB_TOKEN         (secret)  이 저장소의 Issues: Read and write 권한만 있는 fine-grained PAT
//   GITHUB_REPO          (var)     maehwa-jay/olkiv-autopost
//   APPROVER_IDS         (var)     승인할 수 있는 Slack 멤버 ID, 쉼표로 구분 (예: U012ABCDEF)

const enc = new TextEncoder();

async function verifySlack(req, body, secret) {
  const ts = req.headers.get("x-slack-request-timestamp");
  const sig = req.headers.get("x-slack-signature") || "";
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // 재전송 공격 방지
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`v0:${ts}:${body}`)));
  const expected = "v0=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

async function gh(env, method, path, body) {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "olkiv-autopost-slack",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && !(method === "DELETE" && res.status === 404)) {
    throw new Error(`GitHub ${method} ${path} → ${res.status}`);
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** 원래 메시지의 버튼 줄을 상태 문구로 바꾼다 */
async function updateMessage(payload, text, { keepButtons = false } = {}) {
  const blocks = (payload.message?.blocks || []).filter((b) => keepButtons || b.type !== "actions");
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text }] });
  await fetch(payload.response_url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ replace_original: true, text: payload.message?.text || text, blocks }),
  });
}

async function ephemeral(payload, text) {
  await fetch(payload.response_url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ response_type: "ephemeral", replace_original: false, text }),
  });
}

async function approve(payload, env) {
  const action = payload.actions?.[0];
  const n = Number(action?.value);
  const user = payload.user || {};
  if (!isApprover(env, user.id)) {
    console.log(JSON.stringify({ evt: "approve.denied", user: user.id, issue: n }));
    return ephemeral(payload, "⛔ 승인 권한이 없습니다. (APPROVER_IDS에 등록된 사람만 승인할 수 있어요)");
  }
  try {
    const issue = await gh(env, "GET", `/issues/${n}`);
    const labels = (issue.labels || []).map((l) => l.name);
    if (!labels.includes("draft")) return ephemeral(payload, `#${n}은 초안 Issue가 아닙니다.`);
    if (labels.includes("published") || issue.state !== "open") {
      return updateMessage(payload, `ℹ️ 이미 게시됐거나 닫힌 초안입니다 (#${n}).`);
    }
    // 이미 approved가 붙어 있으면(이전 게시 실패) 떼었다 다시 붙여야 워크플로가 다시 돈다
    if (labels.includes("approved")) await gh(env, "DELETE", `/issues/${n}/labels/approved`);
    await gh(env, "POST", `/issues/${n}/labels`, { labels: ["approved"] });
    await gh(env, "POST", `/issues/${n}/comments`, { body: `Slack에서 ${user.name || user.username || user.id} 님이 승인했습니다.` });
    console.log(JSON.stringify({ evt: "approve.ok", user: user.id, issue: n }));
    const at = (issue.body || "").match(/<!-- PUBLISH_AT:(\S+) -->/)?.[1];
    const future = at && Date.parse(at) - Date.now() > 3 * 60 * 1000;
    const hhmm = at ? new Date(Date.parse(at) + 9 * 3600e3).toISOString().slice(11, 16) : "";
    await updateMessage(
      payload,
      future
        ? `✅ <@${user.id}> 님이 승인 · ⏰ ${hhmm}에 올라갑니다. 결과는 이 스레드에 달립니다.`
        : `✅ <@${user.id}> 님이 승인 · 게시 중… 결과는 이 스레드에 달립니다.`,
    );
  } catch (e) {
    console.log(JSON.stringify({ evt: "approve.error", issue: n, error: e.message }));
    await ephemeral(payload, `❌ 승인 처리 실패: ${e.message}. GitHub Issue에서 /approve 로 승인할 수 있어요.`);
  }
}

function isApprover(env, userId) {
  return (env.APPROVER_IDS || "").split(",").map((s) => s.trim()).includes(userId);
}

/** /topic 슬래시 명령. Slack은 3초 안에 응답을 받아야 하므로 처리 결과는 response_url로 보낸다 */
async function topicCommand(params, env) {
  const text = (params.get("text") || "").trim();
  const userId = params.get("user_id");
  const userName = params.get("user_name") || userId;
  const reply = (t) =>
    fetch(params.get("response_url"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ response_type: "ephemeral", text: t }),
    });
  if (!isApprover(env, userId)) return reply("⛔ 주제를 넣을 권한이 없습니다.");
  try {
    if (!text || text === "목록" || text === "list") {
      const list = await gh(env, "GET", `/issues?labels=topic&state=open&per_page=20&sort=created&direction=asc`);
      const lines = list.map((i, k) => `${k + 1}. ${i.title.replace(/^💡\s*주제:\s*/, "")} (#${i.number})`);
      return reply(lines.length ? `📋 대기 중인 요청 주제 (다음 초안부터 차례로 반영)\n${lines.join("\n")}` : "대기 중인 요청 주제가 없습니다. `/topic 주제 내용` 으로 넣어 보세요.");
    }
    const title = `💡 주제: ${text.length > 60 ? text.slice(0, 59) + "…" : text}`;
    const body = `${text}\n\n---\nSlack /topic 으로 ${userName} 님이 요청. 다음 초안(매일 21:00에 만드는 다음 날 칸)에 먼저 반영되고, 반영되면 자동으로 닫힙니다. 취소하려면 이 이슈를 닫으세요.`;
    const issue = await gh(env, "POST", `/issues`, { title, body, labels: ["topic"] });
    console.log(JSON.stringify({ evt: "topic.ok", user: userId, issue: issue.number }));
    return reply(`💡 주제를 받았어요 (#${issue.number}): ${text}\n다음 초안 묶음(매일 21:00에 다음 날 칸을 만들어요)에 먼저 반영돼요. 대기 목록은 \`/topic\` 만 입력하면 볼 수 있어요.`);
  } catch (e) {
    console.log(JSON.stringify({ evt: "topic.error", error: e.message }));
    return reply(`❌ 주제 저장 실패: ${e.message}`);
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") return new Response("ok");
    if (req.method !== "POST" || !["/slack/interactivity", "/slack/command"].includes(url.pathname)) {
      return new Response("not found", { status: 404 });
    }

    // 비밀값이 아직 없으면 (빈 키로는 누구나 서명을 만들 수 있으므로) 모두 거부한다
    if (!env.SLACK_SIGNING_SECRET || !env.GITHUB_TOKEN) return new Response("not configured", { status: 503 });
    const body = await req.text();
    if (!(await verifySlack(req, body, env.SLACK_SIGNING_SECRET))) {
      return new Response("invalid signature", { status: 401 });
    }
    const params = new URLSearchParams(body);
    if (url.pathname === "/slack/command") {
      if (params.get("command") === "/topic") {
        ctx.waitUntil(topicCommand(params, env));
        return new Response("", { status: 200 });
      }
      return new Response("알 수 없는 명령", { status: 200 });
    }
    const payload = JSON.parse(params.get("payload") || "{}");
    if (payload.type === "block_actions" && payload.actions?.[0]?.action_id === "approve") {
      ctx.waitUntil(approve(payload, env)); // Slack은 3초 안에 응답을 받아야 해서, 처리는 뒤에서 한다
    }
    return new Response("", { status: 200 });
  },
};
