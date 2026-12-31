package com.stellatalk.backend.moments;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.agent.McpModels;
import com.stellatalk.backend.agent.McpService;
import com.stellatalk.backend.profile.PersonaMediaValidator;
import java.io.ByteArrayInputStream;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** Uploaded partner libraries take priority; configured read-only MCP media remains available. */
@Component
public class MomentsMediaService {
    static final int MAX_MEDIA = 3;
    static final int MAX_IMAGE_BYTES = 384 * 1024;
    static final int MAX_RESULT_BYTES = 128 * 1024;
    private static final Set<String> IMAGE_MIMES = Set.of("image/png", "image/jpeg", "image/webp", "image/gif");
    private static final Set<String> SCHEMA_KEYS = Set.of("$schema", "$id", "title", "description", "default",
            "examples", "deprecated", "readOnly", "writeOnly", "type", "enum", "properties", "required",
            "additionalProperties", "items", "minItems", "maxItems", "minLength", "maxLength", "minimum", "maximum");
    private static final Pattern IMAGE_TOOL = Pattern.compile(
            "image|sticker|meme|emoji|picture|photo|illustration|wallpaper|图片|表情|插画|壁纸", Pattern.CASE_INSENSITIVE);
    private static final Pattern STICKER_TOOL = Pattern.compile("sticker|meme|emoji|表情", Pattern.CASE_INSENSITIVE);
    private static final String UNAVAILABLE = "图片或表情服务暂不可用，本条保留为纯文字。";
    private static final String NOT_CONFIGURED = "未配置该伙伴可用的只读图片或表情工具，本条保留为纯文字。";
    private final McpService mcp;
    private final ObjectMapper mapper;
    private final Resolver resolver;
    private final MomentsBuiltinMedia builtin;

    @Autowired
    public MomentsMediaService(McpService mcp, ObjectMapper mapper, MomentsBuiltinMedia builtin) {
        this(mcp, mapper, InetAddress::getAllByName, builtin);
    }

    MomentsMediaService(McpService mcp, ObjectMapper mapper, Resolver resolver) {
        this(mcp,mapper,resolver,null);
    }

    MomentsMediaService(McpService mcp, ObjectMapper mapper, Resolver resolver, MomentsBuiltinMedia builtin) {
        this.mcp = mcp;
        this.mapper = mapper;
        this.resolver = resolver;
        this.builtin = builtin;
    }

    public record Result(List<MomentsModels.Media> media, String status, String error) {
        @Override public String toString() { return "MomentsMediaResult[status=" + status + ", media=[REDACTED]]"; }
    }

    /** Submitted attachments use the same signature/dimension/public-address checks as MCP media. */
    public List<MomentsModels.Media> validateSubmitted(List<MomentsModels.Media> values) {
        if(values==null)return List.of();
        if(values.size()>MAX_MEDIA)throw MomentsRules.invalid();
        List<MomentsModels.Media> clean=new ArrayList<>();Set<String> seen=new HashSet<>();
        for(var value:values){
            int previousSize=clean.size();
            if(value==null || value.type()==null || !Set.of("image","sticker").contains(value.type()) || value.url()==null
                    || value.alt()!=null && value.alt().length()>160)throw MomentsRules.invalid();
            String mime=value.mimeType()==null?"":value.mimeType().toLowerCase(Locale.ROOT);
            if(value.url().startsWith("data:")){
                var match=Pattern.compile("^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$").matcher(value.url());
                if(value.url().length()>((MAX_IMAGE_BYTES+2)/3*4)+32 || !match.matches())throw MomentsRules.invalid();
                try{
                    byte[] bytes=Base64.getDecoder().decode(match.group(2));
                    String actual=mime(bytes);
                    if(actual==null || !actual.equals(match.group(1)) || !mime.isEmpty()&&!actual.equals(mime)
                            || !Base64.getEncoder().encodeToString(bytes).equals(match.group(2)))throw MomentsRules.invalid();
                    add(new MomentsModels.Media(value.type(),value.url(),actual,alt(value.alt()==null?"":value.alt())),clean,seen);
                }catch(IllegalArgumentException failure){throw MomentsRules.invalid();}
            }else remote(value.url(),mime,value.type(),value.alt()==null?"":value.alt(),clean,seen);
            if(clean.size()!=previousSize+1)throw MomentsRules.invalid();
        }
        return List.copyOf(clean);
    }

    /** No model text, provider URL, implicit capability or free-form MCP instruction grants permission. */
    public Result resolve(String owner, JsonNode persona, MomentsModels.ConfigRequest config) {
        return resolve(owner, persona, config, null);
    }

    public Result resolve(String owner, JsonNode persona, MomentsModels.ConfigRequest config, String publishedContent) {
        String policy = config == null || config.mediaPolicy() == null ? "mixed" : config.mediaPolicy();
        if ("text".equals(policy)) return new Result(List.of(), "text_only", "");
        if (!Set.of("mixed", "image", "sticker").contains(policy)) return unavailable();
        if (persona != null && (config == null || text(config.mediaServerId()).isEmpty())) {
            Result uploaded = uploadedMedia(persona, policy, publishedContent);
            if (!uploaded.media().isEmpty()) return uploaded;
            var agent=persona.path("agent");
            boolean mediaEnabled=!agent.path("mediaExplicitlyDisabled").asBoolean(false)
                    && !agent.path("explicitlyDisabled").asBoolean(false)
                    && (agent.isMissingNode() || agent.path("enabled").asBoolean(false)
                        || agent.path("tools").isArray() && agent.path("tools").isEmpty());
            if (builtin!=null && config!=null && publishedContent!=null && mediaEnabled) {
                try {
                    var matched=builtin.select(owner,config.mediaPacks(),policy,
                            terms->mediaScore(terms,publishedContent.toLowerCase(Locale.ROOT)));
                    if (matched!=null) return new Result(List.of(matched),"attached","");
                } catch (RuntimeException ignored) {
                    // The existing tool fallback remains available when the public catalog is unavailable.
                }
            }
        }
        if (persona == null || !persona.path("agent").path("enabled").asBoolean(false)
                || persona.path("agent").path("explicitlyDisabled").asBoolean(false)) return notConfigured();
        Set<String> grants = new HashSet<>();
        JsonNode grantedTools = persona.path("agent").path("tools");
        if (grantedTools.isArray()) for (JsonNode value : grantedTools)
            if (value.isTextual() && value.asText().startsWith("mcp:") && value.asText().length() > 4)
                grants.add(value.asText());
        if (grants.isEmpty()) return notConfigured();
        String serverId = config == null ? "" : text(config.mediaServerId());
        String toolName = config == null ? "" : text(config.mediaToolName());
        Map<String, Object> arguments = config == null || config.mediaArguments() == null ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(config.mediaArguments()));
        boolean attempted = false;
        try {
            if (mapper.writeValueAsBytes(arguments).length > 16384) return unavailable();
            int discovered = 0, calls = 0;
            for (McpModels.ServerView server : mcp.servers(owner)) {
                if (!server.enabled() || !grants.contains("mcp:" + server.id())
                        || (!serverId.isEmpty() && !serverId.equals(server.id()))) continue;
                if (++discovered > 3) break;
                List<McpModels.ToolDescriptor> descriptors;
                try { descriptors = mcp.test(owner, server.id()); }
                catch (RuntimeException ignored) { attempted = true; continue; }
                for (McpModels.ToolDescriptor descriptor : descriptors) {
                    if (!server.id().equals(descriptor.serverId()) || !readOnly(descriptor)
                            || (!toolName.isEmpty() && !toolName.equals(descriptor.name()))
                            || (toolName.isEmpty() && !IMAGE_TOOL.matcher(descriptor.name()).find())
                            || ("sticker".equals(policy) && toolName.isEmpty()
                                && !STICKER_TOOL.matcher(descriptor.name()).find())) continue;
                    Map<String, Object> callArguments = publishedContent == null ? arguments
                            : MomentsMediaArguments.expand(config, publishedContent, descriptor.inputSchema()).mediaArguments();
                    if (!argumentsMatch(descriptor.inputSchema(), callArguments)) continue;
                    if (++calls > 2) return unavailable();
                    attempted = true;
                    try {
                        // McpService rechecks server enabled state, endpoint policy, credentials and payload bounds.
                        McpModels.CallResult result = mcp.call(owner,
                                new McpModels.CallRequest(server.id(), descriptor.name(), callArguments));
                        if (result == null || result.isError() || result.content() == null
                                || mapper.writeValueAsBytes(result).length > MAX_RESULT_BYTES) continue;
                        String kind = "sticker".equals(policy) || ("mixed".equals(policy)
                                && STICKER_TOOL.matcher(descriptor.name()).find()) ? "sticker" : "image";
                        List<MomentsModels.Media> media = extract(result.content(), kind);
                        if (!media.isEmpty()) return new Result(media, "attached", "");
                    } catch (Exception ignored) {
                        // Remote errors may contain Authorization headers or private tool content. Never surface them.
                    }
                }
            }
        } catch (Exception ignored) {
            return unavailable();
        }
        return attempted ? unavailable() : notConfigured();
    }

    private Result uploadedMedia(JsonNode persona, String policy, String content) {
        JsonNode library = persona.path("mediaLibrary");
        if (!PersonaMediaValidator.isStoredValid(library)) return notConfigured();
        List<JsonNode> candidates = new ArrayList<>();
        for (JsonNode item : library)
            if ("mixed".equals(policy) || policy.equals(item.path("kind").asText())) candidates.add(item);
        if (candidates.isEmpty()) return notConfigured();
        String text = content == null ? "" : content.toLowerCase(Locale.ROOT);
        int start = Math.floorMod(text.hashCode(), candidates.size());
        java.util.Collections.rotate(candidates, -start);
        candidates.sort(java.util.Comparator.comparingInt((JsonNode item) -> mediaScore(item.path("name").asText(), text)).reversed());
        for (JsonNode item : candidates) {
            try {
                var media = validateSubmitted(List.of(new MomentsModels.Media(item.path("kind").asText(),
                        item.path("url").asText(), "", item.path("name").asText())));
                if (!media.isEmpty()) return new Result(media, "attached", "");
            } catch (RuntimeException ignored) { /* Try another uploaded bitmap. */ }
        }
        return notConfigured();
    }

    private int mediaScore(String name, String content) {
        String normalized = name.toLowerCase(Locale.ROOT);
        Set<String> terms = new HashSet<>();
        for (String word : normalized.split("[^a-z0-9]+")) if (word.length() >= 2) terms.add(word);
        for (int index = 0; index + 1 < normalized.length(); index++)
            if (Character.UnicodeScript.of(normalized.charAt(index)) == Character.UnicodeScript.HAN
                    && Character.UnicodeScript.of(normalized.charAt(index + 1)) == Character.UnicodeScript.HAN)
                terms.add(normalized.substring(index, index + 2));
        return (int) terms.stream().filter(content::contains).count();
    }

    private boolean readOnly(McpModels.ToolDescriptor tool) {
        return tool.annotations() != null && Boolean.TRUE.equals(tool.annotations().readOnlyHint())
                && !Boolean.TRUE.equals(tool.annotations().destructiveHint());
    }

    private boolean argumentsMatch(Map<String, Object> schema, Map<String, Object> arguments) {
        if (schema == null) return false;
        try { return matches(mapper.valueToTree(schema), mapper.valueToTree(arguments), 0); }
        catch (RuntimeException ignored) { return false; }
    }

    /** Deliberately conservative JSON Schema subset: unsupported conditional/reference schemas do not run unattended. */
    private boolean matches(JsonNode schema, JsonNode value, int depth) {
        if (schema == null || !schema.isObject() || depth > 8) return false;
        var keywords = schema.fieldNames();
        while (keywords.hasNext()) if (!SCHEMA_KEYS.contains(keywords.next())) return false;
        JsonNode type = schema.path("type");
        if (schema.has("type") && !type.isTextual() && !type.isArray()) return false;
        if (type.isTextual() && !hasType(type.asText(), value)) return false;
        if (type.isArray()) {
            boolean accepted = false;
            for (JsonNode candidate : type) if (candidate.isTextual() && hasType(candidate.asText(), value)) accepted = true;
            if (!accepted) return false;
        }
        JsonNode enumeration = schema.path("enum");
        if (schema.has("enum") && !enumeration.isArray()) return false;
        if (enumeration.isArray()) {
            boolean accepted = false;
            for (JsonNode candidate : enumeration) if (candidate.equals(value)) accepted = true;
            if (!accepted) return false;
        }
        if (value.isObject()) {
            if (value.size() > 64) return false;
            if (schema.has("required") && !schema.path("required").isArray()
                    || schema.has("properties") && !schema.path("properties").isObject()) return false;
            for (JsonNode required : schema.path("required"))
                if (!required.isTextual() || !value.has(required.asText())) return false;
            JsonNode properties = schema.path("properties");
            var fields = value.fields();
            while (fields.hasNext()) {
                var field = fields.next();
                if (properties.has(field.getKey())) {
                    if (!matches(properties.path(field.getKey()), field.getValue(), depth + 1)) return false;
                } else if (schema.has("additionalProperties")) {
                    JsonNode additional = schema.path("additionalProperties");
                    if (additional.isObject()) {
                        if (!matches(additional, field.getValue(), depth + 1)) return false;
                    } else if (!additional.isBoolean() || !additional.asBoolean()) return false;
                }
            }
        } else if (value.isArray()) {
            if (value.size() > 64 || value.size() < schema.path("minItems").asInt(0)
                    || value.size() > schema.path("maxItems").asInt(64)) return false;
            if (schema.has("items")) for (JsonNode item : value)
                if (!matches(schema.path("items"), item, depth + 1)) return false;
        } else if (value.isTextual()) {
            int length = value.asText().length();
            if (length > 4096 || length < schema.path("minLength").asInt(0)
                    || length > schema.path("maxLength").asInt(4096)) return false;
        } else if (value.isNumber()) {
            double number = value.asDouble();
            if (!Double.isFinite(number) || number < schema.path("minimum").asDouble(-Double.MAX_VALUE)
                    || number > schema.path("maximum").asDouble(Double.MAX_VALUE)) return false;
        }
        return true;
    }

    private boolean hasType(String type, JsonNode value) {
        return switch (type) {
            case "object" -> value.isObject();
            case "array" -> value.isArray();
            case "string" -> value.isTextual();
            case "integer" -> value.isIntegralNumber();
            case "number" -> value.isNumber();
            case "boolean" -> value.isBoolean();
            case "null" -> value.isNull();
            default -> false;
        };
    }

    private List<MomentsModels.Media> extract(List<Object> content, String kind) {
        List<MomentsModels.Media> media = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Object part : content) {
            if (media.size() >= MAX_MEDIA) break;
            JsonNode node = mapper.valueToTree(part);
            String type = node.path("type").asText("");
            if ("image".equals(type)) image(node, kind, media, seen);
            else if ("resource".equals(type)) resource(node.path("resource"), kind, media, seen);
            else if ("resource_link".equals(type)) resource(node, kind, media, seen);
            else if ("text".equals(type) && node.path("text").isTextual()) {
                String raw = node.path("text").asText().strip();
                // The SDK serializes structuredContent into a text content part. Only JSON containers count.
                if (raw.length() <= MAX_RESULT_BYTES && (raw.startsWith("{") || raw.startsWith("["))) {
                    try { structured(mapper.readTree(raw), kind, media, seen, 0); }
                    catch (Exception ignored) { /* Free text and instructions are not image resources. */ }
                }
            } else if (type.isEmpty()) structured(node, kind, media, seen, 0);
        }
        return List.copyOf(media);
    }

    private void structured(JsonNode node, String kind, List<MomentsModels.Media> media, Set<String> seen, int depth) {
        if (node == null || depth > 4 || media.size() >= MAX_MEDIA) return;
        if (node.isArray()) {
            int count = 0;
            for (JsonNode item : node) {
                if (++count > 12 || media.size() >= MAX_MEDIA) break;
                if (item.isObject()) structured(item, kind, media, seen, depth + 1);
            }
            return;
        }
        if (!node.isObject()) return;
        String type = node.path("type").asText("");
        if ("image".equals(type) || "sticker".equals(type)) image(node, "sticker".equals(type) ? "sticker" : kind, media, seen);
        else if (IMAGE_MIMES.contains(node.path("mimeType").asText(""))) resource(node, kind, media, seen);
        for (String key : List.of("imageUrl", "image_url", "stickerUrl", "sticker_url"))
            if (node.path(key).isTextual()) remote(node.path(key).asText(), node.path("mimeType").asText(""),
                    key.toLowerCase(Locale.ROOT).contains("sticker") ? "sticker" : kind,
                    node.path("alt").asText(""), media, seen);
        for (String key : List.of("images", "stickers", "resources", "resource", "image", "data", "results"))
            if (node.path(key).isContainerNode()) structured(node.path(key), "stickers".equals(key) ? "sticker" : kind,
                    media, seen, depth + 1);
    }

    private void image(JsonNode node, String kind, List<MomentsModels.Media> media, Set<String> seen) {
        String mime = node.path("mimeType").asText("").toLowerCase(Locale.ROOT);
        String data = node.path("data").asText("");
        if (!data.isEmpty()) {
            if (data.length() > (MAX_IMAGE_BYTES + 2) / 3 * 4) return;
            try {
                byte[] bytes = Base64.getDecoder().decode(data);
                String actual = mime(bytes);
                if (actual != null && (mime.isEmpty() || actual.equals(mime))) {
                    String url = "data:" + actual + ";base64," + Base64.getEncoder().encodeToString(bytes);
                    add(new MomentsModels.Media(kind, url, actual, alt(node.path("alt").asText(""))), media, seen);
                }
            } catch (IllegalArgumentException ignored) { }
        } else if (node.path("url").isTextual())
            remote(node.path("url").asText(), mime, kind, node.path("alt").asText(""), media, seen);
    }

    private void resource(JsonNode node, String kind, List<MomentsModels.Media> media, Set<String> seen) {
        String mime = node.path("mimeType").asText("").toLowerCase(Locale.ROOT);
        if (!IMAGE_MIMES.contains(mime)) return;
        if (node.path("blob").isTextual()) {
            var image = mapper.createObjectNode().put("data", node.path("blob").asText()).put("mimeType", mime)
                    .put("alt", node.path("alt").asText(""));
            image(image, kind, media, seen);
        } else {
            String uri = node.path("uri").asText(node.path("url").asText(""));
            remote(uri, mime, kind, node.path("alt").asText(node.path("name").asText("")), media, seen);
        }
    }

    private void remote(String value, String mime, String kind, String description,
            List<MomentsModels.Media> media, Set<String> seen) {
        if (media.size() >= MAX_MEDIA || (!mime.isEmpty() && !IMAGE_MIMES.contains(mime.toLowerCase(Locale.ROOT)))) return;
        try {
            if (value == null || value.length() > 2048 || !value.equals(value.strip())
                    || value.codePoints().anyMatch(Character::isISOControl)) return;
            URI uri = URI.create(value);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null
                    || uri.getRawFragment() != null || uri.getPort() != -1 && uri.getPort() != 443) return;
            String host = uri.getHost();
            // DNS is validation only. This service never fetches image URLs or follows redirects.
            InetAddress[] addresses = resolver.resolve(host);
            if (addresses == null || addresses.length == 0 || Arrays.stream(addresses).anyMatch(address -> !publicAddress(address))) return;
            if (mime.isEmpty() && !uri.getPath().toLowerCase(Locale.ROOT).matches(".*\\.(?:png|jpe?g|gif|webp)$")) return;
            add(new MomentsModels.Media(kind, uri.toASCIIString(), mime.isEmpty() ? null : mime, alt(description)), media, seen);
        } catch (Exception ignored) { }
    }

    private void add(MomentsModels.Media value, List<MomentsModels.Media> media, Set<String> seen) {
        if (media.size() < MAX_MEDIA && seen.add(value.url())) media.add(value);
    }

    private String alt(String value) {
        String clean = value.replaceAll("[\\p{Cc}\\p{Cf}]", "").strip();
        return clean.length() > 160 ? clean.substring(0, 160) : clean;
    }

    /** Header validation plus bounded dimensions prevents SVG/script payloads and decompression bombs. */
    static String mime(byte[] bytes) {
        return validatedImageMime(bytes,MAX_IMAGE_BYTES);
    }
    /** Shared validation for bounded remote chat attachments; no URL or cookie is retained. */
    public static String validatedImageMime(byte[] bytes,int maximumBytes){
        if(bytes==null || maximumBytes<1 || maximumBytes>5*1024*1024)return null;
        String mime = headerMime(bytes,maximumBytes);
        if (mime == null || "image/webp".equals(mime)) return mime;
        // Standard Java codecs also reject truncated/fabricated PNG/JPEG/GIF payloads after the bounded header check.
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) return null;
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                if (!dimensions(reader.getWidth(0), reader.getHeight(0)) || reader.read(0) == null) return null;
                return mime;
            } finally { reader.dispose(); }
        } catch (Exception ignored) { return null; }
    }

    private static String headerMime(byte[] bytes,int maximumBytes) {
        if (bytes.length < 12 || bytes.length > maximumBytes) return null;
        if (bytes.length >= 33 && bytes[0] == (byte) 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71
                && bytes[4] == 13 && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10
                && ascii(bytes, 12, "IHDR") && dimensions(be32(bytes, 16), be32(bytes, 20))
                && ascii(bytes, bytes.length - 8, "IEND")) return "image/png";
        if (bytes.length >= 14 && (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a"))
                && bytes[bytes.length - 1] == 0x3b && dimensions(le16(bytes, 6), le16(bytes, 8))) return "image/gif";
        if (bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[bytes.length - 2] == (byte) 0xff
                && bytes[bytes.length - 1] == (byte) 0xd9) {
            for (int index = 2; index + 8 < bytes.length;) {
                if ((bytes[index] & 255) != 255) return null;
                int marker = bytes[index + 1] & 255;
                if (marker == 255) { index++; continue; }
                if (marker == 0xd9 || marker == 0xda) break;
                if (marker == 0x01 || marker >= 0xd0 && marker <= 0xd8) { index += 2; continue; }
                int length = be16(bytes, index + 2);
                if (length < 2 || index + length + 2 > bytes.length) return null;
                if (Set.of(0xc0, 0xc1, 0xc2).contains(marker)
                        && dimensions(be16(bytes, index + 7), be16(bytes, index + 5))) return "image/jpeg";
                index += length + 2;
            }
            return null;
        }
        if (bytes.length >= 26 && ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")
                && le32(bytes, 4) == bytes.length - 8 && webpPayload(bytes, 12, bytes.length, 0)) return "image/webp";
        return null;
    }

    /** Java has no bundled WebP decoder: require complete RIFF chunks and bounded actual raster/frame headers. */
    private static boolean webpPayload(byte[] bytes, int start, int end, int depth) {
        if (depth > 1) return false;
        boolean raster = false;
        for (int offset = start; offset < end;) {
            if (offset + 8 > end) return false;
            int size = le32(bytes, offset + 4), data = offset + 8;
            if (size < 0 || size > end - data) return false;
            if (ascii(bytes, offset, "VP8X")) {
                if (size != 10 || !dimensions(1 + le24(bytes, data + 4), 1 + le24(bytes, data + 7))) return false;
            } else if (ascii(bytes, offset, "VP8 ")) {
                if (size < 11 || bytes[data + 3] != (byte) 0x9d || bytes[data + 4] != 1 || bytes[data + 5] != 0x2a
                        || !dimensions(le16(bytes, data + 6) & 0x3fff, le16(bytes, data + 8) & 0x3fff)) return false;
                raster = true;
            } else if (ascii(bytes, offset, "VP8L")) {
                if (size < 6 || bytes[data] != 0x2f || (bytes[data + 4] & 0xe0) != 0
                        || !dimensions(1 + ((bytes[data + 1] & 255) | (bytes[data + 2] & 0x3f) << 8),
                                1 + ((bytes[data + 2] & 0xc0) >> 6 | (bytes[data + 3] & 255) << 2
                                        | (bytes[data + 4] & 0x0f) << 10))) return false;
                raster = true;
            } else if (ascii(bytes, offset, "ANMF")) {
                if (size < 24 || !dimensions(1 + le24(bytes, data + 6), 1 + le24(bytes, data + 9))
                        || !webpPayload(bytes, data + 16, data + size, depth + 1)) return false;
                raster = true;
            }
            int next = data + size + (size & 1);
            if (next > end) return false;
            offset = next;
        }
        return raster;
    }

    private static boolean dimensions(int width, int height) {
        return width > 0 && height > 0 && width <= 8192 && height <= 8192 && (long) width * height <= 16000000;
    }
    private static boolean ascii(byte[] bytes, int offset, String text) {
        byte[] expected = text.getBytes(StandardCharsets.US_ASCII);
        if (offset < 0 || offset + expected.length > bytes.length) return false;
        for (int index = 0; index < expected.length; index++) if (bytes[offset + index] != expected[index]) return false;
        return true;
    }
    private static int be16(byte[] value, int index) { return (value[index] & 255) << 8 | value[index + 1] & 255; }
    private static int le16(byte[] value, int index) { return value[index] & 255 | (value[index + 1] & 255) << 8; }
    private static int be32(byte[] value, int index) { return be16(value, index) << 16 | be16(value, index + 2); }
    private static int le24(byte[] value, int index) { return le16(value, index) | (value[index + 2] & 255) << 16; }
    private static int le32(byte[] value, int index) { return le24(value, index) | (value[index + 3] & 255) << 24; }

    static boolean publicAddress(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                || address.isSiteLocalAddress() || address.isMulticastAddress()) return false;
        byte[] bytes = address.getAddress();
        int first = bytes[0] & 255, second = bytes[1] & 255;
        if (bytes.length == 4) return !(first == 0 || first == 10 || first == 127 || first >= 224
                || first == 100 && second >= 64 && second <= 127 || first == 169 && second == 254
                || first == 172 && second >= 16 && second <= 31
                || first == 192 && (second == 168 || second == 0 || second == 2 || second == 88 && (bytes[2] & 255) == 99)
                || first == 198 && (second == 18 || second == 19 || second == 51)
                || first == 203 && second == 0 && (bytes[2] & 255) == 113);
        return bytes.length == 16 && (first & 0xe0) == 0x20
                && !(first == 0x20 && second == 0x01 && (bytes[2] & 255) < 2)
                && !(first == 0x20 && second == 0x01 && (bytes[2] & 255) == 0x0d && (bytes[3] & 255) == 0xb8)
                && !(first == 0x20 && second == 0x02)
                && !(first == 0x3f && second == 0xff && (bytes[2] & 0xf0) == 0);
    }

    private static String text(String value) { return value == null ? "" : value.trim(); }
    private Result notConfigured() { return new Result(List.of(), "not_configured", NOT_CONFIGURED); }
    private Result unavailable() { return new Result(List.of(), "unavailable", UNAVAILABLE); }
    @FunctionalInterface interface Resolver { InetAddress[] resolve(String host) throws Exception; }
}
