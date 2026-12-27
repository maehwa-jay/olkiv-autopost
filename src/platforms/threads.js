// Threads API: 컨테이너 만들기 → 처리 대기 → 게시
// https://developers.facebook.com/docs/threads/posts
import { graph, waitUntilReady } from "./meta-http.js";

const BASE = "https://graph.threads.net/v1.0";

export async function postToThreads({ text, imageUrl, token }) {
  const params = imageUrl ? { media_type: "IMAGE", image_url: imageUrl, text } : { media_type: "TEXT", text };
  const { id: creationId } = await graph("POST", `${BASE}/me/threads`, token, params);
  await waitUntilReady(async () => (await graph("GET", `${BASE}/${creationId}`, token, { fields: "status" })).status);
  const { id } = await graph("POST", `${BASE}/me/threads_publish`, token, { creation_id: creationId });
  const { permalink } = await graph("GET", `${BASE}/${id}`, token, { fields: "permalink" }).catch(() => ({}));
  return { id, permalink };
}

export async function refreshThreadsToken(token) {
  const res = await fetch(
    `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(token)}`,
  );
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Threads 토큰 갱신 실패: ${data.error?.message || res.status}`);
  return data; // { access_token, token_type, expires_in }
}
