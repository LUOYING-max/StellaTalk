package com.stellatalk.backend.vault;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface VaultEntryRepository extends JpaRepository<VaultEntryEntity, VaultEntryId> {
    List<VaultEntryEntity> findAllByOwnerIdOrderByKindAscEntryIdAsc(String ownerId);
    Optional<VaultEntryEntity> findByOwnerIdAndKindAndEntryId(String ownerId, String kind, String entryId);
    long countByOwnerId(String ownerId);
    @Query("select coalesce(sum(length(e.ciphertext)), 0) from VaultEntryEntity e where e.ownerId = :owner")
    long storedBytes(@Param("owner") String ownerId);
}
