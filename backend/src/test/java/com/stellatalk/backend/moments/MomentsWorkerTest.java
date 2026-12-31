package com.stellatalk.backend.moments;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class MomentsWorkerTest {
    private ThreadPoolExecutor executor(){return new ThreadPoolExecutor(1,1,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(40));}

    @Test void maintenanceFailureDoesNotBlockAlreadyQueuedReplies() throws Exception {
        var service=mock(MomentsService.class);var executor=executor();var worker=new MomentsWorker(service,executor);
        var replied=new CountDownLatch(1);
        doThrow(new IllegalStateException("maintenance unavailable")).when(service).maintainDefaults();
        when(service.dueInteractions()).thenReturn(List.of(new MomentsStore.InteractionDue("owner","reply")));
        when(service.due()).thenReturn(List.of());
        doAnswer(call->{replied.countDown();return null;}).when(service).runInteraction("owner","reply");
        try{worker.scan();assertTrue(replied.await(2,TimeUnit.SECONDS));}finally{worker.stop();}
    }

    @Test void slowOrFailedPartnerDoesNotDuplicateItsQueueEntriesOrSuppressOtherPartners() throws Exception {
        var service=mock(MomentsService.class);var executor=executor();var worker=new MomentsWorker(service,executor);
        var started=new CountDownLatch(1);var release=new CountDownLatch(1);var replied=new CountDownLatch(1);
        when(service.dueInteractions()).thenReturn(List.of(new MomentsStore.InteractionDue("owner","bad"),new MomentsStore.InteractionDue("owner","good")));
        when(service.due()).thenReturn(List.of());
        doAnswer(call->{started.countDown();assertTrue(release.await(2,TimeUnit.SECONDS));throw new IllegalStateException("private provider failure");})
                .when(service).runInteraction("owner","bad");
        doAnswer(call->{replied.countDown();return null;}).when(service).runInteraction("owner","good");
        try{
            worker.scan();assertTrue(started.await(2,TimeUnit.SECONDS));
            for(int scan=0;scan<5;scan++)worker.scan();
            assertEquals(1,executor.getQueue().size());
            release.countDown();assertTrue(replied.await(2,TimeUnit.SECONDS));
            executor.shutdown();assertTrue(executor.awaitTermination(2,TimeUnit.SECONDS));
            verify(service,times(1)).runInteraction("owner","bad");verify(service,times(1)).runInteraction("owner","good");
        }finally{release.countDown();worker.stop();}
    }

    @Test void unavailableInteractionQueueDoesNotBlockAutomaticPosts() throws Exception {
        var service=mock(MomentsService.class);var executor=executor();var worker=new MomentsWorker(service,executor);
        var published=new CountDownLatch(1);
        when(service.dueInteractions()).thenThrow(new IllegalStateException("temporary interaction query failure"));
        when(service.due()).thenReturn(List.of(new MomentsStore.Due("owner","partner")));
        when(service.run("owner","partner",false)).thenAnswer(call->{published.countDown();return null;});
        try{worker.scan();assertTrue(published.await(2,TimeUnit.SECONDS));}finally{worker.stop();}
    }
}
