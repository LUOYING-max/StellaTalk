package com.stellatalk.backend.moments;

import com.fasterxml.jackson.databind.JsonNode;
import com.stellatalk.backend.media.AdminMediaService;
import com.stellatalk.backend.media.BuiltinMediaService;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.function.ToIntFunction;
import org.springframework.stereotype.Component;

@Component
class MomentsBuiltinMedia {
    private final AdminMediaService catalog;
    private final BuiltinMediaService builtin;

    MomentsBuiltinMedia(AdminMediaService catalog, BuiltinMediaService builtin) {
        this.catalog=catalog;
        this.builtin=builtin;

    }

    MomentsModels.Media select(String owner, MomentsModels.MediaPacks bindings, String policy,
            ToIntFunction<String> score) {
        if (bindings==null || bindings.image()==null && bindings.sticker()==null) return null;
        String imagePack=!"sticker".equals(policy) && bindings.image()!=null ? bindings.image() : null;
        String stickerPack=!"image".equals(policy) && bindings.sticker()!=null ? bindings.sticker() : null;
        if (imagePack==null && stickerPack==null) return null;

        List<Candidate> candidates=new ArrayList<>();
        for (JsonNode pack : catalog.manifest().path("packs")) {
            String packId=pack.path("id").asText();
            if (!packId.equals(imagePack) && !packId.equals(stickerPack)) continue;
            for (JsonNode item : pack.path("items")) {
                String kind=item.path("kind").asText();
                if (!("image".equals(kind) && packId.equals(imagePack)
                        || "sticker".equals(kind) && packId.equals(stickerPack))) continue;
                String name=item.path("name").asText();
                StringBuilder keywords=new StringBuilder(name);
                for (JsonNode tag : item.path("tags")) keywords.append(' ').append(tag.asText());
                int relevance=score.applyAsInt(keywords.toString());
                if (relevance>0) candidates.add(new Candidate(packId,kind,item,name,relevance));
            }
        }
        candidates.sort(Comparator.comparingInt(Candidate::score).reversed());
        for (Candidate candidate : candidates.stream().limit(3).toList()) {
            try {
                String itemId=candidate.item().path("id").asText();
                byte[] bytes;
                if (itemId.startsWith("admin-")) {
                    var path=java.net.URI.create(candidate.item().path("url").asText()).getPath();
                    String filename=path.substring(path.lastIndexOf('/')+1);
                    bytes=catalog.publicContent(candidate.pack(),
                            "image".equals(candidate.kind()) ? "images" : "stickers",filename,null).bytes();
                } else {
                    if (builtin.get(candidate.pack(),itemId).hidden()) continue;
                    bytes=builtin.content(candidate.pack(),itemId).bytes();
                }
                String mime=MomentsMediaService.mime(bytes);
                if (mime==null) continue;
                String name=candidate.name();
                if (name.length()>160) name=name.substring(0,160);
                return new MomentsModels.Media(candidate.kind(),
                        "data:"+mime+";base64,"+Base64.getEncoder().encodeToString(bytes),
                        mime,name);
            } catch (RuntimeException ignored) {
                // Removed or unreadable items must not block a text post.
            }
        }
        return null;
    }

    private record Candidate(String pack,String kind,JsonNode item,String name,int score) { }
}
