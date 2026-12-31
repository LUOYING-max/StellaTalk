CREATE TABLE feedback_threads (
    id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    client_request_id VARCHAR(36) NOT NULL,
    last_message_sequence BIGINT NOT NULL DEFAULT 0,
    user_read_sequence BIGINT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_feedback_thread_request UNIQUE (user_id, client_request_id),
    INDEX ix_feedback_threads_user_updated (user_id, updated_at, id),
    INDEX ix_feedback_threads_updated (updated_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feedback_messages (
    id VARCHAR(36) NOT NULL,
    thread_id VARCHAR(36) NOT NULL,
    sequence_no BIGINT NOT NULL,
    actor_id VARCHAR(36) NOT NULL,
    client_request_id VARCHAR(36) NOT NULL,
    sender_role VARCHAR(8) NOT NULL,
    body TEXT NOT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_feedback_message_sequence UNIQUE (thread_id, sequence_no),
    CONSTRAINT uq_feedback_message_request UNIQUE (actor_id, client_request_id),
    INDEX ix_feedback_messages_unread (thread_id, sender_role, sequence_no),
    INDEX ix_feedback_messages_actor_created (actor_id, sender_role, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
