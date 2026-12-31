package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.profile.PersonaMediaValidator;
import java.util.List;
import java.util.Arrays;
import java.util.Base64;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class VaultPersonaMediaTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private static final String PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final String GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    private ObjectNode item(String id, String kind, String url) {
        return mapper.createObjectNode().put("id", id).put("kind", kind).put("name", "开心抱抱").put("url", url).put("createdAt", 1);
    }
    @Test void partnerImagesAndAnimatedStickersAreAcceptedAlongsideSendingCapability() {
        var persona = VaultServiceTest.persona(mapper);
        persona.putArray("mediaLibrary").add(item("photo", "image", PNG)).add(item("hug", "sticker", GIF));
        persona.putObject("agent").put("enabled", true).put("maxToolCalls", 3).putArray("tools").add("send_media");
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
    }
    @Test void unknownSourcesDuplicateIdsAndOversizedLibrariesAreRejected() {
        for (String url : List.of("https://example.test/p.png", "file:///C:/p.png", "data:image/svg+xml;base64,PHN2Zy8+",
                "data:image/gif;base64,SGVsbG8=", PNG + "A".repeat(PersonaMediaValidator.MAX_ITEM_LENGTH))) {
            var persona = VaultServiceTest.persona(mapper);
            persona.putArray("mediaLibrary").add(item("bad", "image", url));
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        }
        var duplicate = mapper.createArrayNode().add(item("same", "image", PNG)).add(item("same", "sticker", GIF));
        assertFalse(PersonaMediaValidator.isValid(duplicate));
        var oversized = mapper.createArrayNode();
        for (int n = 0; n < 101; n++) oversized.add(item("item-" + n, "image", PNG));
        assertFalse(PersonaMediaValidator.isValid(oversized));
        assertFalse(PersonaMediaValidator.isValid(mapper.createArrayNode().add(item("item", "audio", PNG))));
    }

    @Test void oneHundredMaximumSizeImagesFitAlongsideTheFullPersonaRequest() {
        byte[] header = {(byte) 255, (byte) 216, (byte) 255};
        String prefix = "data:image/jpeg;base64,";
        int count = ((PersonaMediaValidator.MAX_ITEM_LENGTH - prefix.length()) / 4) * 3;
        String image = prefix + Base64.getEncoder().encodeToString(Arrays.copyOf(header, count));
        var persona = VaultServiceTest.persona(mapper)
                .put("avatar", prefix + Base64.getEncoder().encodeToString(Arrays.copyOf(header, 150_000)))
                .put("cover", prefix + Base64.getEncoder().encodeToString(Arrays.copyOf(header, ((512 * 1024 - prefix.length()) / 4) * 3)))
                .put("systemPrompt", "\u001f".repeat(100_000)).put("memory", "\u001f".repeat(100_000));
        var library = persona.putArray("mediaLibrary");
        for (int n = 0; n < 100; n++) library.add(item("item-" + n, n % 2 == 0 ? "image" : "sticker", image));
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        assertEquals(100 * PersonaMediaValidator.MAX_ITEM_LENGTH, PersonaMediaValidator.MAX_LIBRARY_LENGTH);
        var request = mapper.createObjectNode().put("version", Long.MAX_VALUE);
        request.set("data", persona);
        assertTrue(request.toString().getBytes(StandardCharsets.UTF_8).length < VaultRequestLimitFilter.MAX_PERSONA_REQUEST_BYTES);
        library.add(item("item-100", "image", PNG));
        assertFalse(PersonaMediaValidator.isValid(library));
    }
}
