ALTER TABLE api_configuration_tutorial ADD COLUMN provider_id VARCHAR(32) NOT NULL DEFAULT 'general';
CREATE UNIQUE INDEX uk_api_tutorial_provider ON api_configuration_tutorial (provider_id);

-- Keep the previous, unclassified tutorial in its own category. Never copy it to every provider.
INSERT INTO api_configuration_tutorial (id,provider_id,revision,title,description,enabled,byte_size,updated_at) VALUES
(2,'doubao',1,'豆包配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(3,'glm',1,'GLM · 智谱配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(4,'kimi',1,'Kimi 配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(5,'deepseek',1,'DeepSeek 配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(6,'minimax',1,'MiniMax 配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(7,'qwen',1,'Qwen · 通义千问配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(8,'openai',1,'OpenAI 配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(9,'anthropic',1,'Anthropic 配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(10,'gemini',1,'Google Gemini 配置教程','',FALSE,0,CURRENT_TIMESTAMP),
(11,'grok',1,'Grok · xAI 配置教程','',FALSE,0,CURRENT_TIMESTAMP);
