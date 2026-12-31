package com.stellatalk.backend.moments;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Bounded provider concurrency; durable database leases deduplicate work between application instances. */
@Component
public class MomentsWorker {
    private final MomentsService service;
    private final ThreadPoolExecutor executor;
    private final Set<String> queued=ConcurrentHashMap.newKeySet();
    private static ThreadPoolExecutor executor(){return new ThreadPoolExecutor(2,2,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(40),runnable->{
        Thread thread=new Thread(runnable,"moments-generation");thread.setDaemon(true);return thread;
    },new ThreadPoolExecutor.AbortPolicy());}
    @Autowired public MomentsWorker(MomentsService service){this(service,executor());}
    MomentsWorker(MomentsService service,ThreadPoolExecutor executor){this.service=service;this.executor=executor;}
    @Scheduled(fixedDelayString="${app.moments.scan-delay-ms:30000}",initialDelay=10000)
    public void scan(){
        if(executor.isShutdown())return;
        // Maintenance and each durable queue are independent: one failed pass
        // must not suppress replies that are already ready to run.
        try{service.maintainDefaults();}catch(RuntimeException ignored){/* Next scan retries. */}
        try {
            for(MomentsStore.InteractionDue due:service.dueInteractions()){
                if(!submit("interaction:"+due.owner()+":"+due.id(),()->service.runInteraction(due.owner(),due.id())))break;
            }
        }catch(RuntimeException ignored){/* One queue cannot block the other. */}
        try {
            for(MomentsStore.Due due:service.due()){
                if(!submit("post:"+due.owner()+":"+due.personaId(),()->service.run(due.owner(),due.personaId(),false)))break;
            }
        }catch(RuntimeException ignored){/* Startup/migration failures must not stop future scans or log private state. */}
    }
    private boolean submit(String key,Runnable work){
        // Jobs waiting behind a slow provider do not yet hold a database lease.
        // Avoid filling the executor with the same job again on every scan.
        if(!queued.add(key))return true;
        try{
            executor.execute(()->{try{work.run();}catch(RuntimeException ignored){/* Durable retry remains private. */}finally{queued.remove(key);}});
            return true;
        }catch(java.util.concurrent.RejectedExecutionException ignored){queued.remove(key);return false;}
    }
    @PreDestroy public void stop(){executor.shutdownNow();}
}
