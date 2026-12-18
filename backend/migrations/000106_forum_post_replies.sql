ALTER TABLE forum_posts
    ADD COLUMN reply_to_post_id UUID REFERENCES forum_posts(id) ON DELETE RESTRICT;
