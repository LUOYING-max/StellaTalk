ALTER TABLE announcements
    ADD COLUMN daily_reminder BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN sponsorship BOOLEAN NOT NULL DEFAULT FALSE,
    ADD INDEX ix_announcements_daily (published, daily_reminder, published_at, id);
