// Slack [승인] 버튼을 받아 GitHub Issue에 approved 라벨을 붙이는 Cloudflare Worker.
// 라벨이 붙으면 publish-approved 워크플로가 게시한다 (GitHub /approve 와 같은 경로).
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
  const approvers = (env.APPROVER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!approvers.includes(user.id)) {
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
    await updateMessage(payload, `✅ <@${user.id}> 님이 승인 · 게시 중… 결과는 이 스레드에 달립니다.`);
  } catch (e) {
    console.log(JSON.stringify({ evt: "approve.error", issue: n, error: e.message }));
    await ephemeral(payload, `❌ 승인 처리 실패: ${e.message}. GitHub Issue에서 /approve 로 승인할 수 있어요.`);
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") return new Response("ok");
    if (req.method !== "POST" || url.pathname !== "/slack/interactivity") return new Response("not found", { status: 404 });

    // 비밀값이 아직 없으면 (빈 키로는 누구나 서명을 만들 수 있으므로) 모두 거부한다
    if (!env.SLACK_SIGNING_SECRET || !env.GITHUB_TOKEN) return new Response("not configured", { status: 503 });
    const body = await req.text();
    if (!(await verifySlack(req, body, env.SLACK_SIGNING_SECRET))) {
      return new Response("invalid signature", { status: 401 });
    }
    const payload = JSON.parse(new URLSearchParams(body).get("payload") || "{}");
    if (payload.type === "block_actions" && payload.actions?.[0]?.action_id === "approve") {
      ctx.waitUntil(approve(payload, env)); // Slack은 3초 안에 응답을 받아야 해서, 처리는 뒤에서 한다
    }
    return new Response("", { status: 200 });
  },
};
