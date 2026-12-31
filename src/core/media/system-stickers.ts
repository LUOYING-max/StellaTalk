export type SystemStickerCategoryId =
  "frequent" | "moods" | "gestures" | "daily";

export interface SystemStickerCategory {
  id: SystemStickerCategoryId;
  name: string;
  icon: string;
  stickers: readonly { id: string; emoji: string; name: string }[];
}

// 稳定的表情包与分类 ID 为以后下载、收藏和分类保留入口。
// 当前只包含本地 Unicode 表情，不依赖外部图片或在线服务。
export const systemStickerPack = {
  id: "system-default",
  name: "系统表情",
  source: "builtin" as const,
  categories: [
    {
      id: "frequent",
      name: "常用",
      icon: "😊",
      stickers: [
        { id: "smile", emoji: "😊", name: "微笑" },
        { id: "grin", emoji: "😃", name: "开心" },
        { id: "love", emoji: "🥰", name: "喜爱" },
        { id: "think", emoji: "🤔", name: "思考" },
        { id: "plead", emoji: "🥺", name: "可怜" },
        { id: "cool", emoji: "😎", name: "酷" },
        { id: "like", emoji: "👍", name: "赞" },
        { id: "ribbon", emoji: "🎀", name: "蝴蝶结" },
        { id: "heart", emoji: "❤️", name: "爱心" },
        { id: "hotdog", emoji: "🌭", name: "热狗" },
        { id: "sparkles", emoji: "✨", name: "闪亮" },
        { id: "blossom", emoji: "🌸", name: "樱花" },
        { id: "laugh", emoji: "😂", name: "笑哭" },
        { id: "wave", emoji: "👋", name: "招手" },
        { id: "celebrate", emoji: "🎉", name: "庆祝" },
        { id: "hug", emoji: "🤗", name: "拥抱" },
      ],
    },
    {
      id: "moods",
      name: "心情",
      icon: "🥰",
      stickers: [
        { id: "happy", emoji: "😀", name: "笑脸" },
        { id: "joy", emoji: "😁", name: "咧嘴笑" },
        { id: "laughing", emoji: "😆", name: "大笑" },
        { id: "wink", emoji: "😉", name: "眨眼" },
        { id: "hearteyes", emoji: "😍", name: "喜欢" },
        { id: "kiss", emoji: "😘", name: "飞吻" },
        { id: "shy", emoji: "☺️", name: "害羞" },
        { id: "yum", emoji: "😋", name: "美味" },
        { id: "sleepy", emoji: "😴", name: "睡觉" },
        { id: "surprise", emoji: "😮", name: "惊讶" },
        { id: "sad", emoji: "😢", name: "难过" },
        { id: "cry", emoji: "😭", name: "大哭" },
        { id: "angry", emoji: "😠", name: "生气" },
        { id: "sweat", emoji: "😅", name: "汗颜" },
        { id: "silent", emoji: "🤐", name: "闭嘴" },
        { id: "party", emoji: "🥳", name: "派对" },
        { id: "relieved", emoji: "😌", name: "安心" },
        { id: "tired", emoji: "😩", name: "疲惫" },
        { id: "innocent", emoji: "😇", name: "天使" },
        { id: "eyes", emoji: "👀", name: "看看" },
      ],
    },
    {
      id: "gestures",
      name: "手势",
      icon: "👍",
      stickers: [
        { id: "thumbup", emoji: "👍", name: "点赞" },
        { id: "thumbdown", emoji: "👎", name: "不赞同" },
        { id: "clap", emoji: "👏", name: "鼓掌" },
        { id: "greeting", emoji: "👋", name: "挥手" },
        { id: "ok", emoji: "👌", name: "好的" },
        { id: "peace", emoji: "✌️", name: "胜利" },
        { id: "pray", emoji: "🙏", name: "感谢" },
        { id: "muscle", emoji: "💪", name: "加油" },
        { id: "handheart", emoji: "🫶", name: "比心" },
        { id: "fist", emoji: "✊", name: "握拳" },
        { id: "handshake", emoji: "🤝", name: "握手" },
        { id: "pointup", emoji: "☝️", name: "指上" },
        { id: "pointleft", emoji: "👈", name: "指左" },
        { id: "pointright", emoji: "👉", name: "指右" },
        { id: "raisedhands", emoji: "🙌", name: "举双手" },
        { id: "lovegesture", emoji: "🤟", name: "爱你" },
      ],
    },
    {
      id: "daily",
      name: "生活",
      icon: "☕",
      stickers: [
        { id: "coffee", emoji: "☕", name: "咖啡" },
        { id: "tea", emoji: "🍵", name: "茶" },
        { id: "cake", emoji: "🎂", name: "生日蛋糕" },
        { id: "meal", emoji: "🍜", name: "面条" },
        { id: "apple", emoji: "🍎", name: "苹果" },
        { id: "gift", emoji: "🎁", name: "礼物" },
        { id: "balloon", emoji: "🎈", name: "气球" },
        { id: "flower", emoji: "🌹", name: "玫瑰" },
        { id: "sun", emoji: "☀️", name: "太阳" },
        { id: "moon", emoji: "🌙", name: "月亮" },
        { id: "rain", emoji: "🌧️", name: "下雨" },
        { id: "rainbow", emoji: "🌈", name: "彩虹" },
        { id: "fire", emoji: "🔥", name: "火" },
        { id: "star", emoji: "⭐", name: "星星" },
        { id: "music", emoji: "🎵", name: "音乐" },
        { id: "sleep", emoji: "💤", name: "晚安" },
      ],
    },
  ] satisfies readonly SystemStickerCategory[],
};
