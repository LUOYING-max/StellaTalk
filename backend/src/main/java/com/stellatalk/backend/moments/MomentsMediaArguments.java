package com.stellatalk.backend.moments;

import com.stellatalk.backend.moments.MomentsModels.ConfigRequest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Explicit data substitution only. Tool identities, object keys and unshared conversation data never enter it. */
final class MomentsMediaArguments {
    private static final String QUERY = "{{query}}";
    private MomentsMediaArguments() { }
    static ConfigRequest expand(ConfigRequest config,String publishedContent) {
        return expand(config,publishedContent,Map.of());
    }
    static ConfigRequest expand(ConfigRequest config,String publishedContent,Map<String,Object> schema) {
        String text=publishedContent==null?"":publishedContent.strip();
        int end=text.offsetByCodePoints(0,Math.min(120,text.codePointCount(0,text.length())));
        String query=text.substring(0,end);
        Counter counter=new Counter();
        @SuppressWarnings("unchecked")
        Map<String,Object> args=(Map<String,Object>)value(config.mediaArguments()==null?Map.of():config.mediaArguments(),query,schema,0,counter);
        return new ConfigRequest(config.version(),config.enabled(),config.dailyLimit(),config.timezone(),config.quietStart(),
                config.quietEnd(),config.mediaPolicy(),config.mediaServerId(),config.mediaToolName(),args);
    }
    private static Object value(Object input,String query,Object rawSchema,int depth,Counter counter) {
        if(depth>8||++counter.nodes>256) throw MomentsRules.invalid();
        Map<?,?> schema=rawSchema instanceof Map<?,?> map?map:Map.of();
        if(input instanceof String string) {
            String fixed=string.replace(QUERY,"");
            int occurrences=(string.length()-fixed.length())/QUERY.length();
            String fragment=query;
            if(occurrences>0 && schema.get("maxLength") instanceof Number maximum && maximum.intValue()>=0) {
                // Match the validator's UTF-16 length, preserving fixed user text and Unicode boundaries.
                int budget=Math.max(0,(maximum.intValue()-fixed.length())/occurrences);
                int end=Math.min(fragment.length(),budget);
                if(end>0 && end<fragment.length() && Character.isHighSurrogate(fragment.charAt(end-1)))end--;
                fragment=fragment.substring(0,end);
            }
            String expanded=string.replace(QUERY,fragment);
            counter.characters+=expanded.length();
            if(counter.characters>8192) throw MomentsRules.invalid();
            return expanded;
        }
        if(input instanceof Map<?,?> map) {
            Map<String,Object> result=new LinkedHashMap<>();
            for(var item:map.entrySet()) {
                if(!(item.getKey() instanceof String key)) throw MomentsRules.invalid();
                counter.characters+=key.length();
                if(counter.characters>8192) throw MomentsRules.invalid();
                Object child=schema.get("properties") instanceof Map<?,?> properties && properties.containsKey(key)
                        ?properties.get(key):schema.get("additionalProperties");
                result.put(key,value(item.getValue(),query,child,depth+1,counter));
            }
            return Collections.unmodifiableMap(result);
        }
        if(input instanceof List<?> list) {
            List<Object> result=new ArrayList<>();
            for(Object item:list) result.add(value(item,query,schema.get("items"),depth+1,counter));
            return Collections.unmodifiableList(result);
        }
        if(input==null||input instanceof Boolean||input instanceof Number) return input;
        throw MomentsRules.invalid();
    }
    private static class Counter {int nodes;int characters;}
}
