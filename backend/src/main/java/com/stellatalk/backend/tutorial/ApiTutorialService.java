package com.stellatalk.backend.tutorial;

import com.stellatalk.backend.common.ApiException;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** One operator-owned tutorial. Videos stream to disk; uploads never allocate an entire video in memory. */
@Service
public class ApiTutorialService {
    public static final long MAX_BYTES = 100L * 1024 * 1024;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Path directory;
    private final Clock clock;
    public ApiTutorialService(JdbcTemplate jdbc, PlatformTransactionManager transactions, Clock clock,
            @Value("${app.tutorials.directory:./.local/tutorial-videos}") String directory) {
        this.jdbc = jdbc; this.tx = new TransactionTemplate(transactions); this.clock = clock;
        this.directory = Path.of(directory).toAbsolutePath().normalize();
    }
    public record Tutorial(long revision, String title, String description, boolean enabled,
            String videoUrl, String mimeType, long byteSize, Instant updatedAt) {}
    public record Settings(Long revision, String title, String description, boolean enabled) {}
    public record Video(Path path, String mimeType, long size, String filename) {}

    public Tutorial admin() { return read(false); }
    public Tutorial published() {
        Tutorial value = admin();
        return value.enabled() && value.videoUrl() != null ? value : null;
    }
    public Tutorial save(String actor, Settings input) {
        if (input == null || input.title() == null || input.title().isBlank() || input.title().strip().length() > 80
                || input.description() == null || input.description().strip().length() > 1000) throw invalid("请填写 1–80 字的标题，说明最多 1000 字。");
        return tx.execute(status -> {
            Tutorial current = read(true); revision(current, input.revision());
            if (input.enabled() && current.videoUrl() == null) throw invalid("请先上传教程视频，再开启展示。");
            jdbc.update("UPDATE api_configuration_tutorial SET title=?,description=?,enabled=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=1",
                    input.title().strip(), input.description().strip(), input.enabled(), Timestamp.from(clock.instant()), actor);
            return read(false);
        });
    }
    public Tutorial upload(String actor, Long expected, String contentType, long declaredLength, InputStream input) {
        revision(admin(), expected);
        String mime = contentType == null ? "" : contentType.split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
        if (!Set.of("video/mp4", "video/webm").contains(mime)) throw invalid("仅支持 MP4 或 WebM 视频。");
        if (declaredLength > MAX_BYTES) throw tooLarge();
        Path temporary = null;
        try {
            Files.createDirectories(directory);
            if (Files.isSymbolicLink(directory)) throw new IOException("Invalid storage directory");
            cleanup();
            temporary = Files.createTempFile(directory, "upload-", ".part");
            long size = 0;
            try (OutputStream output = Files.newOutputStream(temporary)) {
                byte[] buffer = new byte[64 * 1024]; int length;
                while ((length = input.read(buffer)) != -1) {
                    size += length; if (size > MAX_BYTES) throw tooLarge();
                    output.write(buffer, 0, length);
                }
            }
            if (size == 0 || declaredLength >= 0 && size != declaredLength) throw invalid("视频内容为空或上传未完成，请重新上传。");
            validateVideo(temporary, mime);
            String filename = UUID.randomUUID() + (mime.equals("video/mp4") ? ".mp4" : ".webm");
            Path target = directory.resolve(filename);
            try { Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE); }
            catch (AtomicMoveNotSupportedException ignored) { Files.move(temporary, target); }
            long bytes = size;
            // A failed/uncertain commit leaves only an unreferenced file, cleaned after 24h; never delete a possibly committed video.
            return tx.execute(status -> {
                revision(read(true), expected);
                jdbc.update("UPDATE api_configuration_tutorial SET filename=?,mime_type=?,byte_size=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=1",
                        filename, mime, bytes, Timestamp.from(clock.instant()), actor);
                return read(false);
            });
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "TUTORIAL_UPLOAD_FAILED", "视频上传未完成，请检查连接后重试；原视频保持可用。");
        } finally {
            if (temporary != null) try { Files.deleteIfExists(temporary); } catch (IOException ignored) { }
        }
    }
    public Video video(String filename) {
        if (filename == null || !filename.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\\.(mp4|webm)")) throw missing();
        Tutorial current = published();
        if (current == null || !("/tutorial-videos/" + filename).equals(current.videoUrl())) throw missing();
        Path path = directory.resolve(filename).normalize();
        if (!path.startsWith(directory) || Files.isSymbolicLink(path) || !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw missing();
        return new Video(path, current.mimeType(), current.byteSize(), filename);
    }
    private Tutorial read(boolean locked) {
        return jdbc.queryForObject("SELECT * FROM api_configuration_tutorial WHERE id=1" + (locked ? " FOR UPDATE" : ""), (rs, n) ->
                new Tutorial(rs.getLong("revision"), rs.getString("title"), rs.getString("description"), rs.getBoolean("enabled"),
                        rs.getString("filename") == null ? null : "/tutorial-videos/" + rs.getString("filename"), rs.getString("mime_type"),
                        rs.getLong("byte_size"), rs.getTimestamp("updated_at").toInstant()));
    }
    private static void validateVideo(Path path, String mime) throws IOException {
        byte[] prefix;
        try (var input = Files.newInputStream(path)) { prefix = input.readNBytes(4096); }
        boolean mp4 = prefix.length >= 24 && prefix[4] == 'f' && prefix[5] == 't' && prefix[6] == 'y' && prefix[7] == 'p';
        boolean webm = prefix.length >= 16 && (prefix[0] & 255) == 0x1a && (prefix[1] & 255) == 0x45
                && (prefix[2] & 255) == 0xdf && (prefix[3] & 255) == 0xa3 && new String(prefix, StandardCharsets.ISO_8859_1).contains("webm");
        if (!(mime.equals("video/mp4") ? mp4 : webm)) throw invalid("文件内容与视频格式不符，请上传有效的 MP4 或 WebM 文件。");
    }
    private void cleanup() throws IOException {
        String active = admin().videoUrl();
        long cutoff = clock.instant().minusSeconds(86400).toEpochMilli();
        try (var files = Files.list(directory)) {
            for (Path path : files.toList()) {
                String name = path.getFileName().toString();
                if (name.matches("([a-f0-9-]{36}\\.(mp4|webm)|upload-[a-zA-Z0-9-]+\\.part)")
                        && !("/tutorial-videos/" + name).equals(active) && !Files.isSymbolicLink(path)
                        && Files.isRegularFile(path) && Files.getLastModifiedTime(path).toMillis() < cutoff) {
                    try { Files.deleteIfExists(path); } catch (IOException ignored) { }
                }
            }
        }
    }
    private static void revision(Tutorial current, Long expected) {
        if (expected == null || expected != current.revision()) throw new ApiException(HttpStatus.CONFLICT, "TUTORIAL_CHANGED", "教程已被其他管理员更新，请刷新后重试。");
    }
    private static ApiException invalid(String message) { return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", message); }
    private static ApiException tooLarge() { return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "TUTORIAL_TOO_LARGE", "视频不能超过 100 MiB，请压缩后上传。"); }
    private static ApiException missing() { return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "教程视频暂未开放或已更换，请刷新页面。"); }
}
