package com.stellatalk.backend.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullSource;

class AuthRegistrationValidationTest {
    private static ValidatorFactory validatorFactory;
    private static Validator validator;

    @BeforeAll
    static void createValidator() {
        validatorFactory = Validation.buildDefaultValidatorFactory();
        validator = validatorFactory.getValidator();
    }

    @AfterAll
    static void closeValidator() {
        validatorFactory.close();
    }

    @ParameterizedTest
    @MethodSource("validUsernames")
    void acceptsUsernameAtTheDtoAndServicePolicy(String username) {
        assertTrue(UsernamePolicy.isValid(username));
        assertTrue(validator.validate(request(username)).isEmpty());
    }

    @ParameterizedTest
    @NullSource
    @MethodSource("invalidUsernames")
    void rejectsUsernameAtTheDtoAndServicePolicy(String username) {
        assertFalse(UsernamePolicy.isValid(username));
        var violations = validator.validate(request(username));
        assertFalse(violations.isEmpty());
        violations.forEach(violation -> assertEquals("username", violation.getPropertyPath().toString()));
    }

    static Stream<String> validUsernames() {
        String supplementaryHan = "\uD840\uDC00";
        return Stream.of(
                "星语庭", "星语庭Ab_1.-", "abc", "A0_", "...",
                "星".repeat(32), "A".repeat(32), "星".repeat(29) + "A_.",
                supplementaryHan.repeat(3), supplementaryHan.repeat(32));
    }

    static Stream<String> invalidUsernames() {
        String supplementaryHan = "\uD840\uDC00";
        return Stream.of(
                "", "ab", "星语", "a".repeat(33), "星".repeat(33),
                supplementaryHan.repeat(2), supplementaryHan.repeat(33),
                "   ", " 星语庭", "星语庭 ", "星 语庭", "星\t语庭", "星\n语庭", "星\u3000语庭",
                "星\u200B语庭", "星\u200C语庭", "星\u200D语庭", "星\uFEFF语庭", "星\u0000语庭",
                "星语庭😀", "星语庭@", "星/语庭", "星\\语庭", "星语庭Ａ", "café", "星语庭α",
                "星语庭한", "星语庭\u0301", "星语庭\uD840");
    }

    private AuthController.RegisterRequest request(String username) {
        return new AuthController.RegisterRequest(username, "person@example.com", "a-long-test-password", null);
    }
}
