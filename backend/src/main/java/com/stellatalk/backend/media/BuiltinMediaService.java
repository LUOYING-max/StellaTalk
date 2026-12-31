package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Metadata and immutable image overrides; source files are never changed or removed. */
@Service
public class BuiltinMediaService {
    public record Input(String name,String category,List<String> tags,String dataUrl,Long revision) {
        @Override public String toString(){return "Input[media=[REDACTED]]";}
    }
    public record Item(String id,String packId,String kind,String name,String category,List<String> tags,
                       boolean hidden,long revision,String url,int width,int height,int byteSize) { }
    public record Page(List<Item> items,long total,int page,int size) { }
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final Path directory;
    private final AdminMediaService media;
    public BuiltinMediaService(JdbcTemplate jdbc,ObjectMapper mapper,Clock clock,
            @Value("${app.media-packs.directory:./media-packs}")String directory,AdminMediaService media){
        this.jdbc=jdbc;this.mapper=mapper;this.clock=clock;this.directory=Path.of(directory).toAbsolutePath().normalize();this.media=media;
    }
    private ObjectNode base(){return media.readBase();}

    @Transactional(readOnly=true)
    public Page list(String packId,String kind,String q,int page,int size){
        if(page<0||page>100_000||size<1||size>100||q!=null&&q.length()>100
                ||packId!=null&&!packId.isEmpty()&&!validPack(packId)
                ||kind!=null&&!kind.isEmpty()&&!Set.of("image","sticker").contains(kind))throw invalid();
        String query=q==null?"":q.strip().toLowerCase(Locale.ROOT);
        Map<String,Map<String,Object>> overrides=overrides(jdbc);
        List<Item> all=new ArrayList<>();
        for(JsonNode pack:editablePacks(base(),mapper)){
            String packKey=pack.path("id").asText();if(packId!=null&&!packId.isEmpty()&&!packId.equals(packKey))continue;
            for(JsonNode original:pack.path("items")){
                Item value=item(packKey,original,overrides.get(key(packKey,original.path("id").asText())));
                if(kind!=null&&!kind.isEmpty()&&!kind.equals(value.kind()))continue;
                if(!query.isEmpty()&&!(value.name()+" "+value.category()+" "+String.join(" ",value.tags())).toLowerCase(Locale.ROOT).contains(query))continue;
                all.add(value);
            }
        }
        int from=(int)Math.min(all.size(),(long)page*size);return new Page(List.copyOf(all.subList(from,Math.min(all.size(),from+size))),all.size(),page,size);
    }
    @Transactional(readOnly=true)
    public Item get(String packId,String id){return item(packId,original(packId,id),row(packId,id));}

    @Transactional
    public Item update(String actor,String packId,String id,Input input){
        lock();Item current=get(packId,id);revision(current,input==null?null:input.revision());
        String name=text(input.name(),100),category=text(input.category(),40);List<String> tags=tags(input.tags());
        String hash=null;Map<String,Object> previous=row(packId,id);
        if(previous!=null&&Boolean.TRUE.equals(previous.get("active")))hash=(String)previous.get("image_sha256");
        if(input.dataUrl()!=null){
            var image=AdminMediaImages.parse(input.dataUrl());hash=image.sha256();
            Integer exists=jdbc.queryForObject("SELECT COUNT(*) FROM builtin_media_images WHERE pack_id=? AND kind=? AND sha256=?",Integer.class,packId,current.kind(),hash);
            if(exists==null||exists==0)jdbc.update("INSERT INTO builtin_media_images (pack_id,kind,sha256,mime_type,byte_size,width,height,content) VALUES (?,?,?,?,?,?,?,?)",
                    packId,current.kind(),hash,image.mime(),image.bytes().length,image.width(),image.height(),image.bytes());
        }
        save(actor,current,true,current.hidden(),name,category,json(tags),hash);validateManifest();return get(packId,id);
    }
    @Transactional
    public void delete(String actor,String packId,String id,Long expected){
        lock();Item current=get(packId,id);revision(current,expected);Map<String,Object> previous=row(packId,id);
        save(actor,current,true,true,current.name(),current.category(),json(current.tags()),previous==null?null:(String)previous.get("image_sha256"));
    }
    @Transactional
    public Item restore(String actor,String packId,String id,Long expected){
        lock();Item current=get(packId,id);revision(current,expected);save(actor,current,false,false,null,null,null,null);validateManifest();return get(packId,id);
    }
    @Transactional(readOnly=true)
    public AdminMediaModels.Content content(String packId,String id){
        Item current=get(packId,id);Map<String,Object> override=row(packId,id);
        if(override!=null&&Boolean.TRUE.equals(override.get("active"))&&override.get("image_sha256")!=null)
            return publicContent(packId,current.kind().equals("image")?"images":"stickers","override-"+override.get("image_sha256")+extensionForHash(packId,current.kind(),(String)override.get("image_sha256")),null);
        String url=original(packId,id).path("url").asText().split("\\?",2)[0];
        Path file=directory.resolve(url.substring("/media-packs/".length())).normalize();
        if(!file.startsWith(directory))throw notFound();
        try{
            Path real=file.toRealPath();if(!real.startsWith(directory.toRealPath())||Files.size(real)>10*1024*1024)throw notFound();
            byte[] bytes=Files.readAllBytes(real);String mime=url.matches(".*\\.png$")?"image/png":url.matches(".*\\.jpe?g$")?"image/jpeg":"image/webp";
            return new AdminMediaModels.Content(bytes,mime,"");
        }catch(IOException failure){throw notFound();}
    }
    @Transactional(readOnly=true)
    public AdminMediaModels.Content publicContent(String pack,String folder,String filename,String version){
        if(!validPack(pack)||!Set.of("images","stickers").contains(folder)||pack.equals("groups")&&!folder.equals("images")
                ||filename==null||!filename.matches("override-[a-f0-9]{64}\\.(png|jpg|webp)"))throw notFound();
        String hash=filename.substring(9,73);String kind=folder.equals("images")?"image":"sticker";
        if(version!=null&&!version.equals(hash.substring(0,12)))throw notFound();
        List<AdminMediaModels.Content> rows=jdbc.query("SELECT content,mime_type,sha256 FROM builtin_media_images WHERE pack_id=? AND kind=? AND sha256=?",
                (r,n)->new AdminMediaModels.Content(r.getBytes(1),r.getString(2),r.getString(3)),pack,kind,hash);
        if(rows.isEmpty()||!filename.endsWith(extension(rows.getFirst().mimeType())))throw notFound();return rows.getFirst();
    }

    static void apply(JdbcTemplate jdbc,ObjectMapper mapper,ObjectNode base){
        Map<String,Map<String,Object>> overrides=overrides(jdbc);
        for(JsonNode pack:editablePacks(base,mapper)){
            String packId=pack.path("id").asText();ArrayNode items=(ArrayNode)pack.path("items");
            for(int index=items.size()-1;index>=0;index--){
                ObjectNode value=(ObjectNode)items.get(index);Map<String,Object> row=overrides.get(key(packId,value.path("id").asText()));
                if(row==null||!Boolean.TRUE.equals(row.get("active")))continue;
                if(Boolean.TRUE.equals(row.get("hidden"))){items.remove(index);continue;}
                value.put("name",(String)row.get("name")).put("category",(String)row.get("category"));
                try{value.set("tags",mapper.readTree((String)row.get("tags_json")));}catch(IOException failure){throw new IllegalStateException(failure);}
                String hash=(String)row.get("image_sha256");
                if(hash!=null){
                    String mime=jdbc.queryForObject("SELECT mime_type FROM builtin_media_images WHERE pack_id=? AND kind=? AND sha256=?",String.class,packId,value.path("kind").asText(),hash);
                    value.put("url",url(packId,value.path("kind").asText(),hash,mime));
                }
            }
        }
    }
    private Item item(String pack,JsonNode source,Map<String,Object> override){
        String id=source.path("id").asText(),kind=source.path("kind").asText();boolean active=override!=null&&Boolean.TRUE.equals(override.get("active"));
        String name=active?(String)override.get("name"):source.path("name").asText();String category=active?(String)override.get("category"):source.path("category").asText();
        List<String> tags=new ArrayList<>();
        try{JsonNode raw=active?mapper.readTree((String)override.get("tags_json")):source.path("tags");raw.forEach(tag->tags.add(tag.asText()));}catch(IOException failure){throw new IllegalStateException(failure);}
        String image=active?(String)override.get("image_sha256"):null;int width=0,height=0,bytes=0;String url=source.path("url").asText();
        if(image!=null){Map<String,Object> imageRow=jdbc.queryForMap("SELECT mime_type,width,height,byte_size FROM builtin_media_images WHERE pack_id=? AND kind=? AND sha256=?",pack,kind,image);
            url=url(pack,kind,image,(String)imageRow.get("mime_type"));width=((Number)imageRow.get("width")).intValue();height=((Number)imageRow.get("height")).intValue();bytes=((Number)imageRow.get("byte_size")).intValue();}
        return new Item(id,pack,kind,name,category,List.copyOf(tags),active&&Boolean.TRUE.equals(override.get("hidden")),override==null?0:((Number)override.get("revision")).longValue(),url,width,height,bytes);
    }
    private JsonNode original(String packId,String id){
        if(!validPack(packId)||id==null||!id.matches("[A-Za-z0-9_-]{1,120}"))throw notFound();
        for(JsonNode pack:editablePacks(base(),mapper))if(packId.equals(pack.path("id").asText()))for(JsonNode item:pack.path("items"))if(id.equals(item.path("id").asText()))return item;
        throw notFound();
    }
    private static boolean validPack(String pack){return pack!=null&&(pack.equals("groups")||AdminMediaService.PACKS.containsKey(pack));}
    private static List<JsonNode> editablePacks(ObjectNode root,ObjectMapper mapper){
        List<JsonNode> result=new ArrayList<>();root.path("packs").forEach(result::add);
        if(root.path("groups").isArray())result.add(mapper.createObjectNode().put("id","groups").set("items",root.path("groups")));
        return result;
    }
    private Map<String,Object> row(String pack,String id){List<Map<String,Object>> rows=jdbc.queryForList("SELECT * FROM builtin_media_overrides WHERE pack_id=? AND item_id=?",pack,id);return rows.isEmpty()?null:rows.getFirst();}
    private static Map<String,Map<String,Object>> overrides(JdbcTemplate jdbc){Map<String,Map<String,Object>> result=new HashMap<>();for(Map<String,Object> row:jdbc.queryForList("SELECT * FROM builtin_media_overrides"))result.put(key((String)row.get("pack_id"),(String)row.get("item_id")),row);return result;}
    private void save(String actor,Item current,boolean active,boolean hidden,String name,String category,String tags,String image){
        Timestamp now=Timestamp.from(Instant.now(clock));
        if(current.revision()==0)jdbc.update("INSERT INTO builtin_media_overrides (pack_id,item_id,active,hidden,revision,name,category,tags_json,image_sha256,updated_at,updated_by) VALUES (?,?,?,?,1,?,?,?,?,?,?)",current.packId(),current.id(),active,hidden,name,category,tags,image,now,actor);
        else jdbc.update("UPDATE builtin_media_overrides SET active=?,hidden=?,revision=revision+1,name=?,category=?,tags_json=?,image_sha256=?,updated_at=?,updated_by=? WHERE pack_id=? AND item_id=?",active,hidden,name,category,tags,image,now,actor,current.packId(),current.id());
    }
    private String extensionForHash(String pack,String kind,String hash){return extension(jdbc.queryForObject("SELECT mime_type FROM builtin_media_images WHERE pack_id=? AND kind=? AND sha256=?",String.class,pack,kind,hash));}
    private void lock(){jdbc.queryForObject("SELECT pack_id FROM administrator_media_pack_locks WHERE pack_id='__catalog__' FOR UPDATE",String.class);}
    private void validateManifest(){media.manifest();}
    private static String key(String pack,String id){return pack+"/"+id;}
    private static String extension(String mime){return mime.equals("image/png")?".png":mime.equals("image/jpeg")?".jpg":".webp";}
    private static String url(String pack,String kind,String hash,String mime){return "/media-packs/"+pack+"/"+(kind.equals("image")?"images":"stickers")+"/override-"+hash+extension(mime)+"?v="+hash.substring(0,12);}
    private static void revision(Item current,Long expected){if(expected==null||expected!=current.revision()||current.revision()==Long.MAX_VALUE)throw new ApiException(HttpStatus.CONFLICT,"MEDIA_CONFLICT","素材已被修改，请刷新列表。");}
    private static String text(String value,int max){if(value==null||value.strip().isEmpty()||value.strip().length()>max||value.codePoints().anyMatch(Character::isISOControl))throw invalid();return value.strip();}
    private static List<String> tags(List<String> values){if(values==null||values.isEmpty()||values.size()>24)throw invalid();LinkedHashSet<String> result=new LinkedHashSet<>();for(String value:values)result.add(text(value,40));return List.copyOf(result);}
    private String json(Object value){try{return mapper.writeValueAsString(value);}catch(IOException failure){throw invalid();}}
    private static ApiException invalid(){return new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","请检查内置素材名称、分类、标签和分页参数。");}
    private static ApiException notFound(){return new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","内置素材不存在或图片文件不可用。");}
}
