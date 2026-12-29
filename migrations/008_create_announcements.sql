CREATE TABLE announcements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    title varchar(120) NOT NULL,
    content text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT announcements_title_not_empty CHECK (length(trim(title)) > 0),
    CONSTRAINT announcements_content_not_empty CHECK (length(trim(content)) > 0)
);

CREATE INDEX announcements_created_at_idx ON announcements (created_at DESC, id DESC);
