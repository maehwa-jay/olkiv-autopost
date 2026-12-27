// Threads API: 컨테이너 만들기 → 처리 대기 → 게시
// https://developers.facebook.com/docs/threads/posts
// 캐러셀: 장마다 is_carousel_item 컨테이너 → CAROUSEL 컨테이너(children) → 게시
import { graph, waitUntilReady } from "./meta-http.js";

const BASE = "https://graph.threads.com/v1.0";

async function container(token, params, { video = false } = {}) {
  const { id } = await graph("POST", `${BASE}/me/threads`, token, params);
  await waitUntilReady(
    async () => (await graph("GET", `${BASE}/${id}`, token, { fields: "status" })).status,
    video ? { tries: 36, intervalMs: 10000 } : {},
  );
  return id;
}

/** media: { type: "single"|"carousel"|"reel", imageUrls?: string[], videoUrl?: string } */
export async function postToThreads({ text, media, token }) {
  let creationId;
  if (media.type === "reel") {
    creationId = await container(token, { media_type: "VIDEO", video_url: media.videoUrl, text }, { video: true });
  } else if (media.type === "carousel" && media.imageUrls.length > 1) {
    const children = [];
    for (const url of media.imageUrls) {
      children.push(await container(token, { media_type: "IMAGE", image_url: url, is_carousel_item: "true" }));
    }
    creationId = await container(token, { media_type: "CAROUSEL", children: children.join(","), text });
  } else if (media.imageUrls?.[0]) {
    creationId = await container(token, { media_type: "IMAGE", image_url: media.imageUrls[0], text });
  } else {
    creationId = await container(token, { media_type: "TEXT", text });
  }
  const { id } = await graph("POST", `${BASE}/me/threads_publish`, token, { creation_id: creationId });
  const { permalink } = await graph("GET", `${BASE}/${id}`, token, { fields: "permalink" }).catch(() => ({}));
  return { id, permalink };
}

export async function refreshThreadsToken(token) {
  const res = await fetch(
    `https://graph.threads.com/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(token)}`,
  );
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Threads 토큰 갱신 실패: ${data.error?.message || res.status}`);
  return data; // { access_token, token_type, expires_in }
}
