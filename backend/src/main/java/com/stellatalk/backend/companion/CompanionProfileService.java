package com.stellatalk.backend.companion;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.profile.AvatarValidator;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CompanionProfileService {
    private final UserCompanionProfileRepository companions;
    private final UserRepository users;
    private final Clock clock;

    public CompanionProfileService(UserCompanionProfileRepository companions, UserRepository users, Clock clock) {
        this.companions = companions;
        this.users = users;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<CompanionView> list(String ownerId) {
        requireOwner(ownerId);
        return companions.findAllByOwnerIdOrderByCreatedAtAscCompanionIdAsc(ownerId).stream()
                .map(CompanionView::from).toList();
    }

    @Transactional
    public CompanionView upsert(String ownerId, String id, UpsertCompanionRequest request) {
        validateId(id);
        if (request == null || request.displayName() == null) {
            throw invalid("displayName", "伙伴名称长度须为 1 至 100 个字符。");
        }
        String displayName = request.displayName().trim();
        if (displayName.isBlank() || displayName.codePointCount(0, displayName.length()) > 100) {
            throw invalid("displayName", "伙伴名称长度须为 1 至 100 个字符。");
        }
        String avatar = request.avatar();
        if (!AvatarValidator.isValid(avatar)) throw invalid("avatar", "头像格式无效或图片超过 200 KiB。");
        if (avatar != null && avatar.isBlank()) avatar = null;

        requireOwner(ownerId);
        Instant now = Instant.now(clock);
        UserCompanionProfileEntity entity = companions.findByOwnerIdAndCompanionId(ownerId, id)
                .orElseGet(() -> new UserCompanionProfileEntity(ownerId, id, displayName, null, now));
        entity.update(displayName, avatar, now);
        return CompanionView.from(companions.save(entity));
    }

    @Transactional
    public void delete(String ownerId, String id) {
        validateId(id);
        requireOwner(ownerId);
        companions.findByOwnerIdAndCompanionId(ownerId, id).ifPresent(companions::delete);
    }

    private void requireOwner(String ownerId) {
        if (!users.existsById(ownerId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号不存在。");
        }
    }

    private void validateId(String id) {
        if (id == null || id.isEmpty() || id.codePointCount(0, id.length()) > 200
                || id.equals(".") || id.equals("..") || id.indexOf('/') >= 0 || id.indexOf('\\') >= 0
                || id.indexOf('%') >= 0 || id.indexOf('?') >= 0 || id.indexOf('#') >= 0
                || id.codePoints().anyMatch(codePoint -> Character.isWhitespace(codePoint)
                        || Character.isSpaceChar(codePoint) || Character.isISOControl(codePoint)
                        || Character.getType(codePoint) == Character.FORMAT
                        || Character.getType(codePoint) == Character.SURROGATE)) {
            throw invalid("id", "伙伴标识长度须为 1 至 200 个字符，且不能含空白、控制字符、路径或 URL 分隔符。");
        }
    }

    private ApiException invalid(String field, String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", field + "：" + message);
    }

    public record UpsertCompanionRequest(String displayName, String avatar) { }

    public record CompanionView(String id, String displayName, String avatar, Instant createdAt, Instant updatedAt) {
        public static CompanionView from(UserCompanionProfileEntity entity) {
            return new CompanionView(entity.getCompanionId(), entity.getDisplayName(), entity.getAvatar(),
                    entity.getCreatedAt(), entity.getUpdatedAt());
        }
    }
}
