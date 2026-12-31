package com.stellatalk.backend.auth;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class PasswordPolicyTest {
    @Test
    void countsUnicodeCodePointsSoChinesePasswordsAreNotPenalized() {
        assertTrue(PasswordPolicy.isValid("星语庭密码测试一下吧"));
        assertFalse(PasswordPolicy.isValid("星语庭密码测试一"));
        assertTrue(PasswordPolicy.isValid("星".repeat(24)));
        assertFalse(PasswordPolicy.isValid("星".repeat(25)));
    }

    @Test
    void limitsUtf8BytesToWhatBcryptCanConsume() {
        assertTrue(PasswordPolicy.isValid("a".repeat(72)));
        assertFalse(PasswordPolicy.isValid("a".repeat(73)));
        assertFalse(PasswordPolicy.isValid("😀".repeat(18) + "ab"));
        assertTrue(PasswordPolicy.exceedsByteLimit("😀".repeat(18) + "a"));
        assertFalse(PasswordPolicy.exceedsByteLimit("😀".repeat(18)));
    }

    @Test
    void rejectsNullAndEmptyValues() {
        assertFalse(PasswordPolicy.isValid(null));
        assertFalse(PasswordPolicy.isValid(""));
    }
}
