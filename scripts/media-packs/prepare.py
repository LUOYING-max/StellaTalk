#!/usr/bin/env python3
"""Prepare reproducible imagegen CLI inputs without making network requests.

Generated art belongs in output/imagegen/media-packs/<character>/images/*.png
and <character>/stickers-single/*.png under the active curated policy.
Legacy sheet preparation remains available only without that policy.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "output/imagegen/media-packs"
REFS = ROOT / ".cache/petdex-import/character-references"
USER_REFS = Path(os.environ.get("STELLA_USER_REFS", REFS / "user"))
ADDITIONAL_REFS = Path(os.environ.get("STELLA_ADDITIONAL_REFS", REFS / "additional"))
NEW_REFERENCES = {
    "11-maple-witch.png": "b26a07e48429934dc2f2b2ecac2a5182.png",
    "12-neon-chime.png": "48cee916b791406092ae1f8e51384069.png",
    "13-violet-aria.png": "b143fa9e1c0103c179e559c1f4990f15.png",
    "14-midnight-paw.png": "cbfefa2a0c7a71b417a88bd632864356.png",
}

CHARACTERS = [
    ("dusk-star", "暮星", "01-dusk-star.png", "long softly wavy dusty rose / ash-pink hair, rose eyes, copper-gold star hair and collar ornaments, black off-shoulder capelet, white puff-sleeve blouse, black pleated short skirt with hanging stars, black ankle boots; no animal ears, horns, wings, halo or tail"),
    ("tide-maid", "蓝汐", "02-tide-maid.png", "long wavy deep-blue to pale-blue ombre hair, blue eyes, curved ahoge, white ruffled maid headband and blue bows, navy-white maid dress, white whale-motif apron and white back bow, white thigh-highs, blue strap shoes, one attached blue whale tail; never moon cape, cat ears, dragon horns or dragon wings"),
    ("crystal-cat", "紫晶", "03-crystal-cat.png", "long wavy pale-lilac hair, purple eyes, cat ears and one cat tail, blue-violet crystalline star hair ornaments, silver-white and purple crystal-layered dress, black belt and sleeve bands, purple-white ankle boots; no whale tail, horns or halo"),
    ("frost-dragon", "霜珑", "04-frost-dragon.png", "long wavy silver-white hair, pale violet eyes, paired curved dragon horns, pointed ears, white-silver floral bow ornaments, white high-neck long dress, pale-lilac dragon wings, one white scaled dragon tail; keep original dragon anatomy, no whale tail or cat ears"),
    ("crimson-moon", "绯月", "05-crimson-moon.png", "golden-blonde long curled twin-tails, bright blue eyes, pointed ears, black hair bows with tiny bat-wing ornaments, small black-gold crescent crown, burgundy standing collar, asymmetric black-gold layered dress with burgundy lining, dark stockings, black shoes; bat shapes are hair ornaments, no body wings, tail or fangs"),
    ("snowbell", "雪铃", "06-snowbell.png", "very long ice-blue / silver wavy hair, pale-blue eyes, white frilled headband and navy bows, short navy crescent-moon capelet, white blouse, fitted navy waistcoat with silver buttons/chains, pale layered short skirt, white thigh-highs, navy shoes; no whale apron or tail, no ears, horns, wings or halo"),
    ("silver-cross", "银祈", "07-silver-cross.jpg", "very long silver hair with pale-lilac tint, pale lavender eyes, floating horizontal black cross halo, black X hair clips, black high-neck sleeveless cropped top and white crossed insignia, oversized black-white off-shoulder bomber jacket, belted black pleated skirt and silver buckles, asymmetric dark stocking, chunky black-white high-top boots; no wings, animal ears, horns or tail"),
    ("jade-rose", "青蔷", "08-jade-rose.jpg", "very long silver-white hair, jade-green eyes, black rose ornament and dark-green ribbons, black choker and silver pendant, fitted black-white cropped bodice, oversized off-shoulder black-white jacket with floral/lace trim, black belted short skirt with white side bow, silver chains, black platform lace-up boots with white panels; no halo, animal ears, horns, wings or tail"),
    ("amber-bloom", "琥珀", "09-amber-bloom.jpg", "very long warm copper-orange curls, muted amber/olive eyes, orange flower hair ornament and dark ribbons, cream ruffled collar and black neck bow, cream floral-lace layered dress and voluminous sleeves, black corset-like waist sash and warm metal buttons, dark side bows, one dark thigh-high and one cream stocking, cream-black strap shoes with orange flowers; no halo, ears, horns, wings or tail"),
    ("ruby-hood", "赤璃", "10-ruby-hood.jpg", "long softly wavy dark-brown hair with warm muted tips, red eyes, small round face hair clip and red hanging accent, black high-neck sleeveless zip-front outfit and belt, short red pleated skirt, oversized red hooded bomber jacket with black-white abstract panels, full dark tights, chunky red-black high-top sneakers; hood stays behind hair, no halo, ears, horns, wings or tail"),
    ("maple-witch", "枫绒", "11-maple-witch.png", "long orange hair, amber eyes, orange furry fox ears and fluffy orange white-tipped tails matching the reference exactly, oversized red witch-style festive hat with white pompom and floral gold ornaments, white-red-gold layered dress and floral heels; preserve original fox anatomy and ornaments, no wings or halo"),
    ("neon-chime", "霓音", "12-neon-chime.png", "purple high ponytail fading to cyan at the tips, purple eyes, cyan ring hair ornament, white-purple iridescent futuristic tech dress with fitted cropped panel, translucent sleeves, small game devices, asymmetric purple-white socks and futuristic sneakers; no animal ears, tail, wings, horns or halo"),
    ("violet-aria", "绮梦", "13-violet-aria.png", "long ash-beige brown wavy hair, mauve eyes, purple ribbons and gold floral hair ornaments, cream-purple-gold layered long gown and elegant heels; no animal ears, tail, wings, horns or halo"),
    ("midnight-paw", "夜绒", "14-midnight-paw.png", "very long near-black dark-purple hair, pale mauve eyes, black triangular furry ears and one large black white-tipped fluffy tail exactly as reference, black-white gothic maid dress with delicate lace, black Z hair clips and dark brooches, lace boots; preserve reference anatomy without adding horns, wings or halo"),
]

# Ten categories, seven distinct scenarios each. Each scene is an independent
# illustration request, never an enlargement or crop of a contact sheet.
SCENE_GROUPS = [
    ("出行", [
        ("train-night", "雨夜候车", "waiting safely behind the tactile line on a rain-wet seaside railway platform at night, approaching train headlights, three-quarter full-body portrait", ["车站", "下雨", "夜晚", "等车"]),
        ("train-window", "夜车窗边", "sitting by a commuter-train window at night, chin on hand, city river lights streaking outside and soft reflection in glass", ["火车", "夜景", "窗边", "想你"]),
        ("train-dawn", "晨光小憩", "napping peacefully on a train seat by the window in pale sunrise, soft city skyline beyond the river, arms hugging a small plain cushion", ["火车", "早晨", "睡觉", "困了"]),
        ("taxi-rain", "雨中归途", "sitting in the rear seat of a taxi, looking through a rain-streaked side window at colorful evening traffic bokeh", ["出租车", "下雨", "回家", "夜晚"]),
        ("bus-sunset", "落日巴士", "riding an almost empty bus at sunset, golden light crossing her face and distant residential streets through the window", ["公交", "落日", "下班", "回家"]),
        ("station-goodbye", "站台告别", "turning back for a gentle small wave on a quiet daylight railway platform, travel bag beside her, train softly blurred behind", ["再见", "旅行", "车站", "告别"]),
        ("bridge-walk", "清晨过桥", "walking across a pedestrian river bridge in clear morning air, breeze lifting hair slightly, safe path and distant skyline", ["早晨", "散步", "桥", "出门"]),
    ]),
    ("居家", [
        ("home-welcome", "欢迎回家", "standing in a cozy apartment doorway, welcoming the viewer with a gentle smile, warm amber interior light", ["回家", "欢迎", "陪伴"]),
        ("sofa-blanket", "沙发放空", "curled comfortably on a sofa beneath a soft blanket, quiet evening apartment, relaxed face, mug on side table", ["休息", "沙发", "放松", "陪你"]),
        ("window-rain", "听雨时光", "sitting in a window nook watching raindrops fall outside, cozy home, hands around a warm cup, quiet reflective mood", ["下雨", "窗边", "安静", "想你"]),
        ("room-reading", "床边阅读", "reading a book in an armchair beside a bedside lamp, neatly made bed in background, restful evening atmosphere", ["读书", "晚上", "房间", "安静"]),
        ("watering-plants", "给绿植浇水", "watering small balcony plants in morning light, soft green leaves and a small watering can, cheerful everyday moment", ["植物", "早晨", "阳台", "日常"]),
        ("tidy-room", "整理房间", "folding a small stack of clean clothes on a tidy home table, sunlit domestic interior, satisfied peaceful smile", ["打扫", "整理", "家务", "日常"]),
        ("home-movie", "一起看电影", "sitting on a sofa holding popcorn, watching a movie with soft television light, empty seat beside her invites company", ["电影", "周末", "陪伴", "休闲"]),
    ]),
    ("美食", [
        ("breakfast", "早餐做好了", "presenting a wholesome breakfast of toast, eggs and milk at a bright kitchen table, warm inviting smile", ["早餐", "早安", "吃饭"]),
        ("cafe-coffee", "午后咖啡", "sitting beside a cafe window holding a latte, delicate steam and sunlit wood table, close three-quarter composition", ["咖啡", "下午", "咖啡馆", "休息"]),
        ("bubble-tea", "奶茶时间", "holding a sealed bubble-tea cup with both hands on a calm pedestrian street, playful pleased expression", ["奶茶", "好喝", "逛街"]),
        ("baking", "烤箱里的幸福", "baking small cookies in a tidy kitchen, flour on the countertop but clean character costume, warm oven glow", ["烘焙", "饼干", "做饭", "甜点"]),
        ("noodle-dinner", "热乎乎的晚餐", "sitting at a small dining table with a steaming bowl of noodles, cozy evening light, smiling before first bite", ["晚饭", "面条", "吃饭", "饿了"]),
        ("picnic", "草地野餐", "sitting modestly on a picnic blanket in a park beside a basket of fruit and sandwiches, bright spring light", ["野餐", "周末", "公园", "午饭"]),
        ("hot-chocolate", "暖暖热可可", "holding a mug of hot chocolate by a cafe window with snow outside, soft scarf over original costume, comforting expression", ["热可可", "冬天", "温暖", "喝水"]),
    ]),
    ("学习工作", [
        ("desk-study", "认真学习", "studying at a tidy desk with an open notebook and pencil, daylight through curtains, focused but gentle face", ["学习", "笔记", "专注", "加油"]),
        ("laptop-work", "工作中的我", "working on a laptop at a clean desk, warm desk lamp, water glass nearby, focused expression, screen has no readable text", ["工作", "打工", "电脑", "忙碌"]),
        ("library", "图书馆午后", "choosing a book in a quiet library aisle, soft window light, one hand resting on a book spine", ["图书馆", "读书", "学习"]),
        ("study-break", "课间伸懒腰", "taking a gentle arms-up stretch beside a study desk, closed notebooks, cheerful refreshed smile, modest natural pose", ["休息", "学习", "伸懒腰", "累了"]),
        ("notes-plan", "忙里偷闲摸个鱼", "taking a playful short break at an office desk, laptop in background, hiding a small phone below desk level with a knowing mischievous smile, no legible screen text", ["摸鱼", "偷懒", "工作", "休息", "上班"]),
        ("late-work", "夜深还在努力", "finishing work at a desk late at night, quiet blue room with warm lamp, slightly tired eyes but determined small smile", ["加班", "晚上", "辛苦了", "工作"]),
        ("finished-task", "终于完成啦", "sitting at a desk closing a notebook with relieved smile, sunset light, small celebratory fist near chest", ["完成", "成功", "开心", "下班"]),
    ]),
    ("城市漫游", [
        ("riverside-night", "月下河岸", "walking along a lamplit old European-style riverside promenade at night, wet cobblestones, stars and moon, rear three-quarter view", ["夜晚", "散步", "月亮", "河边"]),
        ("bookshop", "转角书店", "browsing a cozy independent bookshop, warm shelves and soft afternoon sun, reading a small book beside display", ["书店", "逛街", "读书"]),
        ("flower-shop", "路过花店", "pausing outside a small flower shop holding one wrapped flower, pastel bouquets in background, tender smile", ["花店", "花", "约会", "喜欢"]),
        ("street-rain", "一把伞的雨天", "walking along a rain-wet residential street holding a clear umbrella, silver raindrops, warm window lights, medium-full portrait", ["雨天", "雨伞", "散步", "出门"]),
        ("city-rooftop", "天台看晚霞", "standing safely behind a high rooftop railing watching sunset across city roofs, quiet breeze and glowing clouds", ["晚霞", "城市", "放松", "风景"]),
        ("convenience-store", "深夜便利店", "standing outside a warmly lit convenience store at night holding a small plain paper bag, neon reflected on pavement, no brands", ["夜宵", "便利店", "夜晚", "日常"]),
        ("market-morning", "早市小逛", "browsing a cheerful outdoor morning market with fresh fruit stalls, cloth shopping bag, lively yet softly blurred background", ["买菜", "集市", "早晨", "逛街"]),
    ]),
    ("自然季节", [
        ("sakura", "樱花微风", "standing under blooming cherry trees with a few petals drifting, clear spring sky, soft close three-quarter portrait", ["春天", "樱花", "散步", "浪漫"]),
        ("summer-beach", "海边听风", "walking on a calm seaside promenade above the sandy beach at sunset in original costume, ocean breeze and pastel sky", ["夏天", "海边", "旅行", "落日"]),
        ("autumn-leaves", "秋叶小径", "walking along a golden autumn park path, holding one fallen maple leaf, warm afternoon light", ["秋天", "枫叶", "公园", "散步"]),
        ("winter-snow", "初雪来信", "standing in gentle falling snow on a quiet town street, soft scarf over original costume, looking at a snowflake on gloved palm", ["冬天", "下雪", "温暖"]),
        ("forest-stream", "林间溪水", "resting on a safe stone bench beside a forest stream, sunlight filtered through leaves, calm full-body composition", ["森林", "溪水", "自然", "放松"]),
        ("hill-stars", "山丘观星", "sitting on a grassy hill beneath a clear starry sky with a blanket around shoulders, distant safe town lights, peaceful wide view", ["星空", "夜晚", "许愿", "陪伴"]),
        ("garden-sun", "花园里的晴天", "standing in a bright botanical garden among flowers, touching a leaf lightly, clear sunlight and gentle bokeh", ["花园", "晴天", "花", "开心"]),
    ]),
    ("休闲爱好", [
        ("headphones", "分享一首歌", "listening to music with simple over-ear headphones in a cozy room, eyes softly closed, subtle smile", ["音乐", "听歌", "分享", "放松"]),
        ("camera-walk", "记录小风景", "holding a compact unbranded camera on a city walk, looking back happily, afternoon architecture in soft focus", ["拍照", "旅行", "记录", "风景"]),
        ("painting", "画一点心情", "painting a small watercolor landscape at a bright art table, brushes in a jar, focused delicate face", ["画画", "艺术", "创作", "心情"]),
        ("game-night", "今晚玩游戏", "sitting comfortably on a sofa holding a small game controller, colorful screen glow, playful concentration, no game logos", ["游戏", "周末", "娱乐", "陪你"]),
        ("puzzle", "公园慢跑", "enjoying a light jog on a safe riverside park path, modest comfortable movement, bright morning air, lively expression, recognizable original costume, no extreme pose", ["运动", "跑步", "慢跑", "锻炼", "健身"]),
        ("aquarium", "伸展一下放松", "doing a gentle seated shoulder and arm stretch on a plain exercise mat in a bright home, modest front three-quarter pose and calm refreshed face", ["运动", "拉伸", "伸展", "放松", "瑜伽"]),
        ("museum", "周末打羽毛球", "standing on a park badminton court holding one racket, about to make a light relaxed serve, shuttlecock near the racket, cheerful natural posture", ["运动", "羽毛球", "锻炼", "周末", "打球"]),
    ]),
    ("情绪陪伴", [
        ("gentle-smile", "见到你真开心", "natural close portrait beside a softly lit window, openly happy bright smile, sparkling eyes and direct friendly eye contact", ["开心", "高兴", "快乐", "微笑", "见面"]),
        ("comfort", "陪你坐一会儿", "sitting on a park bench looking kindly toward the viewer, empty seat nearby, soothing evening light, calm supportive mood", ["安慰", "难过", "陪伴", "抱抱"]),
        ("thinking", "一个人的傍晚", "sitting alone at a cafe window beside one empty chair, cradling a warm cup, quiet lonely wistful expression, soft rainy evening lights outside, thoughtful but hopeful", ["孤单", "孤独", "寂寞", "一个人", "陪伴"]),
        ("shy-gift", "给你的小礼物", "offering a small neatly wrapped gift with both hands, shy blush and warm smile, tasteful indoor background", ["礼物", "害羞", "喜欢", "谢谢"]),
        ("cheer-up", "热情满满来见你", "leaning slightly forward in a sunny park, enthusiastically waving one hand with an open friendly smile, lively welcoming eyes and positive energy", ["热情", "热烈", "欢迎", "兴奋", "加油", "活力"]),
        ("miss-you", "有一点想念你", "looking out a softly lit evening window, holding phone loosely without visible screen, tender wistful smile", ["想你", "想念", "思念", "晚上", "等待"]),
        ("relieved", "伤心时的眼泪", "sitting on a sofa holding a small cushion close, one gentle tear on her cheek, visibly sad downcast eyes, quiet warm room, soft comforting light, restrained sensitive expression", ["伤心", "难过", "哭泣", "低落", "委屈", "安慰"]),
    ]),
    ("节日纪念", [
        ("birthday", "生日快乐", "sitting at a table with a small birthday cake and a few candles, joyful warm expression, cozy tasteful decorations", ["生日", "蛋糕", "祝福", "庆祝"]),
        ("new-year", "新年灯火", "standing beneath tasteful red lanterns on a festive evening street, warm golden lights, original costume unchanged", ["新年", "春节", "祝福", "灯笼"]),
        ("lantern-festival", "灯会小愿望", "watching a glowing lantern display beside a river at dusk, holding a small decorative lantern, hopeful soft smile", ["元宵", "灯会", "愿望", "节日"]),
        ("christmas", "冬日礼物", "sitting beside a softly glowing Christmas tree holding a small present, warm room and snow at window, tasteful decorations", ["圣诞", "冬天", "礼物", "节日"]),
        ("fireworks", "一起看烟花", "watching colorful distant fireworks from a safe riverside viewing area, face lit by soft colors, medium three-quarter portrait", ["烟花", "庆祝", "夜晚", "约会"]),
        ("anniversary", "值得记住的一天", "placing a small flower in a vase beside two cups on a cafe table, warm commemorative mood, smiling toward viewer", ["纪念日", "约会", "喜欢", "珍惜"]),
        ("full-moon", "今夜月圆", "standing on a balcony safely behind railing beneath a full moon, small plate of mooncakes on table, peaceful night", ["中秋", "月亮", "团圆", "想你"]),
    ]),
    ("问候作息", [
        ("morning", "早安第一束光", "opening curtains in a bright room, warm first sunlight and refreshed gentle smile, modest natural pose", ["早安", "起床", "早晨", "晴天"]),
        ("noon-break", "中午歇一歇", "sitting beside a bright window with a glass of water during lunch break, relaxed shoulders and small smile", ["中午", "午休", "喝水", "休息"]),
        ("afternoon-tea", "下午茶来啦", "setting down a cup of tea beside a small cake at a window table, golden afternoon light, inviting friendly expression", ["下午好", "下午茶", "甜点", "休息"]),
        ("evening-return", "今天辛苦啦", "standing at home entry holding a warm cup, evening lights behind her, caring smile welcoming viewer after work", ["晚上好", "辛苦了", "下班", "回家"]),
        ("bedtime", "晚安好梦", "sleeping peacefully on her side in a neatly made bed, closed eyes, head on a soft pillow, blanket covering her up to shoulders, only face hair and signature ornaments visible, dim warm bedside lamp and moon through window, no shoes on the bed", ["晚安", "睡觉", "睡着", "好梦", "困了"]),
        ("screen-touch", "隔着屏幕也陪你", "reaching one index finger toward a subtle luminous glass divider, intimate eye-level portrait, warm real room on one side and soft blue digital lights beyond, hopeful smile, no tears", ["陪伴", "屏幕", "想你", "连接"]),
        ("weekend", "周末慢慢来", "enjoying a quiet weekend morning on a sunlit balcony with a book and breakfast cup, relaxed warm expression", ["周末", "休息", "日常", "陪伴"]),
    ]),
]

REACTIONS = [
    ("hello", "你好呀", "问候", ["你好", "在吗", "见面"], "friendly waving hand and open cheerful smile"),
    ("thanks", "谢谢", "问候", ["谢谢", "感谢", "感动"], "holding a small pink heart with both hands and grateful closed-eye smile"),
    ("received", "收到", "问候", ["收到", "好的", "明白"], "confident thumbs-up with one eye winking"),
    ("there", "在吗", "问候", ["在吗", "等待", "找你"], "peeking over a low edge with curious wide eyes"),
    ("bye", "拜拜", "问候", ["再见", "拜拜", "离开"], "waving goodbye with a warm cheerful smile"),
    ("morning", "早安", "作息", ["早安", "起床", "早晨"], "stretching tiny arms happily with a small sun doodle"),
    ("goodnight", "晚安", "作息", ["晚安", "睡觉", "好梦"], "snuggled under a tiny blanket with a crescent moon doodle"),
    ("sleepy", "好困", "作息", ["困了", "好困", "睡觉"], "sleepy eyes resting head on folded arms with small Zzz doodles"),
    ("water", "喝水", "关心", ["喝水", "口渴", "提醒"], "holding a water glass with a straw and friendly wink"),
    ("hard-work", "辛苦了", "关心", ["辛苦了", "工作", "安慰"], "offering a warm cup with a caring gentle smile"),
    ("hug", "抱抱", "亲密", ["抱抱", "安慰", "陪伴"], "opening both arms toward viewer asking for a hug"),
    ("cling", "贴贴", "亲密", ["贴贴", "想你", "陪伴"], "hugging a small plain pastel cushion against cheek with content closed eyes"),
    ("heart", "比心", "亲密", ["比心", "喜欢", "爱你"], "making a tiny heart gesture with hands and blushing"),
    ("miss", "想你啦", "亲密", ["想你", "想念", "思念", "等待"], "looking wistfully at a small empty picture frame with tender smile"),
    ("shy", "害羞", "情绪", ["害羞", "脸红", "喜欢"], "hiding shy blushing face partly behind oversized sleeves"),
    ("happy", "开心", "情绪", ["开心", "高兴", "快乐"], "big joyful closed-eye smile with small raised fists"),
    ("yay", "好耶", "情绪", ["好耶", "太好了", "成功"], "raising both hands in a joyous tiny celebration with yellow star doodles"),
    ("wow", "哇", "情绪", ["惊讶", "哇", "惊喜"], "wide sparkling eyes and little round surprised mouth"),
    ("sad", "委屈", "情绪", ["委屈", "难过", "安慰"], "resting chin on low table edge with watery eyes and tiny pout"),
    ("cry", "呜呜", "情绪", ["哭泣", "呜呜", "难过", "伤心"], "rubbing eyes gently with both fists and big cartoon tears"),
    ("angry", "生气", "情绪", ["生气", "不开心", "哼"], "puffed cheeks, folded arms and small comic angry mark"),
    ("hmph", "哼", "情绪", ["哼", "傲娇", "生气"], "turning head slightly with puffed cheek and comical little huff"),
    ("confused", "问号", "反应", ["疑惑", "不懂", "什么"], "head tilted with curious wide eyes and small question-mark doodles"),
    ("silent", "无语", "反应", ["无语", "沉默", "尴尬"], "blank flat expression with three small dots above head"),
    ("please", "求求了", "反应", ["求求", "拜托", "请求"], "hands clasped pleadingly, shiny hopeful eyes and slightly worried brows"),
    ("sorry", "我错了", "反应", ["对不起", "道歉", "我错了"], "lowered head, clasped tiny hands and apologetic watery eyes"),
    ("think", "思考中", "反应", ["思考", "想想", "考虑"], "finger touching chin and thoughtful eyes looking upward"),
    ("cool", "酷", "反应", ["酷", "帅", "厉害"], "wearing simple tiny sunglasses with a playful confident smile"),
    ("like", "赞", "鼓励", ["点赞", "赞", "好棒"], "enthusiastic thumbs-up and a cheerful wink"),
    ("amazing", "超棒", "鼓励", ["超棒", "厉害", "成功"], "starry eyes and hands held near cheeks in delighted admiration"),
    ("cheer", "加油", "鼓励", ["加油", "努力", "相信你"], "small determined fists raised beside cheeks with encouraging smile"),
    ("arrange", "安排", "鼓励", ["安排", "计划", "好的"], "holding a tiny clipboard with abstract checkmarks, focused confident smile"),
    ("work", "打工中", "日常", ["工作", "打工", "忙碌"], "sitting at a tiny laptop with tired half-lidded eyes and small plain cup"),
    ("slack", "摸鱼中", "日常", ["摸鱼", "偷懒", "休息"], "sleepily leaning on one hand, other fingertip touching water in a tiny fishbowl"),
    ("study", "学习中", "日常", ["学习", "读书", "专注"], "reading a blue book with small round glasses and focused expression"),
    ("tired", "好累", "日常", ["好累", "累了", "休息"], "slumped softly over a low tabletop with exhausted half-closed eyes"),
    ("eat", "开饭啦", "美食", ["吃饭", "饿了", "开饭"], "holding a small steaming bowl and spoon with eager bright eyes"),
    ("delicious", "好吃", "美食", ["好吃", "美味", "甜点"], "holding a small slice of cake with content closed-eye smile"),
    ("tea", "奶茶时间", "美食", ["奶茶", "好喝", "休息"], "drinking bubble tea through a straw while holding the cup in both hands"),
    ("play", "去玩啦", "日常", ["出游", "周末", "去玩"], "holding a small travel bag and waving excitedly with sun doodle"),
    ("okay", "好哒", "问候", ["好的", "同意", "没问题"], "making a small okay sign and smiling brightly"),
    ("welcome", "欢迎回来", "问候", ["欢迎", "回来", "见面", "热情"], "holding open tiny arms in an enthusiastic cheerful welcoming pose"),
    ("wait", "等一下", "反应", ["稍等", "等待", "等一下"], "raising one small palm politely with apologetic smile"),
    ("on-my-way", "来啦", "问候", ["来啦", "出发", "马上"], "running tiny eager steps with lively motion doodles"),
    ("afternoon", "下午好", "作息", ["下午好", "下午", "问候"], "sipping a small tea cup with a cheerful afternoon smile"),
    ("evening", "晚上好", "作息", ["晚上好", "晚上", "问候"], "waving with small crescent moon and star doodles"),
    ("wake-up", "起床啦", "作息", ["起床", "早晨", "清醒"], "peeking out from a soft little blanket with a sleepy smile"),
    ("lunch", "吃饭了吗", "关心", ["吃饭", "午饭", "关心"], "holding a little lunch box toward viewer with caring eyes"),
    ("umbrella", "记得带伞", "关心", ["雨伞", "下雨", "提醒"], "holding a small clear umbrella with a friendly caring smile"),
    ("warm", "注意保暖", "关心", ["保暖", "冬天", "关心"], "wrapping a soft scarf around neck with a tiny caring smile"),
    ("rest", "休息一下", "关心", ["休息", "累了", "关心"], "pointing gently toward a tiny cushion and warm cup"),
    ("medicine", "快快好起来", "关心", ["生病", "康复", "关心"], "offering a warm water cup with a little heart-shaped bandage doodle"),
    ("love", "喜欢你", "亲密", ["喜欢", "爱你", "心动"], "holding both hands over chest with tender blushing eyes and tiny hearts"),
    ("pat", "摸摸头", "亲密", ["摸头", "安慰", "温柔"], "reaching a tiny hand gently toward viewer with comforting smile"),
    ("company", "陪着你", "亲密", ["陪伴", "陪你", "安心"], "sitting calmly beside a little empty cushion, friendly warm smile"),
    ("kiss", "啵啵", "亲密", ["亲亲", "飞吻", "喜欢"], "blowing a tiny cartoon heart kiss with bashful smile"),
    ("jealous", "吃醋了", "情绪", ["吃醋", "嫉妒", "傲娇"], "pouting slightly while hugging a plain cushion and looking sideways"),
    ("lonely", "有点孤单", "情绪", ["孤单", "孤独", "寂寞", "一个人"], "sitting alone while hugging a small cushion with sad wistful eyes and a tiny empty chair beside her"),
    ("scared", "怕怕", "情绪", ["害怕", "担心", "紧张"], "hiding behind a small cushion with nervous wide eyes"),
    ("excited", "期待", "情绪", ["期待", "兴奋", "等不及"], "leaning forward eagerly with sparkling eyes and clasped hands"),
    ("calm", "安心啦", "情绪", ["安心", "放心", "没事"], "eyes gently closed with relieved smile, one hand resting on chest"),
    ("laugh", "哈哈哈", "情绪", ["哈哈", "好笑", "大笑"], "laughing joyfully with eyes shut and one hand over mouth"),
    ("not-agree", "不要嘛", "反应", ["不要", "拒绝", "不行"], "shaking head gently with little crossed hands and a cute pout"),
    ("understand", "懂了", "反应", ["懂了", "明白", "了解"], "raising one finger with a bright little idea lightbulb doodle"),
    ("sport", "运动中", "日常", ["运动", "跑步", "锻炼", "健身"], "jogging with tiny determined steps, rosy cheerful cheeks and gentle motion doodles"),
    ("celebrate", "庆祝一下", "鼓励", ["庆祝", "成功", "完成"], "holding a tiny party popper with bright joyful eyes"),
    ("believe", "相信你", "鼓励", ["相信你", "支持", "鼓励"], "placing one tiny fist over chest with a sincere encouraging smile"),
    ("battery", "没电了", "日常", ["没电", "疲惫", "休息"], "slumping against a soft pillow with a tiny low-battery doodle"),
    ("gaming", "开黑吗", "日常", ["游戏", "打游戏", "开黑", "手柄"], "holding a small game controller in both hands with playfully focused bright eyes"),
    ("music", "听歌中", "日常", ["听歌", "音乐", "放松"], "wearing simple headphones and humming with closed happy eyes"),
]


def scene_prompt(identity: str, description: str) -> str:
    return f"""Use case: illustration-story
Asset type: one polished independent conversational character illustration.
Input images: Image 1 locks this character's identity, facial design, hair, costume and anatomical features. Image 2 is only a lighting/rendering reference showing another blue-haired character; do not copy that character's identity into this one.
Subject invariants: one adult fantasy woman, {identity}. Maintain the exact reference identity and costume, faithful eye/hair color and signature ornaments. Natural adult anime proportions, never chibi.
Scene: {description}.
Style: cinematic polished Japanese anime illustration matching the supplied mood references, fine expressive eyes, delicate hair strands and fabric ruffles, believable environment, atmospheric depth, soft bloom, appealing light and reflections, restrained color harmony. Natural slice-of-life storytelling.
Composition: one full-bleed standalone landscape image at approximately 3:2 aspect ratio, clear readable character face, comfortably framed silhouette and deliberate cinematic focal hierarchy. Vary framing naturally to fit this scene. Carefully finish eyes, individual hair clusters, fabric materials, environmental light and small story details without clutter.
Anatomy: exactly two arms and at most two naturally connected visible hands, believable shoulder-elbow-wrist continuity, one thumb and four fingers per human hand with natural occlusion. Clean silhouettes and credible prop contact; no duplicate palms, extra grips, fused fingers or ghost outlines. Prefer a simple natural pose over ambiguous overlapping gestures.
Constraints: family-friendly, fully clothed, modest everyday poses; no sexualization. Exactly one principal character. No grid, montage, storyboard, split-screen, reference sheet, extra character copies, labels, speech bubbles, captions, subtitles, watermark, logos, black bars, accidental extra limbs, detached anatomy or redesign. No readable text in scene. The character's existing fantasy anatomy is allowed; do not invent different ears, tails or wings.
"""


def sticker_prompt(identity: str, sheet_index: int) -> str:
    rows = []
    reactions = REACTIONS[sheet_index * 35:(sheet_index + 1) * 35]
    for i in range(7):
        row = reactions[i * 5:(i + 1) * 5]
        rows.append(f"Row {i + 1}, left to right: " + "; ".join(f'{name}: {pose}' for _, name, _, _, pose in row) + ".")
    return f"""Use case: stylized-concept
Asset type: production chat sticker sheet with exactly THIRTY-FIVE distinct reactions of one character.
Input images: Image 1 is the character identity/costume reference. Image 2 is style-only chibi sticker reference; do not import the blue-haired maid identity or whale anatomy into a different character.
Identity: {identity}. Preserve the character's exact identifying hair/eye colors, ornaments, original outfit and existing anatomy in every cell. Draw one cute rounded approximately 2.5-head chibi representation per cell, expressive large eyes and tiny hands. Family-friendly, modest, fully clothed.
Sheet: exactly 5 equal columns and 7 equal rows, uniform 35-cell layout. Each cell has safe white margin on every edge; pose, hair and accessories never cross its cell. Plain pure white background, no visible borders, gridlines or panel shading. Consistent character scale, delicate clear dark linework and pastel cel shading. Each cell is a standalone usable sticker, not a scene. Small tasteful hearts, stars and motion doodles allowed.
Text: one exact short handwritten-style dark navy simplified-Chinese caption near top of each cell as listed below. Make every caption correct and readable; never translate or append numbers.
Safe area: within each nominal 400-by-400 cell keep the ENTIRE caption, hair, hands, props and doodles inside a central 320-by-320 area. Leave at least 40 pixels of pure white along all four cell edges. Never share a table, baseline or decoration across neighboring stickers.
{chr(10).join(rows)}
Constraints: exactly 35 cells and one reaction per cell, no duplicate reactions, no extra unlisted characters, no watermark, no logo, no vertical or horizontal separators, no clipping. No separate title for the whole sheet. Do not draw a character turnaround or realistic body proportions. Flat white background rather than checkerboard or fake transparency.
"""


def montage(paths: list[Path], destination: Path, tile=(768, 512)) -> None:
    readable = [p for p in paths if p.is_file()]
    if not readable:
        return
    canvas = Image.new("RGB", (tile[0] * 2, tile[1] * ((len(readable) + 1) // 2)), "white")
    for i, path in enumerate(readable):
        with Image.open(path) as im:
            fitted = ImageOps.contain(im.convert("RGB"), tile, Image.Resampling.LANCZOS)
            x, y = i % 2 * tile[0], i // 2 * tile[1]
            canvas.paste(fitted, (x + (tile[0] - fitted.width) // 2, y + (tile[1] - fitted.height) // 2))
    destination.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(destination)


def prepare(out: Path, user_refs: Path, metadata_only: bool = False, additional_refs: Path = ADDITIONAL_REFS) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    from regenerate_stickers import CURATED_TAGS, read_policy, schedule_jobs
    policy = read_policy(out)
    selected_scenes = set(policy.get("sceneIds", [s[0] for _, rows in SCENE_GROUPS for s in rows]))
    selected_reactions = set(policy.get("reactionIds", [r[0] for r in REACTIONS]))
    scene_files = ["22c8d35ab3c92db64ff8b465758ba130.jpg", "541afd4b8db19b8f83a1dc5b6f479dfa.jpg", "183eb024553d953bc64b63aac02c50b7.jpg", "dbbab596cf3cba06b6a29e5c1a41b435.jpg"]
    sticker_files = ["7877cecacc7b9d0f2c8981bdf228f529.jpg", "36a5e6b1c52344e3f43a8b6a05e20375.jpg", "959fa0dadeff6c71b71aaa29394120e8.jpg", "ae8bfed650870a3eb448252e4928762f.jpg"]
    if not metadata_only:
        montage([user_refs / f for f in scene_files], out / "references/scene-style.png")
        montage([user_refs / f for f in sticker_files], out / "references/sticker-style.png", (600, 600))
    packs, jobs = [], []
    for slug, name, reference, identity in CHARACTERS:
        character_id = f"character-{slug}"
        folder = out / character_id
        (folder / "images").mkdir(parents=True, exist_ok=True)
        prompts = folder / "prompts"
        prompts.mkdir(parents=True, exist_ok=True)
        source = REFS / reference
        if reference in NEW_REFERENCES and not source.is_file() and not (metadata_only and (folder / "identity-reference.png").is_file()):
            original = additional_refs / NEW_REFERENCES[reference]
            if not original.is_file():
                raise FileNotFoundError(f"Missing character reference: {original.name}")
            source.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(original) as im:
                im.convert("RGB").save(source)
        if source.is_file() and (not metadata_only or not (folder / "identity-reference.png").is_file()):
            with Image.open(source) as im:
                # The existing source is a 3-view sheet. The first complete
                # front-view occupies its left third; never use sprite cells.
                front = im.convert("RGB")
                front = front.crop((0, 0, im.width // 3, im.height))
                front.save(folder / "identity-reference.png")
        items = []
        for category, scenes in SCENE_GROUPS:
            for scene_id, title, description, tags in scenes:
                if scene_id not in selected_scenes:
                    continue
                if policy:
                    tags = list(dict.fromkeys(tags + CURATED_TAGS.get(scene_id, [])))
                prompt = scene_prompt(identity, description)
                (prompts / f"{scene_id}.txt").write_text(prompt, encoding="utf-8")
                items.append({"id": f"image-{scene_id}", "kind": "image", "name": title, "category": category, "tags": tags, "url": f"/media-packs/{character_id}/images/{scene_id}.webp"})
                jobs.append({"characterId": character_id, "kind": "image", "id": scene_id, "promptFile": str((prompts / f"{scene_id}.txt").relative_to(ROOT)), "out": str((folder / "images" / f"{scene_id}.png").relative_to(ROOT)), "images": [str((folder / "identity-reference.png").relative_to(ROOT)), str((out / "references/scene-style.png").relative_to(ROOT))], "size": "1536x1024", "quality": "medium"})
        for reaction_id, title, category, tags, _ in REACTIONS:
            if reaction_id not in selected_reactions:
                continue
            if policy:
                tags = list(dict.fromkeys(tags + CURATED_TAGS.get(reaction_id, [])))
            items.append({"id": f"sticker-{reaction_id}", "kind": "sticker", "name": title, "category": category, "tags": tags, "url": f"/media-packs/{character_id}/stickers/{reaction_id}.webp"})
        for sheet_index in (range(2) if not policy else ()):
            sheet_id = f"stickers-sheet-{sheet_index + 1}"
            (prompts / f"{sheet_id}.txt").write_text(sticker_prompt(identity, sheet_index), encoding="utf-8")
            jobs.append({"characterId": character_id, "kind": "sticker-sheet", "id": sheet_id, "promptFile": str((prompts / f"{sheet_id}.txt").relative_to(ROOT)), "out": str((folder / f"{sheet_id}.png").relative_to(ROOT)), "images": [str((folder / "identity-reference.png").relative_to(ROOT)), str((out / "references/sticker-style.png").relative_to(ROOT))], "size": "2000x2800", "quality": "high"})
        packs.append({"id": character_id, "name": name, "description": f"{name}的日常、出游与心情记录", "items": items})
        (folder / "scenes.jsonl").write_text("".join(json.dumps({"prompt": scene_prompt(identity, description), "out": f"{scene_id}.png", "size": "2048x1360" if policy else "1536x1024", "quality": "high" if policy else "medium"}, ensure_ascii=False) + "\n" for _, scenes in SCENE_GROUPS for scene_id, _, description, _ in scenes if scene_id in selected_scenes), encoding="utf-8")
    from pet_atlases import prepare_pet_jobs
    jobs.extend(prepare_pet_jobs(out, CHARACTERS))
    from sticker_repairs import prepare_repair_jobs
    jobs.extend(prepare_repair_jobs(out, CHARACTERS, REACTIONS))
    if policy:
        for job in jobs:
            if job["kind"] == "image" and not job["id"].startswith(("pet-", "sticker-")):
                job.update(size="2048x1360", quality="high")
        jobs = schedule_jobs(out, jobs, CHARACTERS, REACTIONS, SCENE_GROUPS)
    from group_scenes import prepare_groups
    plan = {"version": 1, "packs": packs, "groups": prepare_groups(out, additional_refs)}
    if policy:
        plan.update(stickerMode="single", campaign=policy["campaign"],
                    targetCounts={"image": len(selected_scenes), "sticker": len(selected_reactions)})
    for filename, data in (("planned-manifest.json", plan), ("jobs.json", jobs)):
        temporary = out / (filename + ".prepare.tmp")
        temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, out / filename)
    return {"characters": len(packs), "scenePrompts": sum(j["kind"] == "image" and not j["id"].startswith(("pet-", "sticker-")) for j in jobs), "petAtlasPrompts": sum(j["id"].startswith("pet-") for j in jobs), "stickerSheetPrompts": sum(j["kind"] == "sticker-sheet" for j in jobs), "singleStickerPrompts": sum(j["id"].startswith("sticker-single-") for j in jobs), "stickersPerCharacter": len(selected_reactions), "output": str(out)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--user-refs", type=Path, default=USER_REFS)
    parser.add_argument("--additional-refs", type=Path, default=ADDITIONAL_REFS, help="Directory with the four added turnarounds and supplied group scenes")
    parser.add_argument("--metadata-only", action="store_true", help="Refresh pending prompts and tags without rewriting reference images")
    args = parser.parse_args()
    assert sum(len(scenes) for _, scenes in SCENE_GROUPS) == 70
    assert len(REACTIONS) == 70
    assert len({scene[0] for _, scenes in SCENE_GROUPS for scene in scenes}) == 70
    print(json.dumps(prepare(args.out.resolve(), args.user_refs, args.metadata_only, args.additional_refs), ensure_ascii=False))
