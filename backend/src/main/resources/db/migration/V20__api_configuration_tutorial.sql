CREATE TABLE api_configuration_tutorial (
    id INT NOT NULL PRIMARY KEY,
    revision BIGINT NOT NULL,
    title VARCHAR(80) NOT NULL,
    description VARCHAR(1000) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    filename VARCHAR(64),
    mime_type VARCHAR(32),
    byte_size BIGINT NOT NULL DEFAULT 0,
    updated_at DATETIME(6) NOT NULL,
    updated_by VARCHAR(36)
);
INSERT INTO api_configuration_tutorial (id,revision,title,description,enabled,byte_size,updated_at)
VALUES (1,1,'如何配置 AI 连接','从创建 API Key 到选择模型，跟着视频完成配置。',FALSE,0,CURRENT_TIMESTAMP);
