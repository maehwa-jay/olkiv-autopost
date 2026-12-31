// 승인용 GitHub Issue 본문을 만들고, 승인 시 (수정된) 본문에서 글을 다시 읽는다.
// 이슈 본문의 표시(<!-- ... -->) 사이 글이 최종 게시 문구가 된다. 이슈를 편집하면 수정본이 올라간다.

const FORMAT_LABEL = { single: "카드 1장", carousel: "카드뉴스", reel: "릴스" };
const ROLE_LABEL = { brand: "Olkiv 홍보", ai: "AI 주목" };
const formatLabel = (media) => (media.style === "motion" ? "3D 모션 릴스" : FORMAT_LABEL[media.type]);

function sourceSection(topic) {
  if (topic.kind !== "ai") return "";
  if (topic.fallback || !topic.sources?.length) return "\n> ℹ️ 웹에서 쓸 만한 소식을 찾지 못해 기본 설명 주제로 썼습니다.\n";
  const r = topic.research;
  const from = r.scrap_ts ? "📎 Slack 스크랩에서 고른 글입니다.\n" : "";
  return `\n${from}**소식**: ${r.title} (${r.published || "날짜 미상"})
<details><summary>Claude가 확인한 사실과 출처 (게시 전에 한 번 확인하세요)</summary>

${r.facts.map((f) => `- ${f}`).join("\n")}

${topic.sources.map((x) => `- 출처: [${x.name}](${x.url}) ${x.published}`).join("\n")}
</details>
`;
}

function preview(media, url) {
  if (media.type === "reel") {
    return `<a href="${url(media.video)}"><img src="${url(media.cover)}" width="270" alt="릴스 커버"></a>

▶️ [영상 보기 (${media.duration}초)](${url(media.video)})`;
  }
  return media.images.map((f) => `<img src="${url(f)}" width="${media.images.length > 1 ? 220 : 360}" alt="${f}">`).join(" ");
}

const MUSIC_LABEL = { calm: "차분", warm: "따뜻", upbeat: "경쾌", tech: "테크" };

function audioSection(post, media) {
  if (media.type !== "reel") return "";
  const a = media.audio || {};
  const music = a.music
    ? `${MUSIC_LABEL[a.music.mood] || a.music.mood} (${a.music.source === "library" ? `brand/music 음원: ${a.music.file}` : "자체 합성, 저작권 없음"})`
    : "없음";
  const narration = a.narration ? `있음 (${a.narration.engine} · ${a.narration.voice})` : a.note ? `생략: ${a.note}` : "없음";
  const script = a.narration
    ? `\n<details><summary>나레이션 대본</summary>\n\n${post.slides.map((s, i) => `${i + 1}. ${s.narration || "(없음)"}`).join("\n")}\n</details>\n`
    : "";
  return `\n**소리**: 음악 ${music} · 나레이션 ${narration}\n> Claude의 판단: ${post.audio?.reason || "-"}\n${script}`;
}

export function buildIssueBody({ id, slot, topic, post, media, url }) {
  const caption = `${post.instagram_caption}\n\n${post.hashtags.join(" ")}`;
  const count = media.type === "carousel" ? ` ${media.images.length}장` : "";
  const angle = topic.angle ? ` · ${topic.angle}` : "";
  const req = topic.queueIssue ? ` (요청 #${topic.queueIssue})` : "";
  const role = slot.role ? `**${ROLE_LABEL[slot.role]}** · ` : "";
  return `## ${slot.title} 게시 예정

${role}**형식**: ${formatLabel(media)}${count} · **주제**: ${topic.pillar}${req} · \`${topic.id}\`${angle}
${sourceSection(topic)}
${preview(media, url)}
${audioSection(post, media)}
### Threads
<!-- THREADS_START -->
${post.threads_text}
<!-- THREADS_END -->

### Instagram 캡션
<!-- IG_START -->
${caption}
<!-- IG_END -->

---
- ✅ **승인**: Slack의 [승인] 버튼, \`approved\` 라벨, 또는 \`/approve\` 댓글. 게시 시각(${slot.time}) 전에 승인하면 그때 올라가고, 지난 뒤 승인하면 바로 올라갑니다.
- ✏️ **글 고치기**: 이 이슈 본문을 편집한 뒤 승인 (표시 줄 \`<!-- -->\`은 지우지 마세요). 이미지·영상 속 문구는 바뀌지 않습니다.
- ❌ **건너뛰기**: 이슈 닫기

<!-- DRAFT_ID:${id} -->
<!-- PUBLISH_AT:${slot.publishAt} -->
`;
}

function between(body, start, end) {
  const m = body.match(new RegExp(`<!-- ${start} -->\\r?\\n([\\s\\S]*?)\\r?\\n<!-- ${end} -->`));
  return m ? m[1].trim() : null;
}

export function parseIssueBody(body) {
  // 예전 초안은 DRAFT_DATE(하루 1개), 지금은 DRAFT_ID(YYYY-MM-DD_HHMM)
  const date = body.match(/<!-- DRAFT_(?:ID|DATE):(\d{4}-\d{2}-\d{2}(?:_\d{4})?) -->/)?.[1];
  const publishAt = body.match(/<!-- PUBLISH_AT:(\S+) -->/)?.[1] || null;
  const threads = between(body, "THREADS_START", "THREADS_END");
  const caption = between(body, "IG_START", "IG_END");
  if (!date || threads == null || caption == null) {
    throw new Error("이슈 본문에서 날짜/Threads/Instagram 구역을 찾지 못했습니다. <!-- --> 표시 줄이 지워졌는지 확인하세요.");
  }
  if ([...threads].length > 500) throw new Error(`Threads 글이 500자를 넘습니다 (${[...threads].length}자)`);
  if ([...caption].length > 2200) throw new Error(`Instagram 캡션이 2200자를 넘습니다 (${[...caption].length}자)`);
  const tags = caption.match(/#[^\s#]+/g) || [];
  if (tags.length > 30) throw new Error(`해시태그가 30개를 넘습니다 (${tags.length}개)`);
  return { date, id: date, publishAt, threads, caption };
}
