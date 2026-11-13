package com.stellatalk.backend.moments;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Bounded provider concurrency; durable database leases deduplicate work between application instances. */
@Component
public class MomentsWorker {
    private final MomentsService service;
    private final ThreadPoolExecutor executor=new ThreadPoolExecutor(2,2,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(40),runnable->{
        Thread thread=new Thread(runnable,"moments-generation");thread.setDaemon(true);return thread;
    },new ThreadPoolExecutor.AbortPolicy());
    public MomentsWorker(MomentsService service){this.service=service;}
    @Scheduled(fixedDelayString="${app.moments.scan-delay-ms:30000}",initialDelay=10000)
    public void scan(){
        if(executor.isShutdown())return;
        try {
            service.maintainDefaults();
            for(MomentsStore.InteractionDue due:service.dueInteractions()){
                try{executor.execute(()->{try{service.runInteraction(due.owner(),due.id());}catch(RuntimeException ignored){/* Durable retry state survives restarts. */}});}
                catch(java.util.concurrent.RejectedExecutionException ignored){break;}
            }
            for(MomentsStore.Due due:service.due()){
                try{executor.execute(()->{try{service.run(due.owner(),due.personaId(),false);}catch(RuntimeException ignored){/* Next scan retries. */}});}
                catch(java.util.concurrent.RejectedExecutionException ignored){break;}
            }
        }catch(RuntimeException ignored){/* Startup/migration failures must not stop future scans or log private state. */}
    }
    @PreDestroy public void stop(){executor.shutdownNow();}
}
