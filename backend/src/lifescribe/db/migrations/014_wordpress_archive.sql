-- WordPress Markdown Archive Kit rich article bodies, comments & stable (site, wordpress_id) index

CREATE TABLE IF NOT EXISTS article_bodies (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    format TEXT NOT NULL DEFAULT 'wordpress-archive-kit',
    site_url TEXT NOT NULL DEFAULT '',
    wordpress_id INTEGER,
    markdown_body TEXT NOT NULL DEFAULT '',
    comments_json TEXT NOT NULL DEFAULT '[]',
    embeds_json TEXT NOT NULL DEFAULT '[]',
    links_json TEXT NOT NULL DEFAULT '[]',
    media_map_json TEXT NOT NULL DEFAULT '[]',
    body_sha256 TEXT NOT NULL DEFAULT '',
    text_sha256 TEXT NOT NULL DEFAULT '',
    comments_sha256 TEXT NOT NULL DEFAULT '',
    source_html_sha256 TEXT NOT NULL DEFAULT '',
    file_sha256 TEXT NOT NULL DEFAULT '',
    local_checksum_mismatch INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_article_bodies_site_wpid
    ON article_bodies(site_url, wordpress_id);
