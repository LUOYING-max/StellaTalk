package com.stellatalk.backend.feedback;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.moments.MomentsMediaService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;

/** Bounded inline images for the user/official feedback conversation. */
final class FeedbackImages {
    static final int MAX_ATTACHMENTS = 4;
    static final int MAX_IMAGE_BYTES = 384 * 1024;
    private static final int MAX_DATA_URL = ((MAX_IMAGE_BYTES + 2) / 3) * 4 + 64;
    private static final Pattern DATA = Pattern.compile("^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$");
    private static final Set<Integer> JPEG_FRAMES = Set.of(0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
            0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf);

    record Image(byte[] bytes, String mime, int width, int height, String sha256) {
        String dataUrl() {
            return "data:" + mime + ";base64," + Base64.getEncoder().encodeToString(bytes);
        }
    }

    private FeedbackImages() { }

    static Image parse(String dataUrl) {
        if (dataUrl == null || dataUrl.length() > MAX_DATA_URL) throw invalid();
        var match = DATA.matcher(dataUrl);
        if (!match.matches() || match.group(2).length() % 4 != 0) throw invalid();
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(match.group(2));
        } catch (IllegalArgumentException failure) {
            throw invalid();
        }
        if (bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES
                || !Base64.getEncoder().encodeToString(bytes).equals(match.group(2))) throw invalid();
        String declared = match.group(1);
        String mime = MomentsMediaService.validatedImageMime(bytes, MAX_IMAGE_BYTES);
        if (mime == null || !mime.equals(declared)) throw invalid();
        int[] dimensions = dimensions(mime, bytes);
        if (dimensions[0] < 1 || dimensions[1] < 1 || dimensions[0] > 4096 || dimensions[1] > 4096
                || (long) dimensions[0] * dimensions[1] > 16_000_000) throw invalid();
        try {
            return new Image(bytes, mime, dimensions[0], dimensions[1],
                    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static int[] dimensions(String mime, byte[] b) {
        if (mime.equals("image/png")) return new int[] {be32(b, 16), be32(b, 20)};
        if (mime.equals("image/gif")) return new int[] {le16(b, 6), le16(b, 8)};
        if (mime.equals("image/jpeg")) {
            for (int index = 2; index + 8 < b.length;) {
                if ((b[index] & 255) != 255) return new int[2];
                int marker = b[index + 1] & 255;
                if (marker == 255) { index++; continue; }
                if (marker == 0xd9 || marker == 0xda) break;
                if (marker == 0x01 || marker >= 0xd0 && marker <= 0xd8) { index += 2; continue; }
                int length = be16(b, index + 2);
                if (length < 2 || index + length + 2 > b.length) return new int[2];
                if (JPEG_FRAMES.contains(marker)) return new int[] {be16(b, index + 7), be16(b, index + 5)};
                index += length + 2;
            }
            return new int[2];
        }
        if (mime.equals("image/webp")) return webpDimensions(b);
        return new int[2];
    }

    private static int[] webpDimensions(byte[] b) {
        for (int offset = 12; offset + 8 <= b.length;) {
            String type = ascii(b, offset, 4);
            int size = le32(b, offset + 4);
            int data = offset + 8;
            if (size < 0 || size > b.length - data) return new int[2];
            if (type.equals("VP8X") && size == 10)
                return new int[] {1 + le24(b, data + 4), 1 + le24(b, data + 7)};
            if (type.equals("VP8 ") && size >= 11 && b[data + 3] == (byte) 0x9d
                    && b[data + 4] == 1 && b[data + 5] == 0x2a)
                return new int[] {le16(b, data + 6) & 0x3fff, le16(b, data + 8) & 0x3fff};
            if (type.equals("VP8L") && size >= 5 && b[data] == 0x2f)
                return new int[] {((b[data + 2] & 0x3f) << 8 | (b[data + 1] & 255)) + 1,
                        (((b[data + 4] & 0x0f) << 10) | ((b[data + 3] & 255) << 2)
                                | ((b[data + 2] & 0xc0) >> 6)) + 1};
            offset = data + size;
        }
        return new int[2];
    }

    private static String ascii(byte[] bytes, int offset, int length) {
        return new String(bytes, offset, length, StandardCharsets.US_ASCII);
    }

    private static int be16(byte[] b, int i) { return (b[i] & 255) << 8 | (b[i + 1] & 255); }

    private static int be32(byte[] b, int i) {
        return (b[i] & 255) << 24 | (b[i + 1] & 255) << 16 | (b[i + 2] & 255) << 8 | (b[i + 3] & 255);
    }

    private static int le16(byte[] b, int i) { return (b[i] & 255) | (b[i + 1] & 255) << 8; }

    private static int le24(byte[] b, int i) {
        return (b[i] & 255) | (b[i + 1] & 255) << 8 | (b[i + 2] & 255) << 16;
    }

    private static int le32(byte[] b, int i) {
        return (b[i] & 255) | (b[i + 1] & 255) << 8 | (b[i + 2] & 255) << 16 | (b[i + 3] & 255) << 24;
    }

    static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION",
                "图片格式无效或过大，请选择 JPEG、PNG、WebP 或 GIF（单张不超过 384 KiB）。");
    }
}
