package com.stellatalk.backend.media;

import static com.stellatalk.backend.media.AdminMediaModels.*;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Administrator-owned overlay: generation scripts never overwrite these records or publish drafts. */
@Service
public class AdminMediaService {
    static final int MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
    static final Map<String,String> PACKS = Map.ofEntries(
            Map.entry("character-dusk-star","暮星"),
            Map.entry("character-crystal-cat","紫晶"), Map.entry("character-frost-dragon","霜珑"),
            Map.entry("character-crimson-moon","绯月"), Map.entry("character-snowbell","雪铃"),
            Map.entry("character-silver-cross","银祈"), Map.entry("character-jade-rose","青蔷"),
            Map.entry("character-amber-bloom","琥珀"), Map.entry("character-ruby-hood","赤璃"),
            Map.entry("character-maple-witch","枫绒"), Map.entry("character-neon-chime","霓音"),
            Map.entry("character-violet-aria","绮梦"), Map.entry("character-midnight-paw","夜绒"),
            Map.entry("character-jiangshu","江述"), Map.entry("character-luzhi","陆执"),
            Map.entry("character-xieguanlan","谢观澜"), Map.entry("character-knight","圣骑士"),
            Map.entry("character-mage","大法师"), Map.entry("character-demonlord","魔王"),
            Map.entry("character-dragknight","龙骑士"), Map.entry("character-elfprince","精灵王子"),
            Map.entry("character-priest","神官"), Map.entry("character-assassin","刺客"),
            Map.entry("character-king","国王"));
    private static final String FIELDS = "id,pack_id,kind,name,category,tags_json,status,revision,mime_type,byte_size,width,height,sha256,created_at,updated_at";
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final Path directory;

    public AdminMediaService(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock,
            @Value("${app.media-packs.directory:./media-packs}") String directory) {
        this.jdbc=jdbc;this.mapper=mapper;this.clock=clock;this.directory=Path.of(directory).toAbsolutePath().normalize();
    }

    @Transactional(readOnly=true)
    public Page list(String packId,String kind,String status,String q,int page,int size) {
        if(page<0 || page>100_000 || size<1 || size>100) throw invalid();
        String pack=filter(packId), type=filter(kind), state=filter(status), query=q==null?"":q.strip();
        if(!pack.isEmpty() && !PACKS.containsKey(pack) || !type.isEmpty() && !Set.of("image","sticker").contains(type)
                || !state.isEmpty() && !Set.of("draft","published","withdrawn").contains(state) || query.length()>100) throw invalid();
        StringBuilder where=new StringBuilder(" WHERE 1=1");List<Object> args=new ArrayList<>();
        if(!pack.isEmpty()){where.append(" AND pack_id=?");args.add(pack);}
        if(!type.isEmpty()){where.append(" AND kind=?");args.add(type);}
        if(!state.isEmpty()){where.append(" AND status=?");args.add(state);}
        if(!query.isEmpty()){where.append(" AND (LOCATE(LOWER(?),LOWER(name))>0 OR LOCATE(LOWER(?),LOWER(category))>0 OR LOCATE(LOWER(?),LOWER(tags_json))>0)");args.add(query);args.add(query);args.add(query);}
        long total=count("SELECT COUNT(*) FROM administrator_media"+where,args.toArray());
        args.add(size);args.add((long)page*size);
        List<Item> items=jdbc.query("SELECT "+FIELDS+" FROM administrator_media"+where+" ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?",this::item,args.toArray());
        return new Page(items,total,page,size);
    }

    @Transactional(readOnly=true)
    public Item get(String id) {return require(id,false);}

    @Transactional
    public Item create(String actor,SaveRequest request) {
        SaveRequest value=validate(request);AdminMediaImages.Image image=AdminMediaImages.parse(value.dataUrl());
        lockPacks(value.packId());
        if(count("SELECT COUNT(*) FROM administrator_media WHERE pack_id=?",value.packId())>=400) throw quota();
        String id=UUID.randomUUID().toString();Timestamp now=Timestamp.from(Instant.now(clock));
        try {
            jdbc.update("""
                    INSERT INTO administrator_media
                    (id,pack_id,kind,name,category,tags_json,status,revision,mime_type,byte_size,width,height,sha256,content,created_at,updated_at,created_by,updated_by)
                    VALUES (?,?,?,?,?,?,'draft',1,?,?,?,?,?,?,?,?,?,?)
                    """,id,value.packId(),value.kind(),value.name(),value.category(),json(value.tags()),image.mime(),image.bytes().length,
                    image.width(),image.height(),image.sha256(),image.bytes(),now,now,actor,actor);
        } catch(DuplicateKeyException duplicate){throw duplicate();}
        return get(id);
    }

    @Transactional
    public Item update(String actor,String id,SaveRequest request) {
        SaveRequest value=validate(request);Item prior=get(id);
        lockPacks(prior.packId(),value.packId());Item current=require(id,true);revision(current,value.revision());
        if(current.status().equals("published")) throw published();
        AdminMediaImages.Image image=value.dataUrl()==null?null:AdminMediaImages.parse(value.dataUrl());
        if(!current.packId().equals(value.packId()) && count("SELECT COUNT(*) FROM administrator_media WHERE pack_id=?",value.packId())>=400)throw quota();
        String mime=image==null?current.mimeType():image.mime();String hash=image==null?current.sha256():image.sha256();
        try {
            jdbc.update("""
                    UPDATE administrator_media SET pack_id=?,kind=?,name=?,category=?,tags_json=?,revision=revision+1,
                    mime_type=?,byte_size=?,width=?,height=?,sha256=?,updated_at=?,updated_by=? WHERE id=?
                    """,value.packId(),value.kind(),value.name(),value.category(),json(value.tags()),mime,image==null?current.byteSize():image.bytes().length,
                    image==null?current.width():image.width(),image==null?current.height():image.height(),hash,Timestamp.from(Instant.now(clock)),actor,id);
            if(image!=null)jdbc.update("UPDATE administrator_media SET content=? WHERE id=?",image.bytes(),id);
        }catch(DuplicateKeyException duplicate){throw duplicate();}
        return get(id);
    }

    @Transactional
    public Item publish(String actor,String id,Long expected) {
        Item prior=get(id);lockPacks(prior.packId());Item current=require(id,true);revision(current,expected);
        if(current.status().equals("published"))throw published();
        List<Item> published=new ArrayList<>(publishedItems());published.add(current);
        buildManifest(published); // Validate merged per-pack count and client payload limit before making it public.
        changeStatus(actor,id,"published");return get(id);
    }

    @Transactional
    public Item withdraw(String actor,String id,Long expected) {
        Item prior=get(id);lockPacks(prior.packId());Item current=require(id,true);revision(current,expected);
        if(!current.status().equals("published"))throw new ApiException(HttpStatus.CONFLICT,"MEDIA_NOT_PUBLISHED","该素材尚未发布，请刷新列表。");
        changeStatus(actor,id,"withdrawn");return get(id);
    }

    @Transactional
    public void delete(String id,Long expected) {
        Item prior=get(id);lockPacks(prior.packId());Item current=require(id,true);revision(current,expected);
        if(current.status().equals("published"))throw published();
        jdbc.update("DELETE FROM administrator_media WHERE id=?",id);
    }

    @Transactional(readOnly=true)
    public Content content(String id) {
        Item item=get(id);
        byte[] bytes=jdbc.queryForObject("SELECT content FROM administrator_media WHERE id=?",byte[].class,id);
        if(bytes==null)throw notFound();return new Content(bytes,item.mimeType(),item.sha256());
    }

    @Transactional(readOnly=true)
    public Content publicContent(String packId,String folder,String filename,String version) {
        if(filename==null || !filename.matches("admin-[a-f0-9-]{36}\\.(png|jpg|webp)"))throw notFound();
        String id=filename.substring(6,42);Item item=get(id);
        if(!item.status().equals("published") || !item.packId().equals(packId)
                || !folder.equals(item.kind().equals("image")?"images":"stickers")
                || !filename.equals("admin-"+id+"."+extension(item.mimeType()))
                || version!=null && !version.equals(item.sha256().substring(0,12)))throw notFound();
        return content(id);
    }

    @Transactional(readOnly=true)
    public ObjectNode manifest() {return buildManifest(publishedItems());}

    /** Disk counts; moderation overrides are managed separately without changing these files. */
    public Map<String,Object> packs() {
        Map<String,JsonNode> base=new HashMap<>();for(JsonNode pack:readBase().withArray("packs"))base.put(pack.path("id").asText(),pack);
        List<Map<String,Object>> result=new ArrayList<>();
        PACKS.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry->{
            int images=0,stickers=0;JsonNode pack=base.get(entry.getKey());
            if(pack!=null)for(JsonNode item:pack.path("items")){if(item.path("kind").asText().equals("image"))images++;else if(item.path("kind").asText().equals("sticker"))stickers++;}
            result.add(Map.of("id",entry.getKey(),"name",entry.getValue(),"imageCount",images,"stickerCount",stickers));
        });return Map.of("items",result);
    }

    private ObjectNode buildManifest(List<Item> published) {
        ObjectNode root=readBase();BuiltinMediaService.apply(jdbc,mapper,root);ArrayNode packs=root.withArray("packs");Map<String,ObjectNode> byId=new HashMap<>();
        for(JsonNode pack:packs)byId.put(pack.path("id").asText(),(ObjectNode)pack);
        for(Item item:published) {
            ObjectNode pack=byId.get(item.packId());
            if(pack==null){pack=mapper.createObjectNode().put("id",item.packId()).put("name",PACKS.get(item.packId()));pack.putArray("items");packs.add(pack);byId.put(item.packId(),pack);}
            ArrayNode items=pack.withArray("items");if(items.size()>=400)throw quota();
            String publicId="admin-"+item.id();
            for(JsonNode existing:items)if(publicId.equals(existing.path("id").asText()))throw catalogUnavailable();
            ObjectNode value=items.addObject().put("id",publicId).put("kind",item.kind()).put("name",item.name())
                    .put("category",item.category()).put("url",publicUrl(item)).put("createdAt",item.createdAt().toEpochMilli());
            value.set("tags",mapper.valueToTree(item.tags()));
        }
        try {if(mapper.writeValueAsBytes(root).length>MAX_MANIFEST_BYTES)throw quota();}
        catch(IOException failure){throw catalogUnavailable();}
        return root;
    }

    ObjectNode readBase() {
        Path file=directory.resolve("manifest.json");
        if(!Files.exists(file))return mapper.createObjectNode().put("version",1).set("packs",mapper.createArrayNode());
        try(var input=Files.newInputStream(file)) {
            byte[] bytes=input.readNBytes(MAX_MANIFEST_BYTES+1);if(bytes.length>MAX_MANIFEST_BYTES)throw catalogUnavailable();
            JsonNode raw=mapper.readTree(bytes);
            if(!(raw instanceof ObjectNode root) || root.path("version").asInt()!=1 || !root.path("packs").isArray()
                    || root.path("packs").size()>PACKS.size())throw catalogUnavailable();
            Set<String> ids=new HashSet<>();
            for(JsonNode pack:root.path("packs")){
                String id=pack.path("id").asText();
                if(!(pack instanceof ObjectNode) || !PACKS.containsKey(id) || !ids.add(id) || !pack.path("items").isArray() || pack.path("items").size()>400)throw catalogUnavailable();
                Set<String> itemIds=new HashSet<>();
                for(JsonNode item:pack.path("items")){
                    if(!item.isObject() || !itemIds.add(item.path("id").asText()) || !Set.of("image","sticker").contains(item.path("kind").asText())
                            || !item.path("url").asText().matches("/media-packs/"+id+"/(images|stickers)/[A-Za-z0-9_-]+\\.(webp|png|jpg|jpeg)(\\?v=[a-f0-9]{12})?"))throw catalogUnavailable();
                }
            }
            if(root.has("groups")){
                JsonNode groups=root.path("groups");if(!groups.isArray()||groups.size()>400)throw catalogUnavailable();
                Set<String> groupIds=new HashSet<>();
                for(JsonNode item:groups){
                    String id=item.path("id").asText();JsonNode participants=item.path("participantIds");
                    if(!item.isObject()||!id.matches("[A-Za-z0-9_-]{1,100}")||!groupIds.add(id)||!item.path("kind").asText().equals("image")
                            ||!item.path("url").asText().equals("/media-packs/groups/images/"+id+".webp")
                            ||!participants.isArray()||participants.size()<2||participants.size()>PACKS.size())throw catalogUnavailable();
                    Set<String> members=new HashSet<>();for(JsonNode participant:participants)if(!PACKS.containsKey(participant.asText())||!members.add(participant.asText()))throw catalogUnavailable();
                }
            }
            return root;
        }catch(IOException failure){throw catalogUnavailable();}
    }

    private List<Item> publishedItems(){return jdbc.query("SELECT "+FIELDS+" FROM administrator_media WHERE status='published' ORDER BY created_at,id",this::item);}
    private Item require(String id,boolean lock){
        if(id==null || !id.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))throw notFound();
        List<Item> rows=jdbc.query("SELECT "+FIELDS+" FROM administrator_media WHERE id=?"+(lock?" FOR UPDATE":""),this::item,id);
        if(rows.isEmpty())throw notFound();return rows.getFirst();
    }
    private void lockPacks(String... packs){
        // The global row also serializes the combined manifest byte limit across different packs.
        jdbc.queryForObject("SELECT pack_id FROM administrator_media_pack_locks WHERE pack_id='__catalog__' FOR UPDATE",String.class);
        Arrays.stream(packs).distinct().sorted().forEach(pack->jdbc.queryForObject("SELECT pack_id FROM administrator_media_pack_locks WHERE pack_id=? FOR UPDATE",String.class,pack));
    }
    private void changeStatus(String actor,String id,String status){jdbc.update("UPDATE administrator_media SET status=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?",status,Timestamp.from(Instant.now(clock)),actor,id);}
    private long count(String sql,Object...args){Long n=jdbc.queryForObject(sql,Long.class,args);return n==null?0:n;}
    private Item item(ResultSet r,int row)throws SQLException{
        try{
            Item item=new Item(r.getString("id"),r.getString("pack_id"),r.getString("kind"),r.getString("name"),r.getString("category"),
                    mapper.readValue(r.getString("tags_json"),new TypeReference<List<String>>(){}),r.getString("status"),r.getLong("revision"),
                    r.getString("mime_type"),r.getInt("byte_size"),r.getInt("width"),r.getInt("height"),r.getString("sha256"),
                    r.getTimestamp("created_at").toInstant(),r.getTimestamp("updated_at").toInstant(),null);
            return new Item(item.id(),item.packId(),item.kind(),item.name(),item.category(),item.tags(),item.status(),item.revision(),item.mimeType(),item.byteSize(),item.width(),item.height(),item.sha256(),item.createdAt(),item.updatedAt(),item.status().equals("published")?publicUrl(item):null);
        }catch(IOException failure){throw new SQLException("Invalid stored media metadata",failure);}
    }
    private static SaveRequest validate(SaveRequest value){
        if(value==null || value.packId()==null || !PACKS.containsKey(value.packId()) || value.kind()==null || !Set.of("image","sticker").contains(value.kind()) || value.tags()==null || value.tags().size()>24)throw invalid();
        String name=text(value.name(),100),category=text(value.category(),40);LinkedHashSet<String> tags=new LinkedHashSet<>();
        for(String tag:value.tags())tags.add(text(tag,40));
        if(tags.isEmpty())throw new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","请至少填写一个场景或情绪标签，以便聊天按语义选择素材。");
        return new SaveRequest(value.packId(),value.kind(),name,category,List.copyOf(tags),value.dataUrl(),value.revision());
    }
    private static String text(String s,int max){if(s==null || s.strip().isEmpty() || s.strip().length()>max || s.codePoints().anyMatch(Character::isISOControl))throw invalid();return s.strip();}
    private static void revision(Item current,Long expected){if(expected==null || expected!=current.revision() || current.revision()==Long.MAX_VALUE)throw new ApiException(HttpStatus.CONFLICT,"MEDIA_CONFLICT","素材已被更新，请刷新后重试。");}
    private String json(Object value){try{return mapper.writeValueAsString(value);}catch(IOException failure){throw invalid();}}
    private static String filter(String value){return value==null || value.equals("all")?"":value.strip();}
    private static String extension(String mime){return mime.equals("image/jpeg")?"jpg":mime.equals("image/png")?"png":"webp";}
    private static String publicUrl(Item item){return "/media-packs/"+item.packId()+"/"+(item.kind().equals("image")?"images":"stickers")+"/admin-"+item.id()+"."+extension(item.mimeType())+"?v="+item.sha256().substring(0,12);}
    private static ApiException invalid(){return new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","请检查角色、素材类型、名称、分类、标签和分页参数。");}
    private static ApiException duplicate(){return new ApiException(HttpStatus.CONFLICT,"MEDIA_DUPLICATE","该角色的同类型素材中已经存在相同图片。");}
    private static ApiException published(){return new ApiException(HttpStatus.CONFLICT,"MEDIA_PUBLISHED","请先下架素材，再编辑或删除。");}
    private static ApiException quota(){return new ApiException(HttpStatus.CONFLICT,"MEDIA_CAPACITY","角色素材已达上限（每包公开素材共 400 项），或公开目录超过 2 MiB。");}
    private static ApiException notFound(){return new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","素材不存在或尚未发布。");}
    private static ApiException catalogUnavailable(){return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"MEDIA_CATALOG_UNAVAILABLE","现有素材目录暂时不可用，请检查服务器素材目录后重试。");}
}
