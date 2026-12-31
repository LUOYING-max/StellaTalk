package com.stellatalk.backend.tutorial;

import static org.junit.jupiter.api.Assertions.*;
import com.stellatalk.backend.common.ApiException;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.FileTime;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

class ApiTutorialServiceTest {
    @TempDir Path directory;
    ApiTutorialService service;
    JdbcTemplate jdbc;
    final Instant now = Instant.parse("2026-11-17T12:00:00Z");
    @BeforeEach void setup() {
        var source = new DriverManagerDataSource("jdbc:h2:mem:tutorial"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(new FileSystemResource("src/main/resources/db/migration/V20__api_configuration_tutorial.sql"),
                new FileSystemResource("src/main/resources/db/migration/V22__provider_configuration_tutorials.sql")).execute(source);
        jdbc = new JdbcTemplate(source);
        service = new ApiTutorialService(jdbc, new DataSourceTransactionManager(source), Clock.fixed(now,ZoneOffset.UTC), directory.toString());
    }
    static byte[] mp4() { byte[] bytes = new byte[32]; bytes[3]=24; System.arraycopy("ftypisom".getBytes(java.nio.charset.StandardCharsets.US_ASCII),0,bytes,4,8); return bytes; }
    ApiTutorialService.Tutorial upload(long revision) { byte[] bytes=mp4(); return service.upload("admin",revision,"video/mp4",bytes.length,new ByteArrayInputStream(bytes)); }
    String code(Runnable action) { return assertThrows(ApiException.class,action::run).getCode(); }
    @Test void tutorialIsHiddenUntilAnAdministratorUploadsAndPublishesIt() throws Exception {
        assertNull(service.published()); assertNull(service.admin().videoUrl());
        assertEquals("VALIDATION",code(()->service.save("admin",new ApiTutorialService.Settings(1L,"标题","",true))));
        var uploaded=upload(1); assertFalse(uploaded.enabled()); assertEquals(32,uploaded.byteSize()); assertNull(service.published());
        var enabled=service.save("operator",new ApiTutorialService.Settings(uploaded.revision()," 配置教程 ","创建密钥，然后选择模型",true));
        assertEquals("配置教程",enabled.title()); assertEquals(enabled,service.published());
        assertEquals("operator",jdbc.queryForObject("SELECT updated_by FROM api_configuration_tutorial WHERE provider_id='general'",String.class));
        var video=service.video(enabled.videoUrl().substring("/tutorial-videos/".length()));
        assertArrayEquals(mp4(),Files.readAllBytes(video.path()));
    }
    @Test void revisionChecksPreventAnotherAdminFromOverwritingTheVideoOrSettings() {
        var uploaded=upload(1);
        assertEquals("TUTORIAL_CHANGED",code(()->upload(1)));
        assertEquals("TUTORIAL_CHANGED",code(()->service.save("admin",new ApiTutorialService.Settings(1L,"stale","",true))));
        assertEquals(uploaded,service.admin());
    }
    @Test void replacedAndDisabledVideosCannotBeReadByTheirOldPublicUrl() {
        var first=upload(1); service.save("admin",new ApiTutorialService.Settings(first.revision(),"配置教程","",true));
        String old=first.videoUrl().substring(17);
        var replaced=upload(service.admin().revision()); assertTrue(replaced.enabled()); assertNotEquals(first.videoUrl(),replaced.videoUrl());
        assertEquals("NOT_FOUND",code(()->service.video(old)));
        service.save("admin",new ApiTutorialService.Settings(replaced.revision(),"配置教程","",false));
        assertNull(service.published()); assertEquals("NOT_FOUND",code(()->service.video(replaced.videoUrl().substring(17))));
    }
    @Test void anInterruptedOrInvalidUploadKeepsThePreviousVideoAndRemovesTemporaryFiles() throws Exception {
        var original=upload(1);
        assertEquals("VALIDATION",code(()->service.upload("admin",original.revision(),"video/mp4",6,new ByteArrayInputStream("<html>".getBytes()))));
        InputStream interrupted=new InputStream(){ @Override public int read() throws IOException { throw new IOException("disconnected"); } };
        assertEquals("TUTORIAL_UPLOAD_FAILED",code(()->service.upload("admin",original.revision(),"video/mp4",-1,interrupted)));
        assertEquals(original,service.admin());
        try(var files=Files.list(directory)){assertEquals(1,files.count());}
    }
    @Test void mimeCannotBeUsedToDisguiseHtmlOrAnUnsupportedContainer() {
        assertEquals("VALIDATION",code(()->service.upload("admin",1L,"text/html",32,new ByteArrayInputStream(mp4()))));
        assertEquals("VALIDATION",code(()->service.upload("admin",1L,"video/webm",32,new ByteArrayInputStream(mp4()))));
        assertEquals("VALIDATION",code(()->service.upload("admin",1L,"video/mp4",0,new ByteArrayInputStream(new byte[0]))));
        assertEquals("VALIDATION",code(()->service.upload("admin",1L,"video/mp4",33,new ByteArrayInputStream(mp4()))));
    }
    @Test void bothDeclaredAndChunkedUploadsAreBoundedTo100MiB() throws Exception {
        InputStream unreadable=new InputStream(){ @Override public int read(){fail("Oversized declared length must be rejected before reading");return -1;} };
        assertEquals("TUTORIAL_TOO_LARGE",code(()->service.upload("admin",1L,"video/mp4",ApiTutorialService.MAX_BYTES+1,unreadable)));
        InputStream chunked=new InputStream(){long left=ApiTutorialService.MAX_BYTES+1;
            @Override public int read(){return left-- > 0 ? 0 : -1;}
            @Override public int read(byte[] b,int off,int len){if(left==0)return -1;int n=(int)Math.min(left,len);Arrays.fill(b,off,off+n,(byte)0);left-=n;return n;}};
        assertEquals("TUTORIAL_TOO_LARGE",code(()->service.upload("admin",1L,"video/mp4",-1,chunked)));
        assertNull(service.admin().videoUrl());try(var files=Files.list(directory)){assertEquals(0,files.count());}
    }
    @Test void pathTraversalAndSymbolicLinksCannotExposeOtherFiles() throws Exception {
        var first=upload(1);service.save("admin",new ApiTutorialService.Settings(first.revision(),"教程","",true));
        for(String path:List.of("../secret.mp4","..%2fsecret.mp4","other.mp4","/etc/passwd"))assertEquals("NOT_FOUND",code(()->service.video(path)));
        Path video=directory.resolve(first.videoUrl().substring(17));Files.delete(video);
        assertEquals("NOT_FOUND",code(()->service.video(first.videoUrl().substring(17))));
    }
    @Test void cleanupRetainsTheActiveVideoAndRemovesOnlyOldUnreferencedUploads() throws Exception {
        var original=upload(1);Path old=directory.resolve(original.videoUrl().substring(17));
        Files.setLastModifiedTime(old,FileTime.from(now.minusSeconds(90000)));
        var second=upload(original.revision());assertTrue(Files.exists(old));
        upload(second.revision());assertFalse(Files.exists(old));
    }
    @Test void providersHaveIndependentVideosSettingsAndRevisions() {
        var legacy = upload(1);
        var first = service.upload("admin", "deepseek", 1L, "video/mp4", 32, new ByteArrayInputStream(mp4()));
        service.save("admin", "deepseek", new ApiTutorialService.Settings(first.revision(), "DeepSeek 教程", "", true));
        var other = service.upload("admin", "kimi", 1L, "video/mp4", 32, new ByteArrayInputStream(mp4()));
        assertEquals(legacy, service.admin()); assertEquals(1, service.admin("doubao").revision()); assertFalse(other.enabled());
        assertEquals(List.of("deepseek"), service.publishedProviders().stream().map(ApiTutorialService.Tutorial::providerId).toList());
        assertEquals("VALIDATION", code(() -> service.admin("../unknown")));
        assertEquals("VALIDATION", code(() -> service.delete("admin", "unknown", 1L)));
    }
    @Test void deletionRevokesUrlAndRejectsStaleRevisionWithoutAffectingOtherProviders() {
        var first = service.upload("admin", "deepseek", 1L, "video/mp4", 32, new ByteArrayInputStream(mp4()));
        var published = service.save("admin", "deepseek", new ApiTutorialService.Settings(first.revision(), "教程", "", true));
        var other = service.upload("admin", "kimi", 1L, "video/mp4", 32, new ByteArrayInputStream(mp4()));
        assertEquals("TUTORIAL_CHANGED", code(() -> service.delete("admin", "deepseek", first.revision())));
        var deleted = service.delete("operator", "deepseek", published.revision());
        assertNull(deleted.videoUrl()); assertNull(deleted.mimeType()); assertEquals(0, deleted.byteSize()); assertFalse(deleted.enabled());
        assertEquals(published.revision() + 1, deleted.revision()); assertTrue(service.publishedProviders().isEmpty());
        assertEquals("NOT_FOUND", code(() -> service.video(first.videoUrl().substring(17))));
        assertEquals("TUTORIAL_CHANGED", code(() -> service.delete("admin", "deepseek", published.revision())));
        assertEquals(other, service.admin("kimi"));
    }
    @Test void cleanupPreservesOtherCategoriesIncludingHiddenVideos() throws Exception {
        var first = service.upload("admin", "deepseek", 1L, "video/mp4", 32, new ByteArrayInputStream(mp4()));
        Path path = directory.resolve(first.videoUrl().substring(17));
        Files.setLastModifiedTime(path, FileTime.from(now.minusSeconds(90000)));
        upload(1); assertTrue(Files.exists(path));
        service.delete("admin", "deepseek", first.revision());
        upload(service.admin().revision()); assertFalse(Files.exists(path));
    }
}
