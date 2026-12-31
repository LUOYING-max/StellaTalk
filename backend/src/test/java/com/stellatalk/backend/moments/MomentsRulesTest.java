package com.stellatalk.backend.moments;

import static org.junit.jupiter.api.Assertions.*;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.moments.MomentsModels.ConfigRequest;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class MomentsRulesTest {
    ConfigRequest config(int limit,String start,String end,String timezone){return new ConfigRequest(0L,true,limit,timezone,start,end,"mixed","","",Map.of());}
    @Test void stableSlotsSpreadAcrossPersonasDaysAndAllRemainOutsideQuietHours(){
        var c=config(3,"23:00","08:00","Asia/Shanghai");var date=LocalDate.of(2026,11,13);
        var slots=MomentsRules.slots("owner","persona",c,date);assertEquals(slots,MomentsRules.slots("owner","persona",c,date));assertEquals(3,slots.size());
        for(long at:slots){assertFalse(MomentsRules.quiet(c,at));assertEquals(date,Instant.ofEpochMilli(at).atZone(ZoneId.of(c.timezone())).toLocalDate());}
        assertNotEquals(slots,MomentsRules.slots("owner","other",c,date));assertNotEquals(slots,MomentsRules.slots("owner","persona",c,date.plusDays(1)));
        assertTrue(slots.get(1)-slots.get(0)>=60000);assertTrue(slots.get(2)-slots.get(1)>=60000);
    }
    @Test void oneToThreeDailySlotsCoverDstTransitionsAndNarrowAwakeWindows(){
        for(String zone:List.of("America/New_York","Europe/Berlin","Asia/Shanghai"))
            for(LocalDate date:List.of(LocalDate.of(2026,3,8),LocalDate.of(2026,11,1)))
                for(int limit=1;limit<=3;limit++){
                    var c=config(limit,"23:00","08:00",zone);var slots=MomentsRules.slots("owner","persona",c,date);assertEquals(limit,slots.size());
                    for(long at:slots)assertFalse(MomentsRules.quiet(c,at));
                    long noon=date.atTime(12,0).atZone(ZoneId.of(zone)).toInstant().toEpochMilli();
                    long duration=MomentsRules.dayEnd(c,noon)-MomentsRules.dayStart(c,noon);assertTrue(duration>=23*3600000L&&duration<=25*3600000L);
                }
        var narrow=config(3,"08:01","08:00","UTC");assertEquals(3,MomentsRules.slots("o","p",narrow,LocalDate.of(2026,11,13)).size());
    }
    @Test void quietHandlesOvernightDaytimeAndEqualBounds(){
        long night=Instant.parse("2026-11-13T23:30:00Z").toEpochMilli(),noon=Instant.parse("2026-11-13T12:00:00Z").toEpochMilli();
        assertTrue(MomentsRules.quiet(config(1,"23:00","08:00","UTC"),night));assertFalse(MomentsRules.quiet(config(1,"23:00","08:00","UTC"),noon));
        assertTrue(MomentsRules.quiet(config(1,"10:00","14:00","UTC"),noon));assertFalse(MomentsRules.quiet(config(1,"00:00","00:00","UTC"),night));
        long next=MomentsRules.nextAwake(config(1,"23:00","08:00","UTC"),night);assertEquals(Instant.parse("2026-11-14T08:00:00Z").toEpochMilli(),next);
    }
    @Test void validationRejectsMalformedRangesNullRolesAndUnboundedContext(){
        for(int limit:new int[]{0,4})assertThrows(ApiException.class,()->MomentsRules.validate(config(limit,"23:00","08:00","UTC")));
        for(String time:List.of("24:00","9:00","23:60"))assertThrows(ApiException.class,()->MomentsRules.validate(config(1,time,"08:00","UTC")));
        assertThrows(ApiException.class,()->MomentsRules.validate(config(1,"23:00","08:00","not-a-timezone")));
        assertThrows(ApiException.class,()->MomentsRules.context(List.of(new ContextMessage(null,"x",1)),10));
        assertThrows(ApiException.class,()->MomentsRules.context(java.util.Collections.nCopies(13,new ContextMessage("user","x",1)),10));
        assertEquals(10,MomentsRules.context(List.of(new ContextMessage("user","x",100)),10).getFirst().createdAt());
    }
    @Test void generatedContentCannotInventLinksAndNearDuplicatesAreRejected(){
        for(String value:List.of(""," ","```bad","{\"bad\":1}","看图 https://invented.example/x.png","x".repeat(2001)))
            assertThrows(ApiException.class,()->MomentsRules.content(value));
        assertEquals("干净的正文。",MomentsRules.content("\u202e干净的正文。\0"));
        assertTrue(MomentsRules.duplicate("今天想认真收好小小的心愿。",List.of("今天，想认真收好小小的心愿！")));
        assertTrue(MomentsRules.duplicate("这是一条足够长的动态，希望把每一天的小小变化都认真记下来。",List.of("这是一条足够长的动态，希望把每一天的小小变化都认真记下来！")));
        assertFalse(MomentsRules.duplicate("想聊一聊新的主题。",List.of("今天认真记住的小心愿。")));
    }
    @Test void nextSlotIsAlwaysFutureAndDoesNotReplayMissedDays(){
        var c=config(2,"23:00","08:00","UTC");long after=Instant.parse("2026-11-13T22:59:59Z").toEpochMilli();
        long next=MomentsRules.nextSlot("owner","persona",c,after);assertTrue(next>after);assertEquals("2026-11-14",MomentsRules.localDate(c,next));assertFalse(MomentsRules.quiet(c,next));
    }
}
