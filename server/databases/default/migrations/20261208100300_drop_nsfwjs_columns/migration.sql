-- The nsfwjs score and score set. The vision model gives a label only, and vision_model names it.
ALTER TABLE scans DROP COLUMN nsfw_score, DROP COLUMN nsfw_categories;
