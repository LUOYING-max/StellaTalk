package com.stellatalk.backend.companion;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserCompanionProfileRepository extends JpaRepository<UserCompanionProfileEntity, UserCompanionProfileId> {
    List<UserCompanionProfileEntity> findAllByOwnerIdOrderByCreatedAtAscCompanionIdAsc(String ownerId);
    Optional<UserCompanionProfileEntity> findByOwnerIdAndCompanionId(String ownerId, String companionId);
}
