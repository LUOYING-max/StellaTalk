import { describe, expect, it } from "vitest";
import { isPersonaMediaLibrary, isStoredPersonaMediaLibrary, MAX_PERSONA_MEDIA_ITEMS, MAX_PERSONA_MEDIA_ITEM_LENGTH, MAX_PERSONA_MEDIA_LIBRARY_LENGTH, personaMediaImage, selectPersonaMedia } from "../src/core/media/persona-library";
import { validateRecord } from "../src/data/repositories/validation";
import type { Persona, PersonaMedia } from "../src/data/models";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const media = (patch: Partial<PersonaMedia> = {}): PersonaMedia => ({ id: "photo", name: "海边落日", kind: "image", url: png, createdAt: 1, ...patch });

describe("伙伴专属素材格式与挑选", () => {
  it("图片与GIF保留类型，转换成真实图片输出，不需要外部链接", () => {
    const sticker = media({ id: "hug", name: "开心抱抱", kind: "sticker", url: gif });
    expect(isPersonaMediaLibrary([media(), sticker])).toBe(true);
    expect(personaMediaImage(sticker)).toEqual({ kind: "sticker", name: "开心抱抱", mimeType: "image/gif", data: gif.split(",")[1] });
    const persona = validateRecord<Persona>("personas", { id: "ai", name: "伙伴", avatar: "星", description: "", systemPrompt: "", connectionId: "", model: "", temperature: 0.7, maxOutputTokens: 1024, memoryEnabled: true, createdAt: 1, updatedAt: 1, mediaLibrary: [sticker], agent: { enabled: true, tools: ["send_media"], maxToolCalls: 3 } });
    expect(persona.mediaLibrary).toEqual([sticker]);
  });
  it.each([
    [media({ url: "https://example.com/photo.png" })],
    [media({ url: "data:image/svg+xml;base64,PHN2Zy8+" })],
    [media({ url: "data:image/jpeg;base64,iVBORw0KGgo=" })],
    [media({ name: " " })],
    [media(), media()],
    [media({ createdAt: -1 })],
    [media({ url: png + "A".repeat(MAX_PERSONA_MEDIA_ITEM_LENGTH) })],
    Array.from({ length: 201 }, (_, index) => media({ id: String(index) })),
    [media({ tags: [""] })],
    [media({ tags: ["抱抱", "抱抱"] })],
    [media({ category: " " })],
  ])("无效来源、重复ID和超限素材被拒绝：%j", (...items) => {
    expect(isPersonaMediaLibrary(items)).toBe(false);
  });
  it("每位伙伴的图片和表情分别200项，每项保留192KiB容量", () => {
    const library = Array.from({ length: 400 }, (_, index) => media({ id: String(index), kind: index % 2 ? "sticker" : "image" }));
    expect(MAX_PERSONA_MEDIA_ITEMS).toBe(200);
    expect(isStoredPersonaMediaLibrary(Array.from({ length: 200 }, (_, index) => media({ id: String(index) })))).toBe(true);
    expect(MAX_PERSONA_MEDIA_LIBRARY_LENGTH).toBe(400 * MAX_PERSONA_MEDIA_ITEM_LENGTH);
    expect(isPersonaMediaLibrary(library)).toBe(true);
    expect(isPersonaMediaLibrary([...library, media({ id: "overflow" })])).toBe(false);
  });
  it("实际素材内容可以超过原768KiB总容量且单项仍受限制", () => {
    const prefix = "data:image/jpeg;base64,";
    const bytes = Math.floor((MAX_PERSONA_MEDIA_ITEM_LENGTH - prefix.length) / 4) * 3;
    const url = prefix + btoa("\xff\xd8\xff" + "\0".repeat(bytes - 3));
    const library = Array.from({ length: 5 }, (_, index) => media({ id: String(index), url }));
    expect(library.reduce((total, item) => total + item.url.length, 0)).toBeGreaterThan(768 * 1024);
    expect(isPersonaMediaLibrary(library)).toBe(true);
    expect(isPersonaMediaLibrary([media({ url: url + "AAAA" })])).toBe(false);
  });
  it("旧库第200项仍可读取和挑选，第201项不作为合法存量接受", () => {
    const library = Array.from({ length: 200 }, (_, index) => media({
      id: `legacy-${index}`, name: index === 199 ? "极光旅行" : `日常${index}`,
    }));
    const persona = validateRecord<Persona>("personas", {
      id: "legacy", name: "伙伴", avatar: "星", description: "", systemPrompt: "",
      connectionId: "", model: "", temperature: 0.7, maxOutputTokens: 1024,
      memoryEnabled: true, createdAt: 1, updatedAt: 1, mediaLibrary: library,
    });
    expect(persona.mediaLibrary).toEqual(library);
    expect(isPersonaMediaLibrary(library)).toBe(true);
    expect(selectPersonaMedia(persona.mediaLibrary!, "一起去看极光旅行", "image")?.id).toBe("legacy-199");
    expect(personaMediaImage(persona.mediaLibrary![199]!)).toMatchObject({ data: png.split(",")[1] });
    expect(isStoredPersonaMediaLibrary([...library, media({ id: "overflow-201" })])).toBe(false);
  });
  it("不开心不会误匹配为开心，优先选择难过或安慰素材", () => {
    const happy = media({ id: "happy", name: "开心", tags: ["开心", "高兴", "快乐"] });
    const sad = media({ id: "sad", name: "陪你坐一会儿", tags: ["难过", "低落", "安慰"] });
    expect(selectPersonaMedia([happy, sad], "今天有点不开心")?.id).toBe("sad");
    expect(selectPersonaMedia([happy], "最近不太高兴")).toBeUndefined();
    expect(selectPersonaMedia([happy, sad], "真的开心不起来")?.id).toBe("sad");
    expect(selectPersonaMedia([happy, sad], "我不觉得开心")?.id).toBe("sad");
    const angry = media({ id: "angry", name: "生气", tags: ["不开心", "生气"] });
    expect(selectPersonaMedia([angry, happy], "今天很开心")?.id).toBe("happy");
    expect(selectPersonaMedia([sad, happy], "没有不开心啦")?.id).toBe("happy");
  });
  it("按中文内容和英文名称挑选，并区分图片与表情", () => {
    const library = [media({ id: "cat", name: "猫咪午睡" }), media(), media({ id: "sticker", name: "抱抱晚安", kind: "sticker", url: gif }), media({ id: "forest", name: "green forest" })];
    expect(selectPersonaMedia(library, "今天想看看海边的落日", "image")?.id).toBe("photo");
    expect(selectPersonaMedia(library, "forest walk", "image")?.id).toBe("forest");
    expect(selectPersonaMedia(library, "抱抱，晚安", "sticker")?.id).toBe("sticker");
    expect(selectPersonaMedia([], "晚安")).toBeUndefined();
    expect(selectPersonaMedia(library, "完全无关的话题")).toBeUndefined();
    const tagged = media({ id: "tagged", name: "照片001", tags: ["咖啡", "下午茶"], category: "美食" });
    expect(isPersonaMediaLibrary([tagged])).toBe(true);
    expect(selectPersonaMedia([tagged, ...library], "一起喝咖啡", "image")?.id).toBe("tagged");
    expect(selectPersonaMedia([tagged, { ...tagged, id: "builtin" }], "下午茶")?.id).toBe("tagged");
  });
});
