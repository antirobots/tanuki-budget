-- Icons (D8 screens): an emoji on categories and groups, separate from the name; on
-- accounts an emoji, a coloured letter badge, or a small picture of your own.
ALTER TABLE categories ADD COLUMN icon TEXT;
ALTER TABLE category_groups ADD COLUMN icon TEXT;
ALTER TABLE accounts ADD COLUMN icon_kind TEXT CHECK (icon_kind IN ('emoji', 'badge', 'image'));
ALTER TABLE accounts ADD COLUMN icon TEXT;          -- the emoji, or the badge's letters
ALTER TABLE accounts ADD COLUMN icon_color TEXT;    -- badge colour, '#rrggbb'
ALTER TABLE accounts ADD COLUMN icon_image TEXT;    -- a data: URL, kept small
