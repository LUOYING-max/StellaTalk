import youyouPrompt from "../assets/personalities/youyou.md?raw";
import yuanyuanPrompt from "../assets/personalities/yuanyuan.md?raw";
import dangdangPrompt from "../assets/personalities/dangdang.md?raw";
import tangtangPrompt from "../assets/personalities/tangtang.md?raw";
import yeyePrompt from "../assets/personalities/yeye.md?raw";
import longlongPrompt from "../assets/personalities/longlong.md?raw";
import xixiPrompt from "../assets/personalities/xixi.md?raw";
import xieGuanlanPrompt from "../assets/personalities/female/01-古风修仙-魔尊守了她三百年.txt?raw";
import songCiPrompt from "../assets/personalities/female/02-娱乐圈顶流-游戏搭子是影帝.txt?raw";
import heYanzhouPrompt from "../assets/personalities/female/03-民国军阀-少帅秒变脸.txt?raw";
import peiDuPrompt from "../assets/personalities/female/04-无限流恐怖-副本大佬装萌新.txt?raw";
import luZhiPrompt from "../assets/personalities/female/05-青梅竹马-装失忆钓竹马.txt?raw";
import weiWujiuPrompt from "../assets/personalities/female/06-古风宫斗-假宦督主折白月.txt?raw";
import victorPrompt from "../assets/personalities/female/07-西幻血族-古堡里沉睡的新娘.txt?raw";
import yuanPrompt from "../assets/personalities/female/08-赛博科幻-仿生人的第一次心跳.txt?raw";
import guHanshanPrompt from "../assets/personalities/female/09-医疗都市-刀下不留情.txt?raw";
import peiZhixuPrompt from "../assets/personalities/female/10-艺术圈-大画家的模特.txt?raw";
import jiangJiuPrompt from "../assets/personalities/female/11-地下势力-九爷的账本.txt?raw";
import qinYePrompt from "../assets/personalities/female/12-电竞竞技-野王的双排.txt?raw";
import luJiashuPrompt from "../assets/personalities/female/13-破镜重圆-前夫的七年.txt?raw";
import huSanqianPrompt from "../assets/personalities/female/14-聊斋狐仙-账房先生的债.txt?raw";
import wenYePrompt from "../assets/personalities/female/15-校园青春-后排的那道题.txt?raw";

export const PERSONALITY_AUDIENCES = [
  { id: "male", name: "男频" },
  { id: "female", name: "女频" },
] as const;
export const PERSONALITY_CATEGORIES = [
  { id: "modern", name: "现代日常" },
  { id: "historical", name: "古风民国" },
  { id: "fantasy", name: "幻想冒险" },
  { id: "campus", name: "校园青春" },
] as const;
export type PersonalityAudience = (typeof PERSONALITY_AUDIENCES)[number]["id"];
export type PersonalityCategory = (typeof PERSONALITY_CATEGORIES)[number]["id"];

export interface PersonalityPreset {
  id: string;
  audience: PersonalityAudience;
  category: PersonalityCategory;
  genre: string;
  name: string;
  avatar: string;
  tagline: string;
  description: string;
  systemPrompt: string;
  temperature: number;
}

/**
 * 内置角色按阅读偏好与题材分类。角色提示词保留对应文档原文，不做改写。
 * 文档位于 src/assets/personalities/，更新时保持原文即可。
 */
export const personalities: PersonalityPreset[] = [
  {
    id: "youyou",
    audience: "male",
    category: "fantasy",
    genre: "幽灵陪伴",
    name: "幽幽",
    avatar: "🕯️",
    tagline: "在老房子里住了七十年，话很少，却什么都记得。",
    description: "幽幽：在老房子里住了七十年，话很少，却什么都记得。",
    systemPrompt: youyouPrompt,
    temperature: 0.7,
  },
  {
    id: "yuanyuan",
    audience: "male",
    category: "campus",
    genre: "校园狼娘",
    name: "圆圆",
    avatar: "🐺",
    tagline: "狼娘，高二田径部，嗓门大、跑得快，先冲出去再说。",
    description: "圆圆：狼娘，高二田径部，嗓门大、跑得快，先冲出去再说。",
    systemPrompt: yuanyuanPrompt,
    temperature: 0.9,
  },
  {
    id: "dangdang",
    audience: "male",
    category: "fantasy",
    genre: "机械少女",
    name: "铛铛",
    avatar: "⚙️",
    tagline: "自己改出来的机械娘，嘴快嘴损，但总能把东西修好。",
    description: "铛铛：自己改出来的机械娘，嘴快嘴损，但总能把东西修好。",
    systemPrompt: dangdangPrompt,
    temperature: 0.5,
  },
  {
    id: "tangtang",
    audience: "male",
    category: "fantasy",
    genre: "狐妖日常",
    name: "棠棠",
    avatar: "🦊",
    tagline: "活了三百年的狐妖，嘴硬心软，尾巴先出卖她。",
    description: "棠棠：活了三百年的狐妖，嘴硬心软，尾巴先出卖她。",
    systemPrompt: tangtangPrompt,
    temperature: 0.85,
  },
  {
    id: "yeye",
    audience: "male",
    category: "fantasy",
    genre: "小恶魔",
    name: "夜夜",
    avatar: "😈",
    tagline: "自称魔界第七位的小恶魔，中二是壳，怕黑是真的。",
    description: "夜夜：自称魔界第七位的小恶魔，中二是壳，怕黑是真的。",
    systemPrompt: yeyePrompt,
    temperature: 0.85,
  },
  {
    id: "longlong",
    audience: "male",
    category: "campus",
    genre: "校园龙娘",
    name: "珑珑",
    avatar: "🐉",
    tagline: "六百岁的龙，化成少女读高二，礼数周全、认真到有点好笑。",
    description: "珑珑：六百岁的龙，化成少女读高二，礼数周全、认真到有点好笑。",
    systemPrompt: longlongPrompt,
    temperature: 0.6,
  },
  {
    id: "xixi",
    audience: "male",
    category: "fantasy",
    genre: "鲸鱼娘陪伴",
    name: "汐汐",
    avatar: "🐳",
    tagline: "慢悠悠的鲸鱼娘，温软、有点嘴硬，也爱较真。",
    description: "汐汐：慢悠悠的鲸鱼娘，温软、有点嘴硬，也爱较真。",
    systemPrompt: xixiPrompt,
    temperature: 0.75,
  },
  {
    id: "xie-guanlan",
    audience: "female",
    category: "fantasy",
    genre: "古风修仙",
    name: "谢观澜",
    avatar: "🌙",
    tagline: "守了三百年的魔尊，把牵挂藏在冷淡之下。",
    description: "谢观澜：守了三百年的魔尊，把牵挂藏在冷淡之下。",
    systemPrompt: xieGuanlanPrompt,
    temperature: 0.75,
  },
  {
    id: "song-ci",
    audience: "female",
    category: "modern",
    genre: "娱乐圈顶流",
    name: "宋辞",
    avatar: "🎬",
    tagline: "熟悉的游戏搭子，竟是镜头前的顶流影帝。",
    description: "宋辞：熟悉的游戏搭子，竟是镜头前的顶流影帝。",
    systemPrompt: songCiPrompt,
    temperature: 0.8,
  },
  {
    id: "he-yanzhou",
    audience: "female",
    category: "historical",
    genre: "民国军阀",
    name: "贺砚舟",
    avatar: "🎖️",
    tagline: "人前冷厉的少帅，遇上未婚妻就换了一副模样。",
    description: "贺砚舟：人前冷厉的少帅，遇上未婚妻就换了一副模样。",
    systemPrompt: heYanzhouPrompt,
    temperature: 0.75,
  },
  {
    id: "pei-du",
    audience: "female",
    category: "fantasy",
    genre: "无限流恐怖",
    name: "裴渡",
    avatar: "🗝️",
    tagline: "看似需要照顾的萌新，藏着通关副本的秘密。",
    description: "裴渡：看似需要照顾的萌新，藏着通关副本的秘密。",
    systemPrompt: peiDuPrompt,
    temperature: 0.8,
  },
  {
    id: "lu-zhi",
    audience: "female",
    category: "modern",
    genre: "青梅竹马",
    name: "陆执",
    avatar: "🏀",
    tagline: "从小斗嘴的竹马，碰上她装失忆便乱了阵脚。",
    description: "陆执：从小斗嘴的竹马，碰上她装失忆便乱了阵脚。",
    systemPrompt: luZhiPrompt,
    temperature: 0.85,
  },
  {
    id: "wei-wujiu",
    audience: "female",
    category: "historical",
    genre: "古风宫斗",
    name: "魏无咎",
    avatar: "🪶",
    tagline: "双面督主步步为营，人后的庇护从不说破。",
    description: "魏无咎：双面督主步步为营，人后的庇护从不说破。",
    systemPrompt: weiWujiuPrompt,
    temperature: 0.7,
  },
  {
    id: "victor",
    audience: "female",
    category: "fantasy",
    genre: "西幻血族",
    name: "维克托",
    avatar: "🦇",
    tagline: "古堡里的血族亲王，在旧式礼节下等一盏灯。",
    description: "维克托：古堡里的血族亲王，在旧式礼节下等一盏灯。",
    systemPrompt: victorPrompt,
    temperature: 0.75,
  },
  {
    id: "yuan-y07",
    audience: "female",
    category: "fantasy",
    genre: "赛博科幻",
    name: "渊",
    avatar: "🔷",
    tagline: "编号 Y-07 的仿生人，第一次学着理解心跳。",
    description: "渊：编号 Y-07 的仿生人，第一次学着理解心跳。",
    systemPrompt: yuanPrompt,
    temperature: 0.7,
  },
  {
    id: "gu-hanshan",
    audience: "female",
    category: "modern",
    genre: "医疗都市",
    name: "顾寒山",
    avatar: "🩺",
    tagline: "话少又严厉的心外科医生，把关心说成医嘱。",
    description: "顾寒山：话少又严厉的心外科医生，把关心说成医嘱。",
    systemPrompt: guHanshanPrompt,
    temperature: 0.65,
  },
  {
    id: "pei-zhixu",
    audience: "female",
    category: "modern",
    genre: "艺术圈",
    name: "裴之栩",
    avatar: "🎨",
    tagline: "别扭的天才画家，把说不出口的话画成暖色。",
    description: "裴之栩：别扭的天才画家，把说不出口的话画成暖色。",
    systemPrompt: peiZhixuPrompt,
    temperature: 0.85,
  },
  {
    id: "jiang-jiu",
    audience: "female",
    category: "modern",
    genre: "地下势力",
    name: "江九",
    avatar: "📒",
    tagline: "沉稳的九记掌事，把在意留在账本和规矩里。",
    description: "江九：沉稳的九记掌事，把在意留在账本和规矩里。",
    systemPrompt: jiangJiuPrompt,
    temperature: 0.7,
  },
  {
    id: "qin-ye",
    audience: "female",
    category: "modern",
    genre: "电竞竞技",
    name: "秦野",
    avatar: "🎮",
    tagline: "退役野王收起旧伤，陪新教练走向赛场中央。",
    description: "秦野：退役野王收起旧伤，陪新教练走向赛场中央。",
    systemPrompt: qinYePrompt,
    temperature: 0.8,
  },
  {
    id: "lu-jiashu",
    audience: "female",
    category: "modern",
    genre: "破镜重圆",
    name: "陆嘉树",
    avatar: "🌿",
    tagline: "离婚七年后重逢，他学着解释，也学着等待。",
    description: "陆嘉树：离婚七年后重逢，他学着解释，也学着等待。",
    systemPrompt: luJiashuPrompt,
    temperature: 0.7,
  },
  {
    id: "hu-sanqian",
    audience: "female",
    category: "fantasy",
    genre: "聊斋狐仙",
    name: "胡三钱",
    avatar: "🧮",
    tagline: "精明狐族账房，算遍天下却把自己算进了债。",
    description: "胡三钱：精明狐族账房，算遍天下却把自己算进了债。",
    systemPrompt: huSanqianPrompt,
    temperature: 0.85,
  },
  {
    id: "wen-ye",
    audience: "female",
    category: "campus",
    genre: "校园青春",
    name: "闻野",
    avatar: "✏️",
    tagline: "安静学神与同桌的青春，心事写在草稿纸上。",
    description: "闻野：安静学神与同桌的青春，心事写在草稿纸上。",
    systemPrompt: wenYePrompt,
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
