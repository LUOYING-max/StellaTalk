package com.stellatalk.backend.profile;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserProfileEntity;
import com.stellatalk.backend.user.UserProfileRepository;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProfileService {
    private final UserRepository users;
    private final UserProfileRepository profiles;
    private final Clock clock;

    public ProfileService(UserRepository users, UserProfileRepository profiles, Clock clock) {
        this.users = users;
        this.profiles = profiles;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public UserView get(String userId) {
        UserEntity user = requireUser(userId);
        UserProfileEntity profile = requireProfile(userId);
        return UserView.from(user, profile);
    }

    @Transactional
    public UserView update(String userId, UpdateProfileRequest request) {
        UserEntity user = requireUser(userId);
        UserProfileEntity profile = requireProfile(userId);
        String displayName = request.displayName() == null ? profile.getDisplayName() : request.displayName().trim();
        String avatar = request.avatar() == null ? profile.getAvatar() : request.avatar();
        String cover = request.cover() == null ? profile.getCover() : request.cover();
        String bio = request.bio() == null ? profile.getBio() : request.bio();
        String locale = request.locale() == null ? profile.getLocale() : request.locale();
        String timeZone = request.timeZone() == null ? profile.getTimeZone() : request.timeZone();

        if (displayName.isBlank() || displayName.length() > 40) {
            throw invalid("displayName", "显示名称长度须为 1 至 40 个字符。");
        }
        if (!AvatarValidator.isValid(avatar)) throw invalid("avatar", "头像格式无效或图片超过 200 KiB。");
        if (avatar != null && avatar.isBlank()) avatar = null;
        if (!CoverValidator.isValid(cover)) throw invalid("cover", "封面须为不超过 2 MiB 的静态图、GIF、APNG、动态 WebP、MP4 或 WebM 背景，动画单轮或视频时长不能超过 10 秒。");
        if (cover != null && cover.isEmpty()) cover = null;
        if (bio.length() > 500) throw invalid("bio", "个人简介不能超过 500 个字符。");
        if (!locale.matches("[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*")) {
            throw invalid("locale", "语言标识格式无效。");
        }
        try {
            ZoneId.of(timeZone);
        } catch (RuntimeException exception) {
            throw invalid("timeZone", "时区须使用有效的 IANA 时区名称。");
        }

        profile.update(displayName, avatar, cover, bio, locale, timeZone, Instant.now(clock));
        return UserView.from(user, profiles.save(profile));
    }

    private UserEntity requireUser(String userId) {
        return users.findById(userId).orElseThrow(() ->
                new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号不存在。"));
    }

    private UserProfileEntity requireProfile(String userId) {
        return profiles.findById(userId).orElseThrow(() ->
                new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号资料不存在。"));
    }

    private ApiException invalid(String field, String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", field + "：" + message);
    }

    public record UpdateProfileRequest(String displayName, String avatar, String cover, String bio,
            String locale, String timeZone) { }
}
