package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import org.junit.jupiter.api.Test;

class VaultNarrationConfigTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test void legacyPersonasAndBothNarrationStatesCanBeSaved() {
        var persona = VaultServiceTest.persona(mapper);
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        for (boolean enabled : new boolean[] {false, true}) {
            persona.put("narrationEnabled", enabled);
            assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        }
    }

    @Test void narrationRequiresABooleanWhenPresent() {
        for (var value : new com.fasterxml.jackson.databind.JsonNode[] {
                mapper.getNodeFactory().textNode("true"), mapper.getNodeFactory().numberNode(1),
                mapper.getNodeFactory().nullNode(), mapper.createArrayNode(), mapper.createObjectNode()}) {
            var persona = VaultServiceTest.persona(mapper);
            persona.set("narrationEnabled", value);
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        }
    }
}
