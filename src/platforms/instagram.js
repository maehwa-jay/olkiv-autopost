// Instagram API (Instagram 로그인 방식): 컨테이너 만들기 → 처리 대기 → 게시
// https://developers.facebook.com/docs/instagram-platform/content-publishing
// 프로페셔널(비즈니스/크리에이터) 계정 필요. 이미지는 공개 URL의 JPEG여야 함.
import { graph, waitUntilReady } from "./meta-http.js";

function base() {
  const v = process.env.INSTAGRAM_API_VERSION;
  return v ? `https://graph.instagram.com/${v}` : "https://graph.instagram.com";
}

export async function postToInstagram({ caption, imageUrl, token, userId }) {
  if (!imageUrl) throw new Error("Instagram 게시에는 공개 이미지 URL이 필요합니다");
  const B = base();
  const { id: creationId } = await graph("POST", `${B}/${userId}/media`, token, { image_url: imageUrl, caption });
  await waitUntilReady(async () => (await graph("GET", `${B}/${creationId}`, token, { fields: "status_code" })).status_code);
  const { id } = await graph("POST", `${B}/${userId}/media_publish`, token, { creation_id: creationId });
  const { permalink } = await graph("GET", `${B}/${id}`, token, { fields: "permalink" }).catch(() => ({}));
  return { id, permalink };
}

export async function refreshInstagramToken(token) {
  const res = await fetch(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
  );
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Instagram 토큰 갱신 실패: ${data.error?.message || res.status}`);
  return data;
}
