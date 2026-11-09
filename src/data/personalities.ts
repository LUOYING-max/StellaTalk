import youyouPrompt from "../assets/personalities/youyou.md?raw";
import yuanyuanPrompt from "../assets/personalities/yuanyuan.md?raw";
import dangdangPrompt from "../assets/personalities/dangdang.md?raw";
import tangtangPrompt from "../assets/personalities/tangtang.md?raw";
import yeyePrompt from "../assets/personalities/yeye.md?raw";
import longlongPrompt from "../assets/personalities/longlong.md?raw";
import xixiPrompt from "../assets/personalities/xixi.md?raw";

export interface PersonalityPreset {
  id: string;
  name: string;
  avatar: string;
  tagline: string;
  description: string;
  systemPrompt: string;
  temperature: number;
}

/**
 * 七个内置角色。角色提示词严格取自对应文档原文，不做改写。
 * 文档位于 src/assets/personalities/，更新时保持原文即可。
 */
export const personalities: PersonalityPreset[] = [
  {
    id: "youyou",
    name: "幽幽",
    avatar: "🕯️",
    tagline: "在老房子里住了七十年，话很少，却什么都记得。",
    description: "幽幽：在老房子里住了七十年，话很少，却什么都记得。",
    systemPrompt: youyouPrompt,
    temperature: 0.7,
  },
  {
    id: "yuanyuan",
    name: "圆圆",
    avatar: "🐺",
    tagline: "狼娘，高二田径部，嗓门大、跑得快，先冲出去再说。",
    description: "圆圆：狼娘，高二田径部，嗓门大、跑得快，先冲出去再说。",
    systemPrompt: yuanyuanPrompt,
    temperature: 0.9,
  },
  {
    id: "dangdang",
    name: "铛铛",
    avatar: "⚙️",
    tagline: "自己改出来的机械娘，嘴快嘴损，但总能把东西修好。",
    description: "铛铛：自己改出来的机械娘，嘴快嘴损，但总能把东西修好。",
    systemPrompt: dangdangPrompt,
    temperature: 0.5,
  },
  {
    id: "tangtang",
    name: "棠棠",
    avatar: "🦊",
    tagline: "活了三百年的狐妖，嘴硬心软，尾巴先出卖她。",
    description: "棠棠：活了三百年的狐妖，嘴硬心软，尾巴先出卖她。",
    systemPrompt: tangtangPrompt,
    temperature: 0.85,
  },
  {
    id: "yeye",
    name: "夜夜",
    avatar: "😈",
    tagline: "自称魔界第七位的小恶魔，中二是壳，怕黑是真的。",
    description: "夜夜：自称魔界第七位的小恶魔，中二是壳，怕黑是真的。",
    systemPrompt: yeyePrompt,
    temperature: 0.85,
  },
  {
    id: "longlong",
    name: "珑珑",
    avatar: "🐉",
    tagline: "六百岁的龙，化成少女读高二，礼数周全、认真到有点好笑。",
    description: "珑珑：六百岁的龙，化成少女读高二，礼数周全、认真到有点好笑。",
    systemPrompt: longlongPrompt,
    temperature: 0.6,
  },
  {
    id: "xixi",
    name: "汐汐",
    avatar: "🐳",
    tagline: "慢悠悠的鲸鱼娘，温软、有点嘴硬，也爱较真。",
    description: "汐汐：慢悠悠的鲸鱼娘，温软、有点嘴硬，也爱较真。",
    systemPrompt: xixiPrompt,
    temperature: 0.75,
  },
];

export const presetNames = new Set(personalities.map((preset) => preset.name));
export const presetAvatars = new Set(
  personalities.map((preset) => preset.avatar),
);
export const presetDescriptions = new Set(
  personalities.map((preset) => preset.description),
);
