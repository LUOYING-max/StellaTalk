-- Uploaded pet images retain their explicit sprite layout. Existing images remain single-frame.
ALTER TABLE administrator_pets ADD COLUMN layout VARCHAR(8) NOT NULL DEFAULT 'single';

-- Built-in sprites and stable IDs remain in the client; administrators only override their names.
CREATE TABLE builtin_pet_overrides (
    pet_id VARCHAR(100) NOT NULL PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    revision BIGINT NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    updated_by VARCHAR(36) NOT NULL
);
