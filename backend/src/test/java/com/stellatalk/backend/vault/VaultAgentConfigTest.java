package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import org.junit.jupiter.api.Test;

class VaultAgentConfigTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test void oldPersonasAndOptionalAgentConfigurationAreBothAccepted() {
        ObjectNode persona = VaultServiceTest.persona(mapper);
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        ObjectNode agent = persona.putObject("agent").put("enabled", true).put("maxToolCalls", 3);
        agent.putArray("tools").add("read_memory").add("search_chat_history").add("create_reminder").add("read_webpage").add("mcp:search-service");
        agent.put("explicitlyDisabled", false);
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        agent.put("enabled", false).put("explicitlyDisabled", true);
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        agent.put("explicitlyDisabled", "true");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
    }

    @Test void mediaChoiceIsOptionalAndOnlyAcceptsBooleans() {
        ObjectNode persona = VaultServiceTest.persona(mapper);
        ObjectNode agent = persona.putObject("agent").put("enabled", true).put("maxToolCalls", 3);
        agent.putArray("tools").add("read_memory");
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        for (boolean disabled : new boolean[] {true, false}) {
            agent.put("mediaExplicitlyDisabled", disabled);
            assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        }
        for (String invalid : new String[] {"null", "\"true\"", "\"false\"", "0", "1", "{}", "[]"}) {
            agent.set("mediaExplicitlyDisabled", assertDoesNotThrow(() -> mapper.readTree(invalid)));
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        }
    }

    @Test void defaultMediaCapabilityDoesNotConsumeTheOriginalToolCapacity() {
        ObjectNode persona = VaultServiceTest.persona(mapper);
        ObjectNode agent = persona.putObject("agent").put("enabled", true).put("maxToolCalls", 3);
        ArrayNode tools = agent.putArray("tools");
        for (int index = 0; index < 50; index++) tools.add("mcp:server-" + index);
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        tools.add("send_media");
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        tools.remove(50);
        tools.add("mcp:server-50");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        tools.add("send_media");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        agent.putArray("tools").add("send_media").add("send_media");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
    }

    @Test void rejectsUnknownCapabilitiesInvalidIdsDuplicatesAndUnboundedExecution() {
        ObjectNode persona = VaultServiceTest.persona(mapper);
        ObjectNode agent = persona.putObject("agent").put("enabled", true).put("maxToolCalls", 7);
        agent.putArray("tools").add("read_memory");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        agent.put("maxToolCalls", 3);
        for (String value : new String[] {"arbitrary_shell", "mcp:../other", "mcp:server with spaces"}) {
            agent.putArray("tools").add(value);
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        }
        agent.putArray("tools").add("read_memory").add("read_memory");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
    }
}
