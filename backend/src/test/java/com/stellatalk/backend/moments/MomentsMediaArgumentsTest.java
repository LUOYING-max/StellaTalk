package com.stellatalk.backend.moments;

import static org.junit.jupiter.api.Assertions.*;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.moments.MomentsModels.ConfigRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MomentsMediaArgumentsTest {
    ConfigRequest config(Map<String,Object> args){return new ConfigRequest(3L,true,1,"UTC","23:00","08:00","mixed","server","images",args);}
    @Test void substitutesOnlyStringValuesAndPreservesConfiguredIdentitiesAndKeys(){
        Map<String,Object> nested=new LinkedHashMap<>();nested.put("query","{{query}}");nested.put("nullable",null);
        var args=Map.<String,Object>of("{{query}}",List.of("about {{query}}",nested),"count",3,"safe",true);
        var original=config(args);var expanded=MomentsMediaArguments.expand(original,"今天想认真看看星空。");
        assertEquals("server",expanded.mediaServerId());assertEquals("images",expanded.mediaToolName());assertEquals(3,expanded.version());
        assertTrue(expanded.mediaArguments().containsKey("{{query}}"));
        var values=(List<?>)expanded.mediaArguments().get("{{query}}");assertEquals("about 今天想认真看看星空。",values.getFirst());
        assertEquals("今天想认真看看星空。",((Map<?,?>)values.getLast()).get("query"));assertTrue(((Map<?,?>)values.getLast()).containsKey("nullable"));
        assertEquals("{{query}}",nested.get("query"));assertEquals(args,original.mediaArguments());
    }
    @Test void clipsAtUnicodeCodePointBoundaryAndFixedArgumentsRemainCompatible(){
        String content="🌟".repeat(121);var expanded=MomentsMediaArguments.expand(config(Map.of("query","{{query}}")),content);
        String query=(String)expanded.mediaArguments().get("query");assertEquals(120,query.codePointCount(0,query.length()));assertEquals("🌟".repeat(120),query);
        var fixed=Map.<String,Object>of("query","固定主题","limit",2);assertEquals(fixed,MomentsMediaArguments.expand(config(fixed),"不相关的动态").mediaArguments());
    }
    @Test void excessiveDepthNodesAndExpandedTextFailClosed(){
        Object nested="{{query}}";for(int i=0;i<10;i++)nested=Map.of("child",nested);
        var deep=config(Map.of("nested",nested));assertThrows(ApiException.class,()->MomentsMediaArguments.expand(deep,"正文"));
        var many=config(Map.of("values",new ArrayList<>(java.util.Collections.nCopies(300,"x"))));assertThrows(ApiException.class,()->MomentsMediaArguments.expand(many,"正文"));
        var big=config(Map.of("values","{{query}}".repeat(100)));assertThrows(ApiException.class,()->MomentsMediaArguments.expand(big,"想".repeat(120)));
    }
    @Test void schemaLimitsOnlyTheAutomaticFragmentAndKeepsUnicodeAndFixedText(){
        var schema=Map.<String,Object>of("properties",Map.of("query",Map.of("type","string","maxLength",100)));
        var template=config(Map.of("query","前缀 {{query}} 后缀"));
        String query=(String)MomentsMediaArguments.expand(template,"🌟".repeat(121),schema).mediaArguments().get("query");
        assertEquals("前缀 "+"🌟".repeat(47)+" 后缀",query);
        assertEquals(100,query.length());
        assertEquals("前"+"🌟".repeat(49),MomentsMediaArguments.expand(config(Map.of("query","前{{query}}")),"🌟".repeat(121),schema).mediaArguments().get("query"));
        assertEquals("想".repeat(100),MomentsMediaArguments.expand(config(Map.of("query","{{query}}")),"想".repeat(121),schema).mediaArguments().get("query"));
        var repeated=config(Map.of("query","{{query}} / {{query}}"));
        assertEquals("🌟".repeat(24)+" / "+"🌟".repeat(24),MomentsMediaArguments.expand(repeated,"🌟".repeat(121),schema).mediaArguments().get("query"));
        String fixed="固定".repeat(60);
        assertEquals(fixed,MomentsMediaArguments.expand(config(Map.of("query",fixed+"{{query}}")),"正文",schema).mediaArguments().get("query"));
        assertEquals("fixed",MomentsMediaArguments.expand(config(Map.of("query","fixed")),"正文",schema).mediaArguments().get("query"));
    }
    @Test void nestedObjectAndArrayStringSchemasLimitTheirOwnFragments(){
        var schema=Map.<String,Object>of("properties",Map.of("nested",Map.of("properties",Map.of(
                "values",Map.of("items",Map.of("type","string","maxLength",5))))));
        var expanded=MomentsMediaArguments.expand(config(Map.of("nested",Map.of("values",List.of("{{query}}","fixed")))),"🌟".repeat(121),schema);
        assertEquals(Map.of("nested",Map.of("values",List.of("🌟🌟","fixed"))),expanded.mediaArguments());
    }
}
