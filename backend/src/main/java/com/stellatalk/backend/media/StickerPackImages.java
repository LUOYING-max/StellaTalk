package com.stellatalk.backend.media;

import com.stellatalk.backend.common.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.HexFormat;
import javax.imageio.ImageIO;
import org.springframework.http.HttpStatus;

/** The administrator importer flattens animations; operator-supplied base packs may retain GIF. */
final class StickerPackImages {
    static final int MAX_BYTES = 512 * 1024;
    static final int MAX_DATA_URL = ((MAX_BYTES + 2) / 3) * 4 + 32;
    private StickerPackImages() { }

    static AdminMediaImages.Image parse(String source) {
        if (source == null || source.length() > MAX_DATA_URL) throw invalid();
        try {
            var image = AdminMediaImages.parsePet(source);
            if (image.bytes().length > MAX_BYTES) throw invalid();
            return image;
        } catch (ApiException failure) { throw invalid(); }
    }

    static AdminMediaImages.Image disk(byte[] bytes, String mime) {
        if (bytes.length == 0 || bytes.length > MAX_BYTES) throw invalid();
        if (!"image/gif".equals(mime))
            return parse("data:" + mime + ";base64," + Base64.getEncoder().encodeToString(bytes));
        if (bytes.length < 14 || bytes[0] != 'G' || bytes[1] != 'I' || bytes[2] != 'F'
                || bytes[3] != '8' || (bytes[4] != '7' && bytes[4] != '9') || bytes[5] != 'a'
                || bytes[bytes.length - 1] != 0x3b) throw invalid();
        int width = (bytes[6] & 255) | ((bytes[7] & 255) << 8);
        int height = (bytes[8] & 255) | ((bytes[9] & 255) << 8);
        if (width < 1 || height < 1 || width > 2048 || height > 2048) throw invalid();
        try (var stream = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReadersByFormatName("gif");
            if (!readers.hasNext()) throw invalid();
            var reader = readers.next();
            try {
                reader.setInput(stream);
                int frames = reader.getNumImages(true);
                if (frames < 1 || frames > 200) throw invalid();
                // Decode each bounded frame so a valid header cannot conceal a broken file.
                for (int n = 0; n < frames; n++) {
                    if (reader.getWidth(n) > width || reader.getHeight(n) > height
                            || (long) width * height * frames > 40_000_000) throw invalid();
                    reader.read(n);
                }
            } finally { reader.dispose(); }
        } catch (IOException | RuntimeException failure) { throw invalid(); }
        return new AdminMediaImages.Image(bytes, mime, width, height, hash(bytes));
    }

    static String hash(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    static String extension(String mime) {
        return switch (mime) {
            case "image/png" -> "png";
            case "image/jpeg" -> "jpg";
            case "image/webp" -> "webp";
            case "image/gif" -> "gif";
            default -> throw invalid();
        };
    }
    static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "STICKER_INVALID_IMAGE",
                "表情成品须为静态 PNG、JPEG 或 WebP，且不超过 512 KiB、2048×2048 像素。");
    }
}
