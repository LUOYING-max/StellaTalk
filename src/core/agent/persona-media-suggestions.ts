import {
  eligiblePersonaMedia,
  selectAvailablePersonaMedia,
  type AvailablePersonaMedia,
} from "../media/builtin-packs";

const skipMedia =
  /(?:不(?:要|用|必)|别|禁止|拒绝)(?:再|给我|给|主动|帮我){0,2}\s*(?:发送|发|加上?|用|使用|带上?|附上?|配)\s*(?:任何|什么|一个|一张)?\s*(?:图[片像]?|表情(?:包)?|贴纸)|\bno (?:pictures|images|stickers)\b/iu;

export function prefersTextOnly(source: string): boolean {
  return /纯文字|(?:只|仅)(?:需要|要|用|发|回复|回答)?文字|\btext only\b/iu.test(
    source,
  );
}

const scenes = [
  /海边|海滩|海浪|夕阳|晚霞|日出|夜景|星空|森林|树林|溪水|山间|风景|雪景/u,
  /火车|列车|夜车|露营|野餐|旅行|出游|聚会|聚餐|合照|合影|一起(?:开黑|打游戏)/u,
  /早餐|做饭|咖啡|跑步|慢跑|健身|玩游戏|游戏截图/u,
];

const moods = [
  [/想你|好想你|想你啦|想念你|想你了/u, "想你 想念 思念"],
  [
    /难过|伤心|委屈|好累|低落|想哭|哭了|不开心|孤单|孤独|心情(?:好|很|有点)?差|撑不住|抱抱|抱一下/u,
    "抱抱 安慰 陪伴",
  ],
  [
    /太好了|好开心|很开心|真开心|超开心|好高兴|很高兴|终于(?:成功|完成)|成功了|通过了|过关了|庆祝/u,
    "开心 高兴 快乐 庆祝",
  ],
] as const;

export function suggestPersonaMedia(
  library: readonly AvailablePersonaMedia[],
  source: string,
  reply: string,
  recent: readonly string[],
): AvailablePersonaMedia | undefined {
  if (
    !source.trim() ||
    !reply.trim() ||
    skipMedia.test(source) ||
    prefersTextOnly(source)
  )
    return;
  const available = eligiblePersonaMedia(library, source);
  const signoff = source.match(
    /^\s*(晚安|早安|早上好)(?:[呀啦啊哦哈\s。！!?～~]|$)/u,
  )?.[1];
  if (signoff) {
    const matching = signoff === "晚安" ? "晚安 睡觉 好梦" : "早安 早餐 早上";
    const media =
      selectAvailablePersonaMedia(available, matching, "sticker", recent) ??
      selectAvailablePersonaMedia(available, matching, "image", recent);
    if (media) return media;
  }
  const mood = moods.find(([pattern]) => pattern.test(source));
  if (mood) {
    const sticker = selectAvailablePersonaMedia(
      available,
      mood[1],
      "sticker",
      recent,
    );
    if (sticker) return sticker;
  }
  const scene = scenes.flatMap((pattern) => {
    const term = source.match(pattern)?.[0];
    return term && reply.includes(term) ? [term] : [];
  });
  if (!scene.length) return;
  return selectAvailablePersonaMedia(
    available,
    scene.join(" "),
    "image",
    recent,
  );
}
