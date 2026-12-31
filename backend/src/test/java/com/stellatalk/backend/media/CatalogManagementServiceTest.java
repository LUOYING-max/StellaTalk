package com.stellatalk.backend.media;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;

class CatalogManagementServiceTest {
    static final String PACK="character-dusk-star",ID="image-original";
    @TempDir Path directory;
    final ObjectMapper mapper=new ObjectMapper().findAndRegisterModules();
    JdbcTemplate jdbc;
    BuiltinMediaService builtins;
    AdminMediaService media;
    AdminPetService pets;
    TransactionTemplate tx;
    String png;
    @BeforeEach void setup()throws Exception{
        var source=new DriverManagerDataSource("jdbc:h2:mem:catalog"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new FileSystemResource("src/main/resources/db/migration/V16__administrator_media_library.sql"),new FileSystemResource("src/main/resources/db/migration/V24__builtin_media_overrides_and_pets.sql"),new FileSystemResource("src/main/resources/db/migration/V29__pet_layout_and_builtin_names.sql")).execute(source);
        jdbc=new JdbcTemplate(source);tx=new TransactionTemplate(new DataSourceTransactionManager(source));
        media=new AdminMediaService(jdbc,mapper,Clock.systemUTC(),directory.toString());builtins=new BuiltinMediaService(jdbc,mapper,Clock.systemUTC(),directory.toString(),media);pets=new AdminPetService(jdbc,mapper,Clock.systemUTC());
        png=image(2,3,1);Path folder=directory.resolve(PACK+"/images");Files.createDirectories(folder);Files.write(folder.resolve("original.png"),Base64.getDecoder().decode(png.split(",")[1]));
        var base=mapper.createObjectNode().put("version",1);var pack=base.putArray("packs").addObject().put("id",PACK).put("name","暮星");
        pack.putArray("items").addObject().put("id",ID).put("kind","image").put("name","原始图片").put("category","日常").put("url","/media-packs/"+PACK+"/images/original.png").putArray("tags").add("中文 空格");
        Files.writeString(directory.resolve("manifest.json"),base.toString());
    }
    static String image(int width,int height,int pixel)throws Exception{
        var image=new BufferedImage(width,height,BufferedImage.TYPE_INT_ARGB);image.setRGB(0,0,0xff000000|pixel);var bytes=new ByteArrayOutputStream();ImageIO.write(image,"png",bytes);return "data:image/png;base64,"+Base64.getEncoder().encodeToString(bytes.toByteArray());
    }
    void code(String code,Runnable action){assertEquals(code,assertThrows(ApiException.class,action::run).getCode());}
    BuiltinMediaService.Item edit(String name,String url,long revision){return tx.execute(s->builtins.update("admin",PACK,ID,new BuiltinMediaService.Input(name,"情绪",List.of("带 空格"),url,revision)));}
    AdminPetService.Item createPet(String url){return tx.execute(s->pets.create("admin",new AdminPetService.Input(" 透明小猫 ",url,null)));}

    @Test void builtinMetadataHideAndRestoreKeepDiskAndMonotonicRevision()throws Exception{
        String disk=Files.readString(directory.resolve("manifest.json"));
        assertEquals(1,builtins.list("","","",0,24).total());assertEquals(0,builtins.get(PACK,ID).revision());
        var edited=edit("新名称",null,0);assertEquals(1,edited.revision());assertEquals(List.of("带 空格"),edited.tags());
        assertEquals("新名称",media.manifest().path("packs").get(0).path("items").get(0).path("name").asText());
        code("MEDIA_CONFLICT",()->edit("不应覆盖",null,0));
        tx.executeWithoutResult(s->builtins.delete("admin",PACK,ID,1L));assertTrue(builtins.get(PACK,ID).hidden());
        assertEquals(0,media.manifest().path("packs").get(0).path("items").size());
        assertEquals(1,builtins.list(PACK,"image","新名称",0,24).total());
        var restored=tx.execute(s->builtins.restore("admin",PACK,ID,2L));assertEquals(3,restored.revision());assertEquals("原始图片",restored.name());assertFalse(restored.hidden());
        code("MEDIA_CONFLICT",()->edit("旧页面",null,0));assertEquals(disk,Files.readString(directory.resolve("manifest.json")));
        assertArrayEquals(Base64.getDecoder().decode(png.split(",")[1]),builtins.content(PACK,ID).bytes());
    }
    @Test void builtinReplacementUrlsRemainReadableAfterAnotherEditDeleteAndRestore()throws Exception{
        var first=edit("第一版",image(3,4,7),0);String firstFile=first.url().split("/")[4].split("\\?")[0];
        assertTrue(first.url().contains("override-"));assertEquals(3,first.width());
        byte[] original=builtins.publicContent(PACK,"images",firstFile,null).bytes();
        var second=edit("第二版",image(4,5,8),1);assertNotEquals(first.url(),second.url());
        tx.executeWithoutResult(s->builtins.delete("admin",PACK,ID,2L));tx.executeWithoutResult(s->builtins.restore("admin",PACK,ID,3L));
        assertArrayEquals(original,builtins.publicContent(PACK,"images",firstFile,null).bytes());
        code("NOT_FOUND",()->builtins.publicContent(PACK,"stickers",firstFile,null));
        code("NOT_FOUND",()->builtins.publicContent(PACK,"images",firstFile,"000000000000"));
    }
    @Test void builtinInputValidationRejectsTraversalUnboundedTagsAndUnknownItem(){
        code("NOT_FOUND",()->builtins.get(PACK,"../manifest"));code("NOT_FOUND",()->builtins.get("unknown",ID));
        code("VALIDATION",()->builtins.update("admin",PACK,ID,new BuiltinMediaService.Input("名字","类别",List.of(),null,0L)));
        code("VALIDATION",()->builtins.update("admin",PACK,ID,new BuiltinMediaService.Input("x".repeat(101),"类别",List.of("a"),null,0L)));
        code("VALIDATION",()->builtins.list("","","",0,101));assertEquals(0,builtins.get(PACK,ID).revision());
    }
    @Test void petsStayPrivateUntilPublishedAndRetainPublishedVersionsAfterReplacementAndDeletion()throws Exception{
        var draft=createPet(png);assertEquals("透明小猫",draft.name());assertEquals("draft",draft.status());assertEquals(0,pets.manifest().path("items").size());
        code("NOT_FOUND",()->pets.publicContent(draft.id(),null));code("NOT_FOUND",()->pets.publicContent(draft.id(),draft.sha256()));
        var live=tx.execute(s->pets.publish("admin",draft.id(),1L));assertTrue(live.imageUrl().endsWith(live.sha256()));
        var listed=pets.manifest().path("items").get(0);assertEquals(live.id(),listed.path("id").asText());assertEquals(2,listed.path("width").asInt());
        byte[] bytes=pets.publicContent(live.id(),live.sha256()).bytes();
        code("MEDIA_PUBLISHED",()->tx.execute(s->pets.update("admin",live.id(),new AdminPetService.Input("错",png,2L))));
        code("MEDIA_PUBLISHED",()->tx.executeWithoutResult(s->pets.delete("admin",live.id(),2L)));
        var withdrawn=tx.execute(s->pets.withdraw("admin",live.id(),2L));assertEquals(0,pets.manifest().path("items").size());
        code("NOT_FOUND",()->pets.publicContent(live.id(),null));assertArrayEquals(bytes,pets.publicContent(live.id(),live.sha256()).bytes());
        String replacement=image(4,5,9);var edited=tx.execute(s->pets.update("admin",live.id(),new AdminPetService.Input("新版",replacement,withdrawn.revision())));
        var again=tx.execute(s->pets.publish("admin",live.id(),edited.revision()));assertNotEquals(live.sha256(),again.sha256());
        tx.executeWithoutResult(s->pets.withdraw("admin",live.id(),again.revision()));
        var latest=pets.get(live.id());tx.executeWithoutResult(s->pets.delete("admin",live.id(),latest.revision()));
        assertEquals(0,pets.list("","draft",0,24).total());assertTrue(pets.list("","",0,100).items().stream().allMatch(value->value.source().equals("builtin")));code("NOT_FOUND",()->pets.get(live.id()));
        assertArrayEquals(bytes,pets.publicContent(live.id(),live.sha256()).bytes());assertNotNull(pets.publicContent(live.id(),again.sha256()));
    }
    @Test void publishedPetsCanBeRenamedWithoutWithdrawalOrChangingTheirImage()throws Exception{
        var draft=createPet(png);var live=tx.execute(s->pets.publish("admin",draft.id(),1L));
        byte[] original=pets.publicContent(live.id(),live.sha256()).bytes();
        var renamed=tx.execute(s->pets.update("other-admin",live.id(),new AdminPetService.Input(" 新名字 ",null,live.revision())));
        assertEquals("新名字",renamed.name());assertEquals("published",renamed.status());assertEquals(3,renamed.revision());
        assertEquals(live.sha256(),renamed.sha256());assertEquals(live.imageUrl(),renamed.imageUrl());
        assertEquals("新名字",pets.manifest().path("items").get(0).path("name").asText());
        assertArrayEquals(original,pets.publicContent(live.id(),live.sha256()).bytes());
        code("MEDIA_CONFLICT",()->tx.execute(s->pets.update("admin",live.id(),new AdminPetService.Input("旧提交",null,live.revision()))));
        code("MEDIA_PUBLISHED",()->tx.execute(s->pets.update("admin",live.id(),new AdminPetService.Input("换图",png,renamed.revision()))));
        assertEquals("新名字",pets.get(live.id()).name());
    }
    @Test void petValidationRejectsInvalidImagesDimensionsAndStaleMutations()throws Exception{
        for(String value:List.of("data:image/gif;base64,R0lGODlh","data:image/png;base64,iVBORw0KGgo=",png.replace("image/png","image/jpeg"),"https://invalid.test/pet.png",image(2049,1,1)))code("MEDIA_INVALID_IMAGE",()->createPet(value));
        code("MEDIA_INVALID_IMAGE",()->createPet("data:image/png;base64,"+"A".repeat(3*1024*1024)));
        code("VALIDATION",()->pets.create("admin",new AdminPetService.Input(" ",png,null)));
        var item=createPet(png);code("MEDIA_CONFLICT",()->pets.publish("admin",item.id(),0L));code("MEDIA_NOT_PUBLISHED",()->pets.withdraw("admin",item.id(),1L));
        code("VALIDATION",()->pets.list("","deleted",0,24));code("NOT_FOUND",()->pets.get("../"));assertEquals(1,pets.get(item.id()).revision());
    }
    @Test void concurrentBuiltinEditsHaveOneWinner()throws Exception{
        ExecutorService executor=Executors.newFixedThreadPool(2);CountDownLatch start=new CountDownLatch(1);
        try{
            List<Future<String>> results=new ArrayList<>();for(int i=0;i<2;i++){final int n=i;results.add(executor.submit(()->{start.await();try{edit("名称"+n,null,0);return "ok";}catch(ApiException failure){return failure.getCode();}}));}
            start.countDown();Set<String> outcomes=new HashSet<>();for(var future:results)outcomes.add(future.get(10,TimeUnit.SECONDS));assertEquals(Set.of("ok","MEDIA_CONFLICT"),outcomes);assertEquals(1,builtins.get(PACK,ID).revision());
        }finally{executor.shutdownNow();}
    }

    @Test void restoringHiddenBuiltinRollsBackIfMergedPackWouldExceedCapacity()throws Exception{
        var root=(com.fasterxml.jackson.databind.node.ObjectNode)mapper.readTree(Files.readString(directory.resolve("manifest.json")));
        var items=(com.fasterxml.jackson.databind.node.ArrayNode)root.path("packs").get(0).path("items");
        var original=items.get(0);
        for(int n=1;n<400;n++){var value=original.deepCopy();((com.fasterxml.jackson.databind.node.ObjectNode)value).put("id","original-"+n).put("url","/media-packs/"+PACK+"/images/original-"+n+".png");items.add(value);}
        Files.writeString(directory.resolve("manifest.json"),root.toString());
        tx.executeWithoutResult(s->builtins.delete("admin",PACK,ID,0L));
        var added=tx.execute(s->media.create("admin",new AdminMediaModels.SaveRequest(PACK,"image","新增素材","日常",List.of("新"),png,null)));
        tx.executeWithoutResult(s->media.publish("admin",added.id(),1L));
        code("MEDIA_CAPACITY",()->tx.execute(s->builtins.restore("admin",PACK,ID,1L)));
        assertTrue(builtins.get(PACK,ID).hidden());assertEquals(1,builtins.get(PACK,ID).revision());assertEquals(400,media.manifest().path("packs").get(0).path("items").size());
    }

    @Test void petCapacityExcludesDeletedDraftsAndAnimatedPngIsRejected()throws Exception{
        byte[] staticPng=Base64.getDecoder().decode(png.split(",")[1]);
        var chunk=java.nio.ByteBuffer.allocate(20);chunk.putInt(8).put(new byte[]{'a','c','T','L'}).putInt(2).putInt(0);
        var crc=new java.util.zip.CRC32();crc.update(chunk.array(),4,12);chunk.putInt((int)crc.getValue());
        var animated=new ByteArrayOutputStream();animated.write(staticPng,0,33);animated.write(chunk.array());animated.write(staticPng,33,staticPng.length-33);
        code("MEDIA_INVALID_IMAGE",()->createPet("data:image/png;base64,"+Base64.getEncoder().encodeToString(animated.toByteArray())));
        var seed=createPet(png);
        for(int n=1;n<500;n++)jdbc.update("INSERT INTO administrator_pets (id,name,status,revision,mime_type,byte_size,width,height,sha256,content,created_at,updated_at,created_by,updated_by) SELECT ?,name,status,revision,mime_type,byte_size,width,height,sha256,content,created_at,updated_at,created_by,updated_by FROM administrator_pets WHERE id=?",UUID.randomUUID().toString(),seed.id());
        code("MEDIA_CAPACITY",()->createPet(png));assertEquals(500,pets.list("","draft",0,24).total());
        tx.executeWithoutResult(s->pets.delete("admin",seed.id(),1L));assertNotNull(createPet(png));assertEquals(500,pets.list("","draft",0,24).total());
    }

    @Test void groupImagesShareModerationAndPreserveParticipantIdentity()throws Exception{
        var root=(com.fasterxml.jackson.databind.node.ObjectNode)mapper.readTree(Files.readString(directory.resolve("manifest.json")));
        var group=root.putArray("groups").addObject().put("id","beach-friends").put("kind","image").put("name","海边聚会").put("category","合影").put("url","/media-packs/groups/images/beach-friends.webp");
        group.putArray("tags").add("聚会");group.putArray("participantIds").add(PACK).add("character-neon-chime");
        String original=root.toString();Files.writeString(directory.resolve("manifest.json"),original);
        assertEquals(1,builtins.list("groups","image","聚会",0,24).total());assertEquals(2,builtins.list("","","",0,24).total());
        var replacement=tx.execute(s->builtins.update("admin","groups","beach-friends",new BuiltinMediaService.Input("新合影","留念",List.of("朋友"),png,0L)));
        assertTrue(replacement.url().startsWith("/media-packs/groups/images/override-"));
        var manifest=media.manifest();assertEquals(1,manifest.path("packs").size());assertEquals("新合影",manifest.path("groups").get(0).path("name").asText());
        assertEquals(group.path("participantIds"),manifest.path("groups").get(0).path("participantIds"));
        String file=replacement.url().substring(replacement.url().lastIndexOf('/')+1).split("\\?")[0];
        assertArrayEquals(Base64.getDecoder().decode(png.split(",")[1]),builtins.publicContent("groups","images",file,null).bytes());
        code("NOT_FOUND",()->builtins.publicContent("groups","stickers",file,null));
        tx.executeWithoutResult(s->builtins.delete("admin","groups","beach-friends",1L));assertEquals(0,media.manifest().path("groups").size());
        tx.executeWithoutResult(s->builtins.restore("admin","groups","beach-friends",2L));assertEquals(group,media.manifest().path("groups").get(0));
        assertEquals(original,Files.readString(directory.resolve("manifest.json")));
    }
}
