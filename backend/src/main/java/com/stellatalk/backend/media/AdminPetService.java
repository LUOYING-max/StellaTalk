package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Published pet images are immutable snapshots; deleting a listing does not break saved pets. */
@Service
public class AdminPetService {
    public record Input(String name,String dataUrl,Long revision,String layout){
        public Input(String name,String dataUrl,Long revision){this(name,dataUrl,revision,null);}
        @Override public String toString(){return "Input[image=[REDACTED]]";}
    }
    public record Item(String id,String name,String status,long revision,String mimeType,int byteSize,int width,int height,
                       String sha256,Instant createdAt,Instant updatedAt,String imageUrl,String source,String layout){ }
    public record Page(List<Item> items,long total,int page,int size){ }
    private static final String FIELDS="id,name,status,revision,mime_type,byte_size,width,height,sha256,created_at,updated_at,layout";
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final Map<String,BuiltinPetCatalog.Entry> builtins;
    public AdminPetService(JdbcTemplate jdbc,ObjectMapper mapper,Clock clock){this.jdbc=jdbc;this.mapper=mapper;this.clock=clock;this.builtins=BuiltinPetCatalog.load(mapper);}

    @Transactional(readOnly=true)
    public Page list(String q,String status,int page,int size){
        if(page<0||page>100_000||size<1||size>100||q!=null&&q.length()>60||status!=null&&!status.isEmpty()&&!Set.of("draft","published","withdrawn").contains(status))throw invalid();
        StringBuilder where=new StringBuilder(" WHERE status<>'deleted'");List<Object> args=new ArrayList<>();
        if(q!=null&&!q.strip().isEmpty()){where.append(" AND LOCATE(LOWER(?),LOWER(name))>0");args.add(q.strip());}
        if(status!=null&&!status.isEmpty()){where.append(" AND status=?");args.add(status);}
        var items=new ArrayList<>(jdbc.query("SELECT "+FIELDS+" FROM administrator_pets"+where+" ORDER BY updated_at DESC,id",this::item,args.toArray()));
        if(status==null||status.isEmpty()||status.equals("published")){
            String query=q==null?"":q.strip().toLowerCase(Locale.ROOT);
            for(Item value:builtinItems())if(query.isEmpty()||value.name().toLowerCase(Locale.ROOT).contains(query))items.add(value);
        }
        items.sort(Comparator.comparing(Item::updatedAt).reversed().thenComparing(Item::id));
        int from=(int)Math.min(items.size(),(long)page*size);
        return new Page(List.copyOf(items.subList(from,Math.min(items.size(),from+size))),items.size(),page,size);
    }
    @Transactional(readOnly=true) public Item get(String id){return builtins.containsKey(id)?builtinItem(id):require(id,false);}
    @Transactional public Item create(String actor,Input input){
        String name=name(input),layout=layout(input.layout(),"single");var image=AdminMediaImages.parsePet(input.dataUrl(),layout);lock();
        if(count("SELECT COUNT(*) FROM administrator_pets WHERE status<>'deleted'")>=500)throw capacity();
        String id=UUID.randomUUID().toString();Timestamp now=Timestamp.from(Instant.now(clock));
        jdbc.update("INSERT INTO administrator_pets (id,name,status,revision,mime_type,byte_size,width,height,sha256,content,created_at,updated_at,created_by,updated_by,layout) VALUES (?,?,'draft',1,?,?,?,?,?,?,?,?,?,?,?)",
                id,name,image.mime(),image.bytes().length,image.width(),image.height(),image.sha256(),image.bytes(),now,now,actor,actor,layout);return get(id);
    }
    @Transactional public Item update(String actor,String id,Input input){
        String name=name(input);lock();
        if(builtins.containsKey(id))return renameBuiltin(actor,id,input,name);
        Item current=require(id,true);revision(current,input.revision());
        String layout=layout(input.layout(),current.layout());
        if(current.status().equals("published")&&(input.dataUrl()!=null||!layout.equals(current.layout())))throw published();
        var image=input.dataUrl()==null?null:AdminMediaImages.parsePet(input.dataUrl(),layout);
        if(image==null)AdminMediaImages.validatePetLayout(current.width(),current.height(),layout);
        jdbc.update("UPDATE administrator_pets SET name=?,layout=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?",name,layout,Timestamp.from(Instant.now(clock)),actor,id);
        if(image!=null)jdbc.update("UPDATE administrator_pets SET mime_type=?,byte_size=?,width=?,height=?,sha256=?,content=? WHERE id=?",image.mime(),image.bytes().length,image.width(),image.height(),image.sha256(),image.bytes(),id);
        return get(id);
    }
    @Transactional public Item publish(String actor,String id,Long expected){
        mutable(id);
        lock();Item current=require(id,true);revision(current,expected);if(current.status().equals("published"))throw published();
        if(count("SELECT COUNT(*) FROM administrator_pets WHERE status='published'")>=500)throw capacity();
        if(count("SELECT COUNT(*) FROM administrator_pet_images WHERE pet_id=? AND sha256=?",id,current.sha256())==0)
            jdbc.update("INSERT INTO administrator_pet_images (pet_id,sha256,mime_type,content) SELECT id,sha256,mime_type,content FROM administrator_pets WHERE id=?",id);
        status(actor,id,"published");return get(id);
    }
    @Transactional public Item withdraw(String actor,String id,Long expected){
        mutable(id);
        lock();Item current=require(id,true);revision(current,expected);
        if(!current.status().equals("published"))throw new ApiException(HttpStatus.CONFLICT,"MEDIA_NOT_PUBLISHED","宠物尚未发布，请刷新列表。");
        status(actor,id,"withdrawn");return get(id);
    }
    @Transactional public void delete(String actor,String id,Long expected){
        mutable(id);
        lock();Item current=require(id,true);revision(current,expected);if(current.status().equals("published"))throw published();status(actor,id,"deleted");
    }
    @Transactional(readOnly=true) public AdminMediaModels.Content content(String id){
        mutable(id);
        Item value=get(id);byte[] bytes=jdbc.queryForObject("SELECT content FROM administrator_pets WHERE id=?",byte[].class,id);
        return new AdminMediaModels.Content(bytes,value.mimeType(),value.sha256());
    }
    @Transactional(readOnly=true) public ObjectNode manifest(){return manifest(true);}
    /** Older clients ignore layout, so the public controller must explicitly negotiate atlas support. */
    @Transactional(readOnly=true) public ObjectNode manifest(boolean includeAtlas){
        ObjectNode root=mapper.createObjectNode().put("version",1);var items=root.putArray("items");
        String atlasFilter=includeAtlas?"":" AND layout='single'";
        for(Item value:jdbc.query("SELECT "+FIELDS+" FROM administrator_pets WHERE status='published'"+atlasFilter+" ORDER BY created_at,id LIMIT 500",this::item))
            items.addObject().put("id",value.id()).put("name",value.name()).put("imageUrl",url(value)).put("width",value.width()).put("height",value.height()).put("updatedAt",value.updatedAt().toString()).put("layout",value.layout()).put("source","uploaded");
        var names=root.putArray("builtins");
        for(Item value:builtinItems())names.addObject().put("id",value.id()).put("name",value.name()).put("layout",value.layout()).put("revision",value.revision()).put("updatedAt",value.updatedAt().toString()).put("source","builtin");
        return root;
    }
    @Transactional(readOnly=true) public AdminMediaModels.Content publicContent(String id,String version){
        validateId(id);
        if(version==null){Item live=get(id);if(!live.status().equals("published"))throw notFound();return content(id);}
        if(!version.matches("[a-f0-9]{64}"))throw notFound();
        List<AdminMediaModels.Content> rows=jdbc.query("SELECT content,mime_type,sha256 FROM administrator_pet_images WHERE pet_id=? AND sha256=?",(r,n)->new AdminMediaModels.Content(r.getBytes(1),r.getString(2),r.getString(3)),id,version);
        if(rows.isEmpty())throw notFound();return rows.getFirst();
    }
    private Item require(String id,boolean lock){validateId(id);List<Item> rows=jdbc.query("SELECT "+FIELDS+" FROM administrator_pets WHERE id=? AND status<>'deleted'"+(lock?" FOR UPDATE":""),this::item,id);if(rows.isEmpty())throw notFound();return rows.getFirst();}
    private Item item(ResultSet r,int n)throws SQLException{
        String id=r.getString("id"),status=r.getString("status"),sha=r.getString("sha256");
        return new Item(id,r.getString("name"),status,r.getLong("revision"),r.getString("mime_type"),r.getInt("byte_size"),r.getInt("width"),r.getInt("height"),sha,r.getTimestamp("created_at").toInstant(),r.getTimestamp("updated_at").toInstant(),status.equals("published")?"/media-packs/pets/"+id+"/image?v="+sha:null,"uploaded",r.getString("layout"));
    }
    private Item renameBuiltin(String actor,String id,Input input,String name){
        Item current=builtinItem(id);revision(current,input.revision());
        if(input.dataUrl()!=null||!layout(input.layout(),current.layout()).equals(current.layout()))throw builtinReadOnly();
        var now=Timestamp.from(Instant.now(clock));
        if(current.revision()==0)jdbc.update("INSERT INTO builtin_pet_overrides (pet_id,name,revision,updated_at,updated_by) VALUES (?,?,1,?,?)",id,name,now,actor);
        else jdbc.update("UPDATE builtin_pet_overrides SET name=?,revision=revision+1,updated_at=?,updated_by=? WHERE pet_id=?",name,now,actor,id);
        return builtinItem(id);
    }
    private List<Item> builtinItems(){
        Map<String,Map<String,Object>> overrides=new HashMap<>();
        for(var row:jdbc.queryForList("SELECT pet_id,name,revision,updated_at FROM builtin_pet_overrides"))overrides.put((String)row.get("pet_id"),row);
        return builtins.values().stream().map(entry->builtinItem(entry,overrides.get(entry.id()))).toList();
    }
    private Item builtinItem(String id){
        var rows=jdbc.queryForList("SELECT name,revision,updated_at FROM builtin_pet_overrides WHERE pet_id=?",id);
        return builtinItem(builtins.get(id),rows.isEmpty()?null:rows.getFirst());
    }
    private Item builtinItem(BuiltinPetCatalog.Entry entry,Map<String,Object> override){
        return new Item(entry.id(),override==null?entry.name():(String)override.get("name"),"published",override==null?0:((Number)override.get("revision")).longValue(),entry.mimeType(),entry.byteSize(),entry.width(),entry.height(),entry.sha256(),Instant.EPOCH,override==null?Instant.EPOCH:((Timestamp)override.get("updated_at")).toInstant(),null,"builtin",entry.layout());
    }
    private void mutable(String id){if(builtins.containsKey(id))throw builtinReadOnly();}
    private static String layout(String value,String fallback){if(value==null)return fallback;if(!Set.of("single","atlas").contains(value))throw invalid();return value;}
    private void lock(){jdbc.queryForObject("SELECT pack_id FROM administrator_media_pack_locks WHERE pack_id='__pets__' FOR UPDATE",String.class);}
    private long count(String sql,Object...args){Long count=jdbc.queryForObject(sql,Long.class,args);return count==null?0:count;}
    private void status(String actor,String id,String status){jdbc.update("UPDATE administrator_pets SET status=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?",status,Timestamp.from(Instant.now(clock)),actor,id);}
    private static String url(Item item){return "/media-packs/pets/"+item.id()+"/image?v="+item.sha256();}
    private static String name(Input input){if(input==null||input.name()==null||input.name().strip().isEmpty()||input.name().strip().length()>60||input.name().codePoints().anyMatch(Character::isISOControl))throw invalid();return input.name().strip();}
    private static void revision(Item item,Long expected){if(expected==null||expected!=item.revision()||item.revision()==Long.MAX_VALUE)throw new ApiException(HttpStatus.CONFLICT,"MEDIA_CONFLICT","宠物已被其他管理员修改，请刷新列表。");}
    private static void validateId(String id){if(id==null||!id.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))throw notFound();}
    private static ApiException invalid(){return new ApiException(HttpStatus.BAD_REQUEST,"VALIDATION","请填写 1–60 字的宠物名称，并检查筛选和分页参数。");}
    private static ApiException published(){return new ApiException(HttpStatus.CONFLICT,"MEDIA_PUBLISHED","请先下架宠物，再编辑或删除。");}
    private static ApiException builtinReadOnly(){return new ApiException(HttpStatus.CONFLICT,"MEDIA_BUILTIN_READ_ONLY","内置宠物使用客户端原有动作图集，仅支持修改名称；不能替换图片、下架或删除。");}
    private static ApiException capacity(){return new ApiException(HttpStatus.CONFLICT,"MEDIA_CAPACITY","宠物目录最多保留 500 项，请先清理不再使用的草稿。");}
    private static ApiException notFound(){return new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","宠物不存在或尚未发布。");}
}
