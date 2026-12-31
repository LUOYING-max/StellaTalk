package com.stellatalk.backend.auth;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface VerificationCodeRepository extends JpaRepository<VerificationCodeEntity, String> {
    long countByUserIdAndCreatedAtAfter(String userId, Instant after);
    Optional<VerificationCodeEntity> findFirstByUserIdOrderByCreatedAtDesc(String userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<VerificationCodeEntity> findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(String userId);

    @Modifying
    @Query("update VerificationCodeEntity c set c.consumedAt = :now where c.userId = :userId and c.consumedAt is null")
    int consumeActiveForUser(@Param("userId") String userId, @Param("now") Instant now);
}
