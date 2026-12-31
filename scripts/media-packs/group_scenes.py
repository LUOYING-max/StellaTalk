"""The user's five unique gathering scenes; two rooftop files were duplicates."""
from pathlib import Path
from PIL import Image, ImageOps

GROUPS = [
    ("beach-outing", "伙伴们的海边假日", "e74326c5b659536de591849844fbb64e.jpg", ["frost-dragon", "crystal-cat", "snowbell", "amber-bloom"], ["海边", "玩水", "夏天", "出游"]),
    ("gaming-night", "伙伴们的游戏夜", "5dd0fac9e39d295ac6a62d9adc5e058b.jpg", ["jade-rose", "silver-cross", "neon-chime", "midnight-paw"], ["游戏", "开黑", "打游戏", "夜晚"]),
    ("rooftop-sunset", "一起等一场晚霞", "bbf34c398fda6c865eeebcd1b569a6fc.png", ["jade-rose", "silver-cross", "frost-dragon", "neon-chime"], ["天台", "晚霞", "风景", "放松"]),
    ("book-cafe", "书店咖啡馆小聚", "77767850c56ed2c2ccbe83f71090d850.png", ["snowbell", "amber-bloom", "crystal-cat", "ruby-hood"], ["书店", "咖啡馆", "阅读", "下午茶"]),
    ("arcade-outing", "伙伴们一起逛游戏厅", "616bf6b5d07687a886354539b3321367.jpg", ["midnight-paw", "neon-chime", "dusk-star", "crimson-moon"], ["游戏厅", "街机", "周末", "出游"]),
]

def prepare_groups(out: Path, references: Path) -> list[dict]:
    items = []
    for slug, name, filename, participants, tags in GROUPS:
        target = out / "groups/images" / f"{slug}.png"
        if not target.is_file():
            source = references / filename
            if not source.is_file():
                raise FileNotFoundError(f"Missing supplied group scene: {filename}")
            target.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(source) as image:
                ImageOps.exif_transpose(image).convert("RGB").save(target)
        items.append({"id": slug, "kind": "image", "name": name, "category": "伙伴聚会",
                      "tags": ["大家", "伙伴们", "聚会", *tags],
                      "participantIds": ["character-" + p for p in participants],
                      "url": f"/media-packs/groups/images/{slug}.webp"})
    return items
