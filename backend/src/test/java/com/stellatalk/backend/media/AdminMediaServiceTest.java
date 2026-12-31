package com.stellatalk.backend.media;

import static com.stellatalk.backend.media.AdminMediaModels.*;
import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;

class AdminMediaServiceTest {
    private static final String PACK="character-dusk-star";
    private static final Clock CLOCK=Clock.fixed(Instant.parse("2026-11-16T08:00:00Z"),ZoneOffset.UTC);
    @TempDir Path directory;
    private final ObjectMapper mapper=new ObjectMapper().findAndRegisterModules();
    private JdbcTemplate jdbc;
    private AdminMediaService service;
    private String png;

    @BeforeEach void setup()throws Exception{
        var source=new DriverManagerDataSource("jdbc:h2:mem:media"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new FileSystemResource("src/main/resources/db/migration/V16__administrator_media_library.sql"),
                new FileSystemResource("src/main/resources/db/migration/V24__builtin_media_overrides_and_pets.sql"),
                new FileSystemResource("src/main/resources/db/migration/V27__male_character_media_slots.sql")).execute(source);
        jdbc=new JdbcTemplate(source);service=fresh();png=image("png",1);
        writeBase(1);
    }
    private AdminMediaService fresh(){return new AdminMediaService(jdbc,mapper,CLOCK,directory.toString());}
    private SaveRequest request(String url,Long revision){return new SaveRequest(PACK,"image"," 开心聚会 "," 日常 ",List.of("开心"," 聚会 "),url,revision);}
    private void writeBase(int count)throws Exception{
        var root=mapper.createObjectNode().put("version",1);var pack=root.putArray("packs").addObject().put("id",PACK).put("name","暮星");
        var items=pack.putArray("items");
        for(int i=0;i<count;i++)items.addObject().put("id","image-original-"+i).put("kind","image").put("name","原有图片").put("category","日常")
                .put("url","/media-packs/"+PACK+"/images/original-"+i+".webp").putArray("tags").add("日常");
        root.putArray("groups");Files.writeString(directory.resolve("manifest.json"),root.toString());
    }
    private static String image(String type,int pixel)throws Exception{
        var image=new BufferedImage(2,3,type.equals("jpeg")?BufferedImage.TYPE_INT_RGB:BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0,0,0xff000000|pixel);ByteArrayOutputStream bytes=new ByteArrayOutputStream();assertTrue(ImageIO.write(image,type,bytes));
        return "data:image/"+type+";base64,"+Base64.getEncoder().encodeToString(bytes.toByteArray());
    }
    private void code(String expected,Runnable action){assertEquals(expected,assertThrows(ApiException.class,action::run).getCode());}

    @Test void persistentLifecycleKeepsDraftPrivateMergesPublishedAndWithdrawsWithoutModifyingDisk()throws Exception{
        String disk=Files.readString(directory.resolve("manifest.json"));
        Item draft=service.create("admin-a",request(png,null));
        assertEquals("draft",draft.status());assertNull(draft.url());assertEquals(1,draft.revision());assertEquals("开心聚会",draft.name());
        assertEquals(2,draft.width());assertEquals(3,draft.height());assertEquals(List.of("开心","聚会"),draft.tags());
        assertEquals(draft,fresh().get(draft.id()));assertEquals(1,service.manifest().path("packs").get(0).path("items").size());
        assertArrayEquals(Base64.getDecoder().decode(png.split(",")[1]),service.content(draft.id()).bytes());
        code("NOT_FOUND",()->service.publicContent(PACK,"images","admin-"+draft.id()+".png",null));
        Item live=service.publish("admin-a",draft.id(),1L);assertEquals(2,live.revision());assertNotNull(live.url());
        var manifest=fresh().manifest();assertTrue(manifest.has("groups"));assertEquals(2,manifest.path("packs").get(0).path("items").size());
        assertEquals("admin-"+draft.id(),manifest.path("packs").get(0).path("items").get(1).path("id").asText());
        assertEquals(live.sha256(),service.publicContent(PACK,"images","admin-"+draft.id()+".png",live.sha256().substring(0,12)).sha256());
        code("MEDIA_PUBLISHED",()->service.update("admin-a",live.id(),request(null,2L)));
        code("MEDIA_PUBLISHED",()->service.delete(live.id(),2L));
        Item withdrawn=service.withdraw("admin-b",live.id(),2L);assertEquals("withdrawn",withdrawn.status());assertEquals(3,withdrawn.revision());
        assertEquals(1,service.manifest().path("packs").get(0).path("items").size());
        code("NOT_FOUND",()->service.publicContent(PACK,"images","admin-"+live.id()+".png",null));
        Item edited=service.update("admin-b",live.id(),request(null,3L));assertEquals(4,edited.revision());
        assertEquals(live.sha256(),edited.sha256());service.delete(live.id(),4L);code("NOT_FOUND",()->service.content(live.id()));
        assertEquals(disk,Files.readString(directory.resolve("manifest.json")));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM administrator_media",Integer.class));
    }

    @Test void duplicateHashAndStaleRevisionsDoNotOverwriteData()throws Exception{
        Item item=service.create("admin",request(png,null));
        code("MEDIA_DUPLICATE",()->service.create("admin",request(png,null)));
        code("MEDIA_CONFLICT",()->service.update("admin",item.id(),request(null,0L)));
        code("MEDIA_CONFLICT",()->service.publish("admin",item.id(),null));
        code("MEDIA_CONFLICT",()->service.delete(item.id(),0L));
        code("MEDIA_NOT_PUBLISHED",()->service.withdraw("admin",item.id(),1L));
        assertEquals(item,service.get(item.id()));
        Item other=service.create("admin",new SaveRequest(PACK,"sticker","另一类型","日常",List.of("开心"),png,null));
        assertNotEquals(item.id(),other.id());
        Item jpeg=service.update("admin",item.id(),request(image("jpeg",2),1L));
        assertEquals("image/jpeg",jpeg.mimeType());assertNotEquals(item.sha256(),jpeg.sha256());
    }

    @Test void realRasterValidationRejectsMismatchedTruncatedOversizeAndDangerousContent()throws Exception{
        for(String invalid:List.of("data:image/svg+xml;base64,PHN2Zz4=",png.replace("image/png","image/jpeg"),
                "data:image/png;base64,iVBORw0KGgo=","https://example.test/x.png","data:image/png;base64,"+"A".repeat(200_000)))
            code("MEDIA_INVALID_IMAGE",()->service.create("admin",request(invalid,null)));
        byte[] b=Base64.getDecoder().decode(png.split(",")[1]);b[16]=0x7f;
        code("MEDIA_INVALID_IMAGE",()->service.create("admin",request("data:image/png;base64,"+Base64.getEncoder().encodeToString(b),null)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM administrator_media",Integer.class));
    }

    @Test void supportsRealLossyAndLosslessStaticWebpAndRejectsAnimatedOrBrokenRiffChunks(){
        // Independent 2x3 lossless-alpha and lossy fixtures generated by libwebp.
        List<String> fixtures=List.of("UklGRhwAAABXRUJQVlA4TA8AAAAvAYAAEAcQ/Y8CBiKi/wEA",
                "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAMAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=");
        for(String encoded:fixtures){
            var parsed=AdminMediaImages.parse("data:image/webp;base64,"+encoded);assertEquals(2,parsed.width());assertEquals(3,parsed.height());
            byte[] bytes=Base64.getDecoder().decode(encoded);bytes[4]++;
            code("MEDIA_INVALID_IMAGE",()->AdminMediaImages.parse("data:image/webp;base64,"+Base64.getEncoder().encodeToString(bytes)));
        }
        byte[] animation=Base64.getDecoder().decode(fixtures.getFirst());
        System.arraycopy("ANIM".getBytes(java.nio.charset.StandardCharsets.US_ASCII),0,animation,12,4);
        code("MEDIA_INVALID_IMAGE",()->AdminMediaImages.parse("data:image/webp;base64,"+Base64.getEncoder().encodeToString(animation)));
    }

    @Test void extendedWebpRejectsReservedBitsDuplicateHeadersBitstreamsAndTrailingFragments(){
        byte[] original=Base64.getDecoder().decode("UklGRhwAAABXRUJQVlA4TA8AAAAvAYAAEAcQ/Y8CBiKi/wEA");
        byte[] extended=new byte[original.length+18];System.arraycopy(original,0,extended,0,12);
        System.arraycopy(new byte[]{86,80,56,88,10,0,0,0,16,0,0,0,1,0,0,2,0,0},0,extended,12,18);
        System.arraycopy(original,12,extended,30,original.length-12);fixRiff(extended);
        assertEquals(2,AdminMediaImages.parse(webp(extended)).width());
        List<byte[]> invalid=new ArrayList<>();
        byte[] animation=extended.clone();animation[20]|=2;invalid.add(animation);
        byte[] reserved=extended.clone();reserved[20]|=1;invalid.add(reserved);
        byte[] reservedByte=extended.clone();reservedByte[21]=1;invalid.add(reservedByte);
        byte[] trailing=Arrays.copyOf(extended,extended.length+3);fixRiff(trailing);invalid.add(trailing);
        byte[] duplicateHeader=Arrays.copyOf(extended,extended.length+18);System.arraycopy(extended,12,duplicateHeader,extended.length,18);fixRiff(duplicateHeader);invalid.add(duplicateHeader);
        byte[] duplicateStream=Arrays.copyOf(original,original.length+original.length-12);System.arraycopy(original,12,duplicateStream,original.length,original.length-12);fixRiff(duplicateStream);invalid.add(duplicateStream);
        byte[] headerOnly=Arrays.copyOf(original,26);headerOnly[16]=5;fixRiff(headerOnly);invalid.add(headerOnly);
        byte[] truncated=Arrays.copyOf(original,original.length-2);fixRiff(truncated);invalid.add(truncated);
        for(byte[] bytes:invalid)code("MEDIA_INVALID_IMAGE",()->AdminMediaImages.parse(webp(bytes)));
    }
    private static void fixRiff(byte[] bytes){java.nio.ByteBuffer.wrap(bytes,4,4).order(java.nio.ByteOrder.LITTLE_ENDIAN).putInt(bytes.length-8);}
    private static String webp(byte[] bytes){return "data:image/webp;base64,"+Base64.getEncoder().encodeToString(bytes);}

    @Test void boundsMetadataFiltersAndPaginationAndSearchTreatsPercentLiterally(){
        for(SaveRequest request:Arrays.asList(null,new SaveRequest(null,"image","图","日常",List.of("标签"),png,null),
                new SaveRequest("../../other","image","图","日常",List.of("标签"),png,null),
                new SaveRequest(PACK,"gif","图","日常",List.of("标签"),png,null),
                new SaveRequest(PACK,"image"," ","日常",List.of("标签"),png,null),
                new SaveRequest(PACK,"image","图","日常",List.of(),png,null),
                new SaveRequest(PACK,"image","图","日常",Collections.singletonList(null),png,null)))
            code("VALIDATION",()->service.create("admin",request));
        service.create("admin",request(png,null));
        assertEquals(1,service.list(PACK,"image","draft","聚会",0,24).total());
        assertEquals(1,service.list(PACK,"image","draft","日常",0,24).total());
        assertEquals(0,service.list("","","","%",0,24).total());
        assertEquals(0,service.list("","sticker","","",0,24).total());
        for(int[] bounds:new int[][]{{-1,24},{0,0},{0,101},{100001,24}})
            code("VALIDATION",()->service.list("","","","",bounds[0],bounds[1]));
        code("VALIDATION",()->service.list("","","oops","",0,24));
        code("NOT_FOUND",()->service.get("../wrong"));
    }

    @Test void newMaleCharactersHaveEmptySlotsAndPublishTheirOwnPicturesAndStickers(){
        var maleNames=Map.ofEntries(
                Map.entry("character-jiangshu","江述"),Map.entry("character-luzhi","陆执"),
                Map.entry("character-xieguanlan","谢观澜"),Map.entry("character-knight","圣骑士"),
                Map.entry("character-mage","大法师"),Map.entry("character-demonlord","魔王"),
                Map.entry("character-dragknight","龙骑士"),Map.entry("character-elfprince","精灵王子"),
                Map.entry("character-priest","神官"),Map.entry("character-assassin","刺客"),Map.entry("character-king","国王"));
        var slots=(List<Map<String,Object>>)service.packs().get("items");
        assertEquals(24,slots.size());
        for(var entry:maleNames.entrySet()){
            String id=entry.getKey();
            var slot=slots.stream().filter(item->item.get("id").equals(id)).findFirst().orElseThrow();
            assertEquals(entry.getValue(),slot.get("name"));
            assertEquals(0,slot.get("imageCount"));assertEquals(0,slot.get("stickerCount"));
            assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM administrator_media_pack_locks WHERE pack_id=?",Integer.class,id));
            for(String kind:List.of("image","sticker")){
                Item draft=service.create("admin",new SaveRequest(id,kind,"新素材","日常",List.of("问候"),png,null));
                assertEquals(1,service.list(id,kind,"draft","",0,24).total());
                Item live=service.publish("admin",draft.id(),1L);
                assertTrue(live.url().startsWith("/media-packs/"+id+"/"));
            }
            var pack=java.util.stream.StreamSupport.stream(service.manifest().path("packs").spliterator(),false)
                    .filter(item->item.path("id").asText().equals(id)).findFirst().orElseThrow();
            assertEquals(entry.getValue(),pack.path("name").asText());assertEquals(2,pack.path("items").size());
        }
        assertEquals(1,service.manifest().path("packs").get(0).path("items").size());
    }

    @Test void publicationEnforcesCombinedDiskAndAdministratorCapacityAndReportsReadonlyCounts()throws Exception{
        writeBase(400);Item item=service.create("admin",request(png,null));
        code("MEDIA_CAPACITY",()->service.publish("admin",item.id(),1L));assertEquals("draft",service.get(item.id()).status());
        var packs=(List<Map<String,Object>>)service.packs().get("items");assertEquals(24,packs.size());
        assertEquals(400,packs.stream().filter(p->p.get("id").equals(PACK)).findFirst().orElseThrow().get("imageCount"));
        writeBase(399);service.publish("admin",item.id(),1L);assertEquals(400,service.manifest().path("packs").get(0).path("items").size());
    }

    @Test void realTransactionsSerializeTwoPublishersCompetingForTheLastPackSlot()throws Exception{
        writeBase(399);Item first=service.create("admin-a",request(png,null));
        Item second=service.create("admin-b",request(image("png",2),null));
        var transactions=new TransactionTemplate(new DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource())));
        var start=new java.util.concurrent.CountDownLatch(1);var executor=java.util.concurrent.Executors.newFixedThreadPool(2);
        try{
            List<java.util.concurrent.Future<String>> outcomes=new ArrayList<>();
            for(Item item:List.of(first,second))outcomes.add(executor.submit(()->{
                start.await();try{return transactions.execute(status->{service.publish("admin",item.id(),1L);return "published";});}
                catch(ApiException conflict){return conflict.getCode();}
            }));
            start.countDown();List<String> results=new ArrayList<>();
            for(var outcome:outcomes)results.add(outcome.get(10,java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(1,Collections.frequency(results,"published"));assertEquals(1,Collections.frequency(results,"MEDIA_CAPACITY"));
            assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM administrator_media WHERE status='published'",Integer.class));
            assertEquals(400,service.manifest().path("packs").get(0).path("items").size());
        }finally{executor.shutdownNow();}
    }

    @Test void publicImagesRequireExactPublishedRoleKindExtensionAndContentHash(){
        Item live=service.publish("admin",service.create("admin",request(png,null)).id(),1L);
        for(String[] values:new String[][]{{"character-neon-chime","images","png",live.sha256().substring(0,12)},
                {PACK,"stickers","png",live.sha256().substring(0,12)},{PACK,"images","jpg",live.sha256().substring(0,12)},
                {PACK,"images","png","000000000000"}})
            code("NOT_FOUND",()->service.publicContent(values[0],values[1],"admin-"+live.id()+"."+values[2],values[3]));
    }

    @Test void missingDiskManifestSupportsNewInstallButInvalidExistingCatalogFailsClosed()throws Exception{
        Files.delete(directory.resolve("manifest.json"));assertEquals(0,service.manifest().path("packs").size());
        Item item=service.create("admin",request(png,null));service.publish("admin",item.id(),1L);
        assertEquals(PACK,service.manifest().path("packs").get(0).path("id").asText());
        Files.writeString(directory.resolve("manifest.json"),"{broken");
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE,assertThrows(ApiException.class,()->service.manifest()).getStatus());
    }
}
