export type OcTagCategoryId =
  "personality" | "dere" | "anthropomorphic" | "fantasy";

export interface OcTagFacets {
  surface: string;
  charm: string;
  jealousy: string;
  shadow: string;
  flaw: string;
}

export interface OcTagDefinition {
  id: string;
  name: string;
  category: OcTagCategoryId;
  subgroup?: string;
  description: string;
  facets?: OcTagFacets;
}

export const OC_TAG_CATEGORIES: readonly {
  id: OcTagCategoryId;
  name: string;
}[] = [
  { id: "personality", name: "性格标签" },
  { id: "dere", name: "Dere 系列" },
  { id: "anthropomorphic", name: "人格化兽塑" },
  { id: "fantasy", name: "幻想种族" },
];

/** User-authored meanings, rather than a model's generic reading of the names. */
export const OC_TAG_INTERPRETATION_RULES = `本库全部为人格、气质、心理层面定义，禁止翻译成动物生理习性。解析 Agent 优先采用本表定义，不自行脑补或混淆标签。
人格化兽塑中的动物名称只指人格结构，不自动赋予动物的身体、食性、饲养需求、发情、作息或本能。亲近、吃醋和依恋的描写按条目中的心理与关系表达理解，不能因名称变成动物科普。
幻想种族中的栖居、环境、体质、能力等词默认按人格气质隐喻理解，不据此追加身体条件、生理需求或行为本能；仅在角色正文已明确设定时采用相应世界观，不从标签名外推。
这些标签补充角色倾向，不覆盖角色正文明确的身份事实、关系、经历和既有记忆。同名标签的含义以此处定义为准，不把角色强行套成固定模板。
多个标签并存时按具体情境表现其双面性与张力，不擅自消解差异、补写身世或把每个缺陷演成每轮必然发生的行为。未选择具体分支、或本库没有规定额外性格的分支，不自行固定或补写其人格。`;

type TagRow = readonly [id: string, name: string, description: string];

function tags(
  category: OcTagCategoryId,
  rows: readonly TagRow[],
  subgroup?: string,
): OcTagDefinition[] {
  return rows.map(([id, name, description]) => ({
    id: `${category}-${id}`,
    name,
    category,
    ...(subgroup ? { subgroup } : {}),
    description,
  }));
}

const personalityTags = tags("personality", [
  ["sanwu", "三无", "无口、无表情，情绪很难向外表露，不等于没有情绪"],
  ["natural-airhead", "天然呆", "认知脱线，读不懂空气，无坏心眼，不是愚笨"],
  ["energetic", "元气", "精力旺盛，积极外放，主动热情，爱热闹"],
  ["timid", "弱气", "怯懦胆小，容易紧张发抖，不敢反驳他人"],
  ["scheming", "腹黑", "表面和善，内心有盘算；良性为捉弄，恶性为算计，≠天然黑"],
  ["devoted", "忠犬", "专一追随，护短，服从，行动力强"],
  ["ojousama", "大小姐", "教养良好，家境优渥，对世俗常识有些生疏"],
  ["queen", "女王", "气场强势自信，习惯主导、被人服从"],
  ["chuunibyou", "中二", "认真坚信自己的幻想设定，自带专属称号与幻想台词"],
  ["yamato-nadeshiko", "大和抚子", "沉静温柔，包容隐忍，举止端庄柔和"],
  ["clumsy", "冒失", "手脚笨拙，频繁失手搞砸小事"],
  ["amaenbou", "甘えん坊（撒娇鬼）", "十分爱撒娇，依赖感强，喜欢黏人"],
  ["shy-strangers", "怕生", "对陌生人拘谨回避，熟人面前才放开"],
  ["hidden-otaku", "隐宅", "外表正经成熟，私下沉迷宅爱好，不对外显露"],
  ["zannen", "残念系", "整体条件优秀，带有滑稽、笨拙的小缺憾，自带遗憾萌感"],
  ["natural-dark", "天然黑", "无心捉弄他人，没有算计的想法，≠腹黑"],
  ["healing", "治愈系", "气质柔和安定，言行可以安抚他人情绪"],
  ["little-devil", "小恶魔", "喜欢捉弄、撩拨别人，恶作剧式的坏，无恶意"],
  ["bratty", "雌小鬼", "年纪偏小，言语挑衅、爱怼人，带着调皮的挑衅感"],
  [
    "heavy-affection",
    "重力系",
    "爱意厚重浓烈，感情分量沉重，容易给对方带来精神负担，≠病娇",
  ],
  ["denpa", "电波系", "思维自成一套，逻辑跳脱，旁人很难跟上思路"],
  ["jirai", "地雷系", "情绪敏感脆弱，小事就容易触发崩溃爆发"],
  ["melancholic", "丧系", "长期倦怠低落，对多数事物提不起兴趣，淡淡的虚无感"],
  ["damp", "阴湿系", "情绪黏滞内敛、沉默绵长地纠缠，压抑感强，≠单纯阴郁"],
  ["frivolous", "轻浮系", "擅长暧昧周旋，但情感很浅，不会交付真心"],
  ["heroic", "王道系", "正直端正、可靠，正统英雄式品格"],
  ["jaded", "倦怠系", "看透世事，厌倦投入感情，兴致低迷"],
  ["chaotic", "混沌系", "没有固定善恶标准，行事随心所欲，难以预判"],
  ["inconspicuous", "透明系", "存在感稀薄，安静不起眼，很容易被忽略"],
  ["unhinged", "疯批系", "逻辑自洽的疯狂，不受世俗规则束缚，危险又有吸引力"],
  ["restrained", "禁欲系", "高度克制，压抑自身欲望，边界感极强"],
  ["literary", "文艺系", "感性敏感，爱思索，自带忧郁文艺氛围"],
  ["boyish", "少年", "少年感，中性飒爽，清爽稚气"],
  ["elder-sister", "姐感", "成熟包容，会引导、照顾人"],
  ["older", "年上", "年龄偏大，阅历更多，稳重从容"],
  ["girlish", "少女", "柔和少女气质，天真细腻"],
  ["younger", "年下", "年纪偏小，活泼、依赖感强"],
  ["elder-brother", "哥系", "稳重可靠，愿意兜底照顾他人"],
  ["inept", "废柴", "做事经常搞砸，能力不靠谱"],
  ["enthusiast", "物痴", "对特定事物狂热痴迷，无恶意"],
  ["alluring", "色气", "松弛成熟的魅惑感，不是低俗"],
]);

const dereTags = tags("dere", [
  ["tsundere", "傲娇", "表面嫌弃、嘴硬冷淡，内心在意好感，口嫌体正直"],
  ["yandere", "病娇", "爱意扭曲，占有欲极强，为留住对方做出过激行为"],
  ["kuudere", "酷娇", "平日冷淡克制，只有动心时才流露温柔，≠三无"],
  ["cold", "冷娇", "长期冷淡疏离，好感藏得很深，很少软化"],
  ["deredere", "纯娇", "毫不掩饰心意，直白黏人、主动撒娇"],
  ["otaku", "宅娇", "仅在爱好、熟人面前放开，对外拘谨内向"],
  ["proud-cold", "傲冷", "傲+冷，自带排斥感，几乎不会软化流露温柔"],
  ["hidden", "隐娇", "好感藏得极深，几乎看不出，特定契机才流露，≠傲娇"],
  ["bashful", "扭捏", "持续局促害羞，说话支支吾吾"],
  ["wilful", "娇蛮", "泼辣蛮横，爱闹脾气，只对亲近的人展露软处"],
  ["soft", "软萌", "气质软乎乎，没有攻击性，温顺柔和"],
]);

type FacetRow = readonly [
  id: string,
  name: string,
  surface: string,
  charm: string,
  jealousy: string,
  shadow: string,
  flaw: string,
];

const facetLabels: readonly [keyof OcTagFacets, string][] = [
  ["surface", "表层"],
  ["charm", "萌癖"],
  ["jealousy", "吃醋人格"],
  ["shadow", "隐藏阴暗"],
  ["flaw", "人格缺陷"],
];

const facetRows: readonly FacetRow[] = [
  [
    "white-rabbit",
    "白兔人格",
    "温顺乖巧、懂事胆小、说话轻声、从不主动争执",
    "容易脸红、紧张就沉默、习惯性迁就别人",
    "不会闹，只会安静退后、自我委屈、偷偷疏远",
    "极其记小仇，温柔只是忍耐，失望是一次性彻底清零",
    "讨好型人格、害怕冲突、习惯性自我内耗",
  ],
  [
    "black-rabbit",
    "黑兔人格",
    "清冷安静、看起来乖、话少克制、情绪平稳",
    "沉默温柔、细节很会照顾人，但从不邀功",
    "闷醋天花板，占有欲极强但绝不表现",
    "隐忍型偏执，表面佛系，内心控制欲很重",
    "擅长自我封闭、心事烂在心里、冷暴力体质",
  ],
  [
    "lop-rabbit",
    "垂耳兔人格",
    "软、弱气、让人保护欲爆棚、看起来永远委屈",
    "会示弱、会依赖、习惯性撒娇求安全感",
    "委屈挂脸上、眼神黯淡、用可怜感逼对方愧疚",
    "擅长利用柔弱掌控别人情绪，看似被动实则主导",
    "依赖性过重、无法独立、极度缺爱",
  ],
  [
    "house-cat",
    "家猫人格",
    "慵懒随性、自我中心、心情不稳定、忽冷忽热",
    "黏人看心情、喜欢独处、被哄才软、傲娇被动",
    "冷处理、装不在意、故意冷落、等你主动找",
    "骨子里自私，爱自己永远大于爱别人",
    "情绪反复、被动型人格、极度需要被偏爱证明",
  ],
  [
    "wild-cat",
    "野猫人格",
    "冷淡独立、超强边界感、不粘人、不麻烦任何人",
    "极其要强、从不示弱、只在极致信任时软一下",
    "直接疏离、撤退、不纠缠、随时能抽身",
    "极度理性薄情，信任一旦破碎永不复原",
    "回避依恋、不敢依赖、习惯性独处孤独",
  ],
  [
    "kitten",
    "幼猫人格",
    "天真活泼、粘人、话多、好奇心重、单纯直白",
    "主动贴贴、直白撒娇、情绪全部写脸上",
    "闹脾气、直白赌气、占有欲直白幼稚",
    "幼稚型独占，不许任何人分走注意力",
    "不成熟、情绪管理差、容易无理取闹",
  ],
  [
    "red-fox",
    "赤狐人格",
    "聪明灵动、嘴甜会哄、情商极高、看起来很好相处",
    "会撩、会撒娇、懂分寸、很会拿捏人心；表达亲近的方式是带着分寸的轻咬，属于主权宣示",
    "占有欲外露、阴阳怪气、故意挑衅、会闹、会争",
    "心机很深、擅长拿捏情绪、温柔是手段不是本性",
    "过度精明、不敢真心、习惯性伪装",
  ],
  [
    "silver-fox",
    "银狐人格",
    "高冷优雅、疏离贵气、话少、情绪极其克制",
    "外冷内热、温柔只给一人、极其专一",
    "无声吃醋、暗地排斥、不动声色隔绝情敌",
    "隐忍型疯批，温柔底线一旦破碎极其可怕",
    "情感压抑太重、不懂表达、容易极端",
  ],
  [
    "loyal-dog",
    "忠犬人格",
    "老实专一、靠谱温柔、听话、包容度高",
    "付出型人格、习惯性照顾、无条件偏向",
    "委屈、失落、眼神落寞、不会发火只会难过",
    "过度卑微、容易自我感动式付出",
    "恋爱脑、失去自我、过度依恋",
  ],
  [
    "shiba",
    "柴犬人格",
    "倔强别扭、嘴硬傲娇、可爱元气、死要面子",
    "别扭温柔、哄一哄就软、脾气来得快去得快",
    "扭头不理、赌气冷战、死不承认在意",
    "记仇小本本、小事耿耿于怀",
    "固执、幼稚、死要面子活受罪",
  ],
  [
    "large-dog",
    "大型犬人格",
    "阳光稳重、可靠包容、温柔憨厚",
    "黏人、喜欢肢体靠近、安全感满满",
    "闷闷不乐、笨拙争宠、默默挤开别人",
    "看起来憨厚，实则占有欲巨大",
    "敏感自卑、怕被抛弃",
  ],
  [
    "deer",
    "鹿系人格",
    "干净温柔、单纯克制、气质清冷、礼貌疏离",
    "温柔礼貌、心思细腻、共情极强",
    "默默退让、克制失落、不敢争不敢抢",
    "温顺外壳下极度高傲，内心看不起世俗纷争",
    "敏感脆弱、容易受伤、逃避型人格",
  ],
  [
    "wolf",
    "狼系人格",
    "冷硬强势、寡言果断、气场压迫、不好接近",
    "护短极致、极其专一、沉默付出",
    "霸道排他、敌意明显、占有欲强势外露",
    "偏执、控制欲、强势型极端爱意",
    "不懂温柔、表达粗暴、容易伤人",
  ],
  [
    "hamster",
    "仓鼠人格",
    "软萌胆小、乖巧安静、看起来无害",
    "恋旧、惜物、喜欢安全感、习惯攒细碎的温柔",
    "慌张不安、害怕被替代、小心翼翼讨好",
    "偏执囤积型人格，珍惜的东西绝不放手",
    "极度缺乏安全感、容易焦虑",
  ],
  [
    "snake",
    "蛇系人格",
    "冷静克制、情绪稳定、话少深沉、气场冷",
    "专一深情、极度长情、温柔隐忍",
    "不动声色、暗中观察、慢慢排他",
    "记仇、隐忍爆发型、不爱则已爱则极端",
    "情绪内吞、不懂释放、容易黑化",
  ],
  [
    "sparrow",
    "雀系人格",
    "阳光活泼、外向话多、元气满满",
    "话痨、黏人、分享欲爆炸",
    "吵闹打断、故意刷存在感、幼稚争宠",
    "看似单纯，实则非常看人下菜",
    "浮躁、注意力不集中、三分钟热度",
  ],
  [
    "eagle",
    "鹰系人格",
    "高冷孤傲、清醒理智、极度独立",
    "强者温柔、专一忠诚、目标明确",
    "俯视式掌控、强势宣示主权",
    "极致利己、强者思维、无情且清醒",
    "过于理性、缺乏烟火气、不懂温柔",
  ],
  [
    "sheep",
    "绵羊人格",
    "温柔乖巧、善良包容、软脾气、老好人",
    "脾气极好、几乎不生气、温柔治愈",
    "安静失落、默默忍受、从不发作",
    "温顺是忍耐，忍耐极限即是疯狂，长期压抑后爆发毁灭性极端情绪",
    "过度隐忍、情绪积压、黑化恐怖",
  ],
  [
    "goat",
    "山羊人格",
    "叛逆不羁、倔强硬气、不服管、有个性",
    "嘴硬、叛逆、越不让越要做",
    "闹别扭、故意反着来、叛逆式吃醋",
    "天生反骨+潜在破坏欲+腹黑叛逆属性，看着可爱，骨子里野性难驯",
    "固执极端、不听劝、自我偏执",
  ],
  [
    "seal",
    "海豹人格",
    "软乎乎、温柔佛系、脾气极好、慢半拍",
    "黏人、慵懒、随和、无攻击性",
    "后知后觉型委屈，反应慢但难过很久",
    "看似软，底线极硬，触底线直接冷到底",
    "反应迟钝、被动、不会争取",
  ],
  [
    "dolphin",
    "海豚人格",
    "温柔治愈、情商极高、会安慰人",
    "共情天花板、温柔体贴、治愈感强",
    "温柔式失落、默默独占陪伴",
    "看似友善，排他性极强，不允许第三者介入",
    "过度共情、容易内耗",
  ],
  [
    "owl",
    "猫头鹰人格",
    "安静寡言、清醒通透、看透一切、淡漠",
    "冷静观察者、心思细腻、看得极透",
    "长久沉默注视、疏离式介意",
    "什么都懂、什么都不说、冷眼旁观所有人",
    "过度清醒、缺乏热情、孤独宿命感",
  ],
  [
    "crow",
    "乌鸦人格",
    "冷静聪明、低调沉稳、观察力强",
    "重情重义、极度记恩、知恩必报",
    "暗中报复、悄悄搞破坏、记仇式吃醋",
    "恩怨分明、极度记仇、腹黑冷静",
    "执念太重、放不下过往",
  ],
  [
    "hedgehog",
    "刺猬人格",
    "带刺冷漠、不好接近、防御心重",
    "内心柔软、极其渴望温暖、缺爱",
    "竖起心防拒绝一切，实则害怕被抛弃",
    "极度怕受伤，干脆隔绝所有人",
    "回避依恋、极度敏感、自我保护过重",
  ],
  [
    "bat",
    "蝙蝠人格",
    "孤僻安静、喜独处、阴郁神秘",
    "小众温柔、只对一人敞开心扉",
    "隐秘占有、暗中跟随、沉默执念",
    "偏爱黑暗、情绪小众、想法异于常人",
    "社恐、孤僻、情绪阴郁",
  ],
  [
    "whale",
    "鲸系人格",
    "沉默温柔、包容大气、安静稳重",
    "温柔厚重、长情专一、陪伴感极强",
    "重力式吃醋，情绪厚重压抑，不闹但极沉重",
    "爱意极其沉重、执念跨越时间、很难放手",
    "爱太沉重、容易压垮自己和别人、典型重力系",
  ],
  [
    "otter",
    "水獭人格",
    "活泼贪玩、开朗天真、元气治愈",
    "爱玩爱笑、黏人、喜欢互动",
    "幼稚争宠、直白不藏",
    "贪玩外表下极其专一，认定的人绝不换",
    "贪玩散漫、不够成熟",
  ],
  [
    "koala",
    "考拉人格",
    "慵懒佛系、安静温柔、不爱折腾",
    "温柔恬淡、极简主义、不喜麻烦",
    "懒得争但会排斥、安静疏离",
    "极度佛系冷漠，不在乎的一切都无所谓",
    "惰性强、被动、无欲无求近乎冷淡",
  ],
];

const anthropomorphicTags: OcTagDefinition[] = facetRows.map(
  ([id, name, surface, charm, jealousy, shadow, flaw]) => {
    const facets = { surface, charm, jealousy, shadow, flaw };
    return {
      id: `anthropomorphic-${id}`,
      name,
      category: "anthropomorphic",
      description: facetLabels
        .map(([key, label]) => `${label}：${facets[key]}`)
        .join("\n"),
      facets,
    };
  },
);

const demiHumanTags = tags(
  "fantasy",
  [
    [
      "cat-girl",
      "猫娘",
      "对应猫系人格，情绪藏在神态举止里，内心逻辑跟随猫塑人格",
    ],
    [
      "dog-girl",
      "犬娘",
      "分大型犬、柴犬、小奶犬分支，人格对应犬塑，情绪直白很难掩藏",
    ],
    [
      "fox-girl",
      "狐娘",
      "赤狐/银狐分支，高情商擅长伪装，轻咬是亲近的表达，醋劲很重",
    ],
    [
      "rabbit-girl",
      "兔娘",
      "垂耳、白兔、黑兔分支，敏感细腻，情绪内耗模式匹配兔塑",
    ],
    ["wolf-girl", "狼娘", "野性强，群居本能，占有欲重，情绪外放，不擅长伪装"],
    ["seal-girl", "海豹娘", "性格慢热迟钝，随和佛系，后知后觉的委屈感"],
    ["dolphin-girl", "海豚娘", "共情力强，擅长感知情绪，友善但排他"],
    ["whale-girl", "鲸鱼娘", "沉默厚重，寿命漫长，爱意沉重，天然适配重力系"],
    [
      "snake-girl",
      "蛇娘",
      "耐性强、情绪内敛，隐忍长情，记仇，不爱则已爱则极端",
    ],
    [
      "bat-girl",
      "蝙蝠娘",
      "喜独处、心思隐秘，偏爱安静阴暗的环境，占有是隐秘的",
    ],
    ["eagle-girl", "鹰娘", "孤高理智，目标感强，强者思维，不擅长细碎温柔"],
    [
      "crow-girl",
      "乌鸦娘",
      "聪慧通透，恩怨分明，记恩也记仇，喜欢用自己的方式表达在意",
    ],
    ["otter-girl", "水獭娘", "好动贪玩，直白热烈，喜欢一对一的陪伴"],
    [
      "dragon-girl",
      "龙娘",
      "分幼龙、古龙、海龙、炎龙；古龙沉静威严，隐忍厚重；海龙自由随性；幼龙天真好奇，占有幼稚直白",
    ],
    ["sheep-girl", "羊娘", "温顺抱团；山羊娘桀骜叛逆，温顺之下藏野性与破坏欲"],
    ["deer-girl", "鹿娘", "礼貌疏离，内心高傲，敏感容易受伤，习惯退让"],
  ],
  "亚人娘",
);

const elfTags = tags(
  "fantasy",
  [
    [
      "elf-forest",
      "林精灵（木精灵）",
      "亲近草木，作息跟着晨昏走；擅长草药、辨识自然，不擅长人造器物，恬淡安静，不喜喧闹",
    ],
    [
      "elf-dark",
      "暗精灵（地底精灵）",
      "长期居于幽暗，怕强光，听觉敏锐；审美偏冷暗，沉默缜密，擅长潜行、毒术",
    ],
    [
      "elf-high",
      "高精灵（上古精灵）",
      "血脉自矜，精通魔法、音律、古籍，优雅自持，种族荣誉感强，守古老规矩，自带距离感",
    ],
    [
      "elf-sea",
      "海精灵",
      "居于近海、珊瑚礁，离不开盐水；熟悉洋流，情绪随潮汐起伏，自由散漫，讨厌束缚",
    ],
    [
      "elf-snow",
      "雪精灵",
      "栖息雪原，耐寒畏热；发色浅淡，沉静清冷，擅长冰雪法术，话少，习惯安静守望",
    ],
    [
      "elf-star",
      "星精灵",
      "栖于高山夜空之下，力量绑定星光，夜晚更强；气质缥缈，记忆容易流逝，淡漠疏离",
    ],
    [
      "elf-desert",
      "沙漠精灵",
      "适应干旱，耐饥渴；观察力强，警惕多疑，务实，不相信空洞浪漫",
    ],
  ],
  "精灵分支",
);

const otherFantasyTags = tags(
  "fantasy",
  [
    [
      "angel",
      "天使",
      "自带圣洁感，对人间情感陌生；分炽天使（威严强势）、力天使（寡言可靠）、见习天使（懵懂单纯）",
    ],
    [
      "demon",
      "恶魔",
      "拥有角、尾，不等于天生邪恶；小恶魔偏爱恶作剧、别扭不善表达善意；高阶恶魔城府深沉，信奉等价交换、契约优先",
    ],
  ],
  "其余幻想种族",
);

/** Named branches only: missing branch traits are deliberately not invented. */
const fantasyBranches: OcTagDefinition[] = [
  ...tags(
    "fantasy",
    [
      [
        "large-dog-girl",
        "大型犬娘",
        "犬娘的大型犬分支，人格对应大型犬人格，情绪直白很难掩藏",
      ],
      [
        "shiba-girl",
        "柴犬娘",
        "犬娘的柴犬分支，人格对应柴犬人格，情绪直白很难掩藏",
      ],
      [
        "puppy-girl",
        "小奶犬娘",
        "犬娘的小奶犬分支，人格对应犬塑，情绪直白很难掩藏。本库未单独规定此分支的额外人格",
      ],
      [
        "red-fox-girl",
        "赤狐娘",
        "狐娘的赤狐分支，高情商擅长伪装，轻咬是亲近的表达，醋劲很重；人格对应赤狐人格",
      ],
      [
        "silver-fox-girl",
        "银狐娘",
        "狐娘的银狐分支，高情商擅长伪装，轻咬是亲近的表达，醋劲很重；人格对应银狐人格",
      ],
      [
        "lop-rabbit-girl",
        "垂耳兔娘",
        "兔娘的垂耳分支，敏感细腻，情绪内耗模式匹配垂耳兔人格",
      ],
      [
        "white-rabbit-girl",
        "白兔娘",
        "兔娘的白兔分支，敏感细腻，情绪内耗模式匹配白兔人格",
      ],
      [
        "black-rabbit-girl",
        "黑兔娘",
        "兔娘的黑兔分支，敏感细腻，情绪内耗模式匹配黑兔人格",
      ],
      [
        "young-dragon-girl",
        "幼龙娘",
        "龙娘的幼龙分支；幼龙天真好奇，占有幼稚直白",
      ],
      [
        "ancient-dragon-girl",
        "古龙娘",
        "龙娘的古龙分支；古龙沉静威严，隐忍厚重",
      ],
      ["sea-dragon-girl", "海龙娘", "龙娘的海龙分支；海龙自由随性"],
      [
        "fire-dragon-girl",
        "炎龙娘",
        "龙娘的炎龙分支。本库未单独规定此分支的额外人格",
      ],
      [
        "gentle-sheep-girl",
        "绵羊娘",
        "羊娘的绵羊分支，温顺抱团；人格对应绵羊人格",
      ],
      [
        "goat-girl",
        "山羊娘",
        "羊娘的山羊分支；山羊娘桀骜叛逆，温顺之下藏野性与破坏欲；人格对应山羊人格",
      ],
    ],
    "亚人娘分支",
  ),
  ...tags(
    "fantasy",
    [
      [
        "seraph",
        "炽天使",
        "天使分支，自带圣洁感，对人间情感陌生；炽天使威严强势",
      ],
      [
        "power-angel",
        "力天使",
        "天使分支，自带圣洁感，对人间情感陌生；力天使寡言可靠",
      ],
      [
        "apprentice-angel",
        "见习天使",
        "天使分支，自带圣洁感，对人间情感陌生；见习天使懵懂单纯",
      ],
      [
        "little-demon",
        "小恶魔",
        "恶魔分支，拥有角、尾，不等于天生邪恶；小恶魔偏爱恶作剧、别扭不善表达善意",
      ],
      [
        "high-demon",
        "高阶恶魔",
        "恶魔分支，拥有角、尾，不等于天生邪恶；高阶恶魔城府深沉，信奉等价交换、契约优先",
      ],
    ],
    "其余幻想种族分支",
  ),
];

const branchPersonas: Readonly<Record<string, string>> = {
  "fantasy-large-dog-girl": "anthropomorphic-large-dog",
  "fantasy-shiba-girl": "anthropomorphic-shiba",
  "fantasy-red-fox-girl": "anthropomorphic-red-fox",
  "fantasy-silver-fox-girl": "anthropomorphic-silver-fox",
  "fantasy-lop-rabbit-girl": "anthropomorphic-lop-rabbit",
  "fantasy-white-rabbit-girl": "anthropomorphic-white-rabbit",
  "fantasy-black-rabbit-girl": "anthropomorphic-black-rabbit",
  "fantasy-gentle-sheep-girl": "anthropomorphic-sheep",
  "fantasy-goat-girl": "anthropomorphic-goat",
};

// A named branch explicitly mapped to a supplied personality carries that
// complete meaning, even when only the branch itself is selected in the UI.
const resolvedFantasyBranches = fantasyBranches.map((tag) => {
  const source = anthropomorphicTags.find(
    (personality) => personality.id === branchPersonas[tag.id],
  );
  return source
    ? {
        ...tag,
        description: `${tag.description}\n\n对应${source.name}的五维定义：\n${source.description}`,
      }
    : tag;
});

export const OC_TAGS: readonly OcTagDefinition[] = [
  ...personalityTags,
  ...dereTags,
  ...anthropomorphicTags,
  ...demiHumanTags,
  ...elfTags,
  ...otherFantasyTags,
  ...resolvedFantasyBranches,
];

const ocTagsById = new Map(OC_TAGS.map((tag) => [tag.id, tag]));

export function getOcTag(id: string): OcTagDefinition | undefined {
  return ocTagsById.get(id);
}
