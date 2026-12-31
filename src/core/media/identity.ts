// Tiny opaque PNGs keep default avatars portable through existing uploads and backups.
const solidAvatars = [
  {
    color: "#c5cbd9",
    avatar:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM4evomAATCAmq6vZ52AAAAAElFTkSuQmCC",
  },
  {
    color: "#bbd4ce",
    avatar:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYfeUcAASrAl7Yi9pyAAAAAElFTkSuQmCC",
  },
  {
    color: "#d8c6dd",
    avatar:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO4cewuAAT1Any8L++yAAAAAElFTkSuQmCC",
  },
  {
    color: "#e3c5bc",
    avatar:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4fHQPAATzAmXv3MORAAAAAElFTkSuQmCC",
  },
  {
    color: "#d7d1b5",
    avatar:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO4fnErAATgAl50UFsuAAAAAElFTkSuQmCC",
  },
  {
    color: "#bfcfe0",
    avatar:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYf/4BAAS/Am8Kzg/oAAAAAElFTkSuQmCC",
  },
] as const;

const personaNames = [
  "晴川",
  "知夏",
  "听澜",
  "清禾",
  "云舒",
  "星遥",
  "初晴",
  "晚宁",
  "予安",
  "沐言",
  "若溪",
  "南栀",
  "书宁",
  "向晚",
  "明澈",
  "鹿鸣",
  "望舒",
  "时雨",
  "景和",
  "云岚",
  "星野",
  "青梧",
  "溪月",
  "林深",
  "白榆",
  "听风",
  "一苇",
  "栖迟",
  "温言",
  "映雪",
  "山岚",
  "清和",
] as const;
const spacePrefixes = [
  "微光",
  "云间",
  "晚风",
  "晴空",
  "星河",
  "林间",
  "月下",
  "山海",
  "晨曦",
  "落日",
  "四季",
  "晴日",
] as const;
const spaceSuffixes = [
  "小屋",
  "茶话",
  "漫谈",
  "会客厅",
  "书房",
  "驿站",
  "客厅",
  "沙龙",
  "小筑",
  "茶室",
  "花园",
  "角落",
] as const;

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export function createSolidAvatar(): string {
  return pick(solidAvatars).avatar;
}

export function createDefaultIdentity(kind: "persona" | "space"): {
  name: string;
  avatar: string;
  color: string;
} {
  return {
    ...pick(solidAvatars),
    name:
      kind === "persona"
        ? pick(personaNames)
        : `${pick(spacePrefixes)}${pick(spaceSuffixes)}`,
  };
}
