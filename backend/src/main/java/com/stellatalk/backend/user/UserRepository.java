package com.stellatalk.backend.user;

import java.util.Optional;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserRepository extends JpaRepository<UserEntity, String> {
    boolean existsByUsernameNormalized(String usernameNormalized);
    boolean existsByEmailNormalized(String emailNormalized);
    Optional<UserEntity> findByEmailNormalized(String emailNormalized);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from UserEntity u where u.emailNormalized = :email")
    Optional<UserEntity> findByEmailNormalizedForUpdate(@Param("email") String emailNormalized);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from UserEntity u where u.id = :id")
    Optional<UserEntity> findByIdForUpdate(@Param("id") String id);
    Optional<UserEntity> findByEmailNormalizedOrUsernameNormalized(String emailNormalized, String usernameNormalized);
}
