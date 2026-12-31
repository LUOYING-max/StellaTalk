-- Reserve quota/publication locks for the eleven new built-in male characters.
-- Their picture/sticker libraries remain empty until administrators publish media.
INSERT INTO administrator_media_pack_locks (pack_id) VALUES
('character-jiangshu'), ('character-luzhi'), ('character-xieguanlan'),
('character-knight'), ('character-mage'), ('character-demonlord'),
('character-dragknight'), ('character-elfprince'), ('character-priest'),
('character-assassin'), ('character-king');
