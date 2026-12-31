> Historical attribution. This edition excludes Pusheen, 蓝汐 and retired Petdex images.

# Conversation pet assets

## Four user-supplied characters added on 2026-11-16

`character-maple-witch.png` (枫绒), `character-neon-chime.png` (霓音),
`character-violet-aria.png` (绮梦), and `character-midnight-paw.png` (夜绒)
come from the user's corresponding three-view references. Display names are provisional.
Each real generated base atlas contains eight distinct poses and is normalized to
1536 × 768 RGBA with 384-pixel cells. Generation uses the imagegen skill's
unmodified `image_gen.py edit`, the requested `gpt-image-2`, and the user's
`[configured image endpoint]` endpoint. No credentials are included in assets or metadata.

Reproducible prompts, sources, keyed diagnostics and per-role normalization records
are retained under `output/imagegen/media-packs/character-<slug>/`.
`scripts/media-packs/pet_atlases.py` prepares prompts and performs the existing
chroma-key and shared-scale normalization workflow. Base violet-aria alone needs
alpha floor 10 to remove a verified isolated alpha-10 background pixel at (0, 0);
the other three use floor 9. No art is cropped and no individual frame is rescaled.
All four separate interaction atlases are installed as well, each1536×1536 RGBA
with16 distinct384-pixel frames. Maple interactions use minimal alpha floor11
for a verified isolated corner residue; other interaction sheets use9.
`--base-only` installs the base atlas used by the current conversation pet component;
separate interaction source sheets do not change that component's existing behavior.

The five added companions were identified through the user-provided local Petdex source checkout (`%USERPROFILE%/Desktop/petdex-main`). `src/lib/mock/db.ts` lists these curated pets. Their public asset locations and submitter were checked against the public Petdex manifest on 2026-11-12.

The source checkout contains the gallery/client code and references the sprite assets remotely; the original atlases and metadata were downloaded from the public Petdex asset host. Original downloads and an import report are cached locally in `.cache/petdex-import/` (not shipped).

## Source and credit

| Local file       | Original character | Submitter | Original atlas                                                | Original metadata                                     |
| ---------------- | ------------------ | --------- | ------------------------------------------------------------- | ----------------------------------------------------- |
| `boba.png`       | Boba               | railly    | https://assets.petdex.dev/curated/boba/spritesheet.webp       | https://assets.petdex.dev/curated/boba/pet.json       |
| `boxcat.png`     | Boxcat             | railly    | https://assets.petdex.dev/curated/boxcat/spritesheet.webp     | https://assets.petdex.dev/curated/boxcat/pet.json     |
| `byte-bunny.png` | Byte Bunny         | railly    | https://assets.petdex.dev/curated/byte-bunny/spritesheet.webp | https://assets.petdex.dev/curated/byte-bunny/pet.json |
| `scoop.png`      | Scoop              | railly    | https://assets.petdex.dev/curated/scoop/spritesheet.webp      | https://assets.petdex.dev/curated/scoop/pet.json      |
| `nukey.png`      | Nukey              | railly    | https://assets.petdex.dev/curated/nukey/spritesheet.webp      | https://assets.petdex.dev/curated/nukey/pet.json      |

Submitter credit source: `https://petdex.dev/api/manifest`. The downloaded `pet.json` files identify the character and description but do not include a license or author field. The corresponding public ZIP packages contain only `pet.json` and `spritesheet.webp`, with no separate license. **Asset license: not declared in the supplied metadata/packages.** The Petdex README states that pet assets belong to their submitters under their chosen license; its source-code MIT license is not applied to these asset files.

## Atlas adaptation and consistent size

- Originals: lossless WebP, 1536 x 1872 px, 8 columns x 9 rows, 192 x 208 px per source frame.
- Outputs: RGBA PNG, 512 x 256 px, 4 columns x 2 rows, 128 x 128 px per frame, matching the existing `pusheen.png` atlas.
- Output row 0: the first four frames of source row 1 (`running-right`).
- Output row 1: source idle (row 0, column 0), waiting (row 6, column 0), jumping (row 4, column 2), waving (row 3, column 1), respectively. Source rows are defined in Petdex `src/lib/pet-states.ts`. All indices are zero-based.
- Each character uses one shared union of the eight source alpha bounding boxes, one uniform scale, and one fixed offset for all frames. The source aspect ratio is preserved; individual frames are not stretched, re-centered, or resized separately.
- The existing Pusheen sitting frame has alpha bounds `(21, 35, 98, 126)`: visible height 91 px, baseline 126 px. Added atlases use a maximum visible height of 91 px and the same baseline, with a 121 px width ceiling. The runtime pet geometry remains responsible for responsive display size.

| Character  | Source union alpha box | Normalized group size | Offset in each 128 px cell | PNG bytes |
| ---------- | ---------------------- | --------------------- | -------------------------- | --------- |
| Boba       | `(10, 5, 181, 203)`    | 79 x 91 px            | `(24, 35)`                 | 106,262   |
| Boxcat     | `(5, 5, 187, 203)`     | 84 x 91 px            | `(22, 35)`                 | 97,835    |
| Byte Bunny | `(28, 5, 164, 203)`    | 63 x 91 px            | `(32, 35)`                 | 87,829    |
| Scoop      | `(7, 5, 184, 203)`     | 81 x 91 px            | `(23, 35)`                 | 106,702   |
| Nukey      | `(5, 24, 187, 183)`    | 104 x 91 px           | `(12, 35)`                 | 133,924   |

The pre-existing `pusheen.png` is unchanged.

On 2026-11-13, Boba, Boxcat, Byte Bunny, Scoop and Nukey were retired from the active selection at the user's request. Their source files and credits remain here as historical provenance; existing saved selections migrate to Pusheen without changing the enable flag.

## Generated character companions

Current human exports were reprocessed from the preserved original sources at 384 px per cell: base atlases are 1536 × 768 and the original four-pose interaction atlases are 1536 × 1536. All ten characters retain the same CSS size, common scale and fixed grid anchors; visible-height budget is 273 px, baseline 378. No image API was called and no low-resolution PNG was enlarged. The [HD re-export manifest](../../../output/imagegen/conversation-pet-legacy-hd/manifest.json) records current source sizes, parameters, hashes and acceptance. The 128 px dimensions below describe the first export and remain as generation history; retired Petdex and Pusheen assets are unaffected.

The six character companions below were newly generated from the user's supplied single-character turnaround references, using the user-authorized imagegen fallback CLI at `[configured image endpoint]` and model `gpt-image-2`. The actual command was `image_gen.py edit`; `--api-mode` was not explicitly passed, so it used the default Images API `/images/edits` endpoint. They are separate from the five Petdex companions credited above.

| Local file                   | Display name | Actual generation prompt                                                                        |
| ---------------------------- | ------------ | ----------------------------------------------------------------------------------------------- |
| `character-dusk-star.png`    | 暮星         | [character-dusk-star.txt](../../../docs/conversation-pet-prompts/character-dusk-star.txt)       |
| `character-tide-maid.png`    | 蓝汐         | [character-tide-maid.txt](../../../docs/conversation-pet-prompts/character-tide-maid.txt)       |
| `character-crystal-cat.png`  | 紫晶         | [character-crystal-cat.txt](../../../docs/conversation-pet-prompts/character-crystal-cat.txt)   |
| `character-frost-dragon.png` | 霜珑         | [character-frost-dragon.txt](../../../docs/conversation-pet-prompts/character-frost-dragon.txt) |
| `character-crimson-moon.png` | 绯月         | [character-crimson-moon.txt](../../../docs/conversation-pet-prompts/character-crimson-moon.txt) |
| `character-snowbell.png`     | 雪铃         | [character-snowbell.txt](../../../docs/conversation-pet-prompts/character-snowbell.txt)         |

The first character, 暮星, used only her single-character turnaround. Each remaining character used its own turnaround for identity and costume plus the first generated 暮星 atlas for style and registration. The group reference was used only for initial design comparison, not as an actual generation input. The actual green-background prompts are archived byte for byte; the original ideal transparent-output prompts are retained separately in the [design and generation record](../../../docs/conversation-pet-character-designs.md).

The requests specified 1536 x 768 px, but the service returned 1536 x 1024 px for all six 4 x 2 atlases. After the bundled imagegen `remove_chroma_key.py` removed the flat green background, the atlases were divided into their actual 384 x 512 px source cells. `scripts/normalize-pet-atlas.py` then used a shared eight-frame alpha union, uniform proportional scaling, and fixed per-frame offset to produce each 512 x 256 RGBA PNG with 128 x 128 px cells. The common visible motion envelope is 91 px high, matching Pusheen's scale reference. On 2026-11-13, human runtime touch/display frames increased to 160, 184, or 200 CSS px according to message-area width; Pusheen retains 56, 64, or 72 CSS px.

Two explicit cleanup options were needed. Frost Dragon and Crystal Cat used `--alpha-floor 9` to discard weak keyed-background residue with alpha at most 9; Frost Dragon's apparent top-left cell boundary contact was only this residue, not clipped artwork. Crystal Cat's first-row seam between frames three and four moved from x = 1152 to a verified transparent column at x = 1148 to preserve curled hair; the second row retained the default seams. The normalizer added the same 5 px horizontal padding to every Crystal Cat frame, preserving the original grid anchors before computing the common union and scale. No frame was independently re-centered or resized. The [generation record](../../../docs/conversation-pet-character-designs.md#实际原稿与后处理) includes the exact reproducible commands.

| Character | Normalized group size | Offset in each 128 px cell |
| --------- | --------------------- | -------------------------- |
| 暮星      | 64 x 91 px            | `(32, 35)`                 |
| 蓝汐      | 60 x 91 px            | `(34, 35)`                 |
| 紫晶      | 67 x 91 px            | `(30, 35)`                 |
| 霜珑      | 63 x 91 px            | `(32, 35)`                 |
| 绯月      | 64 x 91 px            | `(32, 35)`                 |
| 雪铃      | 65 x 91 px            | `(31, 35)`                 |

The green source images and keyed alpha intermediates remain in `output/imagegen/conversation-pets/` for local review, with only `*-source.png` and `*-alpha.png` ignored by that directory's `.gitignore`. Runtime assets are local files and do not depend on the generation endpoint or reference-image cache.

## Additional character interaction actions

Each of the six generated characters also has a sibling `character-<id>-interactions.png` atlas: 512 x 512 RGBA, four columns by four rows, sixteen 128 x 128 cells. Its rows contain attentive typing/listening, thinking, poke response, and happy greeting, with four newly drawn frames per action. The original movement atlas remains separate.

These images use the same user-authorized imagegen fallback CLI (`image_gen.py edit`), `gpt-image-2` model and `[configured image endpoint]` endpoint. A single-character reference was derived from each original atlas's complete standing pose to preserve identity, costume and rendering style. Green source images were keyed using the bundled `remove_chroma_key.py`, then uniformly normalized across all sixteen frames using `scripts/normalize-pet-interactions.py`. The shared visible motion envelope remains 91 px high with baseline 126; the app retains its existing responsive size.

The exact executed prompts, action mapping, reference preparation, rejected draft note, and processing commands are archived in the [interaction generation record](../../../docs/conversation-pet-interaction-prompts/README.md). Source/alpha images remain locally available under `output/imagegen/conversation-pet-interactions/`, ignored only by that directory's two image patterns.

## Four additional generated characters (2026-11-13)

After the user explicitly confirmed CLI/API generation, Silver Cross (银祈), Jade Rose (青蔷), Amber Bloom (琥珀), and Ruby Hood (赤璃) were generated from the four newly supplied turnarounds. Each has a separate 512 × 256 base atlas and a 512 × 512 interaction atlas, using `image_gen.py edit`, `gpt-image-2`, high quality, and the same project generation endpoint. The runtime uses only the final local assets below.

| Base atlas                   | Interaction atlas                         | Display name |
| ---------------------------- | ----------------------------------------- | ------------ |
| `character-silver-cross.png` | `character-silver-cross-interactions.png` | 银祈         |
| `character-jade-rose.png`    | `character-jade-rose-interactions.png`    | 青蔷         |
| `character-amber-bloom.png`  | `character-amber-bloom-interactions.png`  | 琥珀         |
| `character-ruby-hood.png`    | `character-ruby-hood-interactions.png`    | 赤璃         |

The base requests used each corresponding turnaround plus the original Dusk Star source solely for style and registration; interaction requests used a single-character idle reference extracted from each new base atlas. Jade Rose used magenta chroma key to retain green eyes and ribbons; the other three used green. All eight atlases preserve a uniform scale and fixed anchor across their frames. Human display frames are now responsive at 160 / 184 / 200 CSS px; Pusheen retains 56 / 64 / 72 CSS px.

The [additional-character generation record](../../../docs/conversation-pet-additional-characters.md) links all eight exact prompts, final assets and the manifest with actual sizes, alpha parameters and SHA-256 hashes. It also records the rejected Amber Bloom interaction draft and its corrected regeneration. These four generated characters are separate from the retired third-party Petdex assets credited above.

## Eight-pose interaction and gesture atlases (2026-11-13)

All ten generated human companions gain `character-<id>-interactions-v2.png` and `character-<id>-gestures.png`, each 2048 × 1024 RGBA in eight columns and four rows. The first contains typing, thinking, poke and happy; the second contains greet, cuddle, sleepy and pout. There are 64 new illustrated poses per character. Existing base and four-pose atlases remain as runtime fallbacks.

All 20 sheets and 640 poses are now visually accepted and integrated. Independent audits verified the source, prompt and runtime hashes, unique nonempty frames, transparent frame borders and downscaling. The final production build contains all 20 runtime PNGs with matching SHA-256 hashes. The complete nine-case browser suite and two supplementary cases after all sheets arrived passed.

These use the same user-authorized imagegen fallback CLI, `gpt-image-2`, high quality and project API endpoint. The initial requested source size is 3072 × 1536; the corrected Crimson Moon gesture request used 3072 × 2048. Actual returned dimensions are recorded independently in the [manifest](../../../output/imagegen/conversation-pet-motion-v2/manifest.json): eighteen 1536 × 1024 sources, one 3072 × 1536 source and one 3072 × 2048 source. Equal-sized sources share one scale over all 64 poses. When returned pixel densities differ, each complete 32-frame sheet uses one uniform downscale to the same size budget. Visible height is at most 182 px inside 256 px cells. Character artwork is downscaled, never enlarged to imply a higher source resolution.

The new planted standing actions use whole-frame shoe-anchor translation to correct source grid drift before the shared resize; there is no per-frame resize or silhouette recentering. This registration is separate from the historic fixed-grid method and is not applied to walking assets. Original anchors, translations, real source sizes, final hashes and parameters remain in that directory's per-character `*-normalization.json` files. Exact executed prompt pairs live in the [interaction prompt directory](../../../docs/conversation-pet-interaction-prompts/README.md).

## Male chibi animation atlases (2026-11-19)

The eleven runtime `male-*-atlas.png` companions are newly illustrated from the user's complete male turnarounds. Each generation used its own unscaled front/side/back reference for identity and one 384 × 384 Dusk Star idle crop for style only. All eleven real requests ran serially through the user-authorized imagegen fallback CLI, `gpt-image-2`, high quality, at `[configured image endpoint]`. No credentials are stored in these records.

The service returned 1536 × 1024 sources for the requested 1536 × 768 size. Each source contains four walking poses facing screen right, followed by idle, sit, lifted drag, and react. The existing imagegen chroma helper produced actual alpha: dragon knight and elf prince use magenta to preserve intentional green; the other nine use green. Source-bound masks remove only audited low-alpha exterior background residue and isolated non-character expression symbols. Green-edge despill changes only the G channel on the nine green-key designs; intentional green on the two magenta designs is preserved.

`scripts/process-male-pet-atlases.py` retains original and keyed sources, verifies transparent separators, and adds the same transparent padding to every frame when a hair tip or prop crosses an ideal source grid line. It preserves original frame coordinates and alpha totals before one shared proportional downscale and fixed offset. Final images are 1536 × 768 RGBA, four columns by two rows, 384 px cells, visible-height budget 273 px, baseline 378. No original frame is enlarged, independently centered, mirrored, or duplicated to create animation. All final light/dark previews and exact removal masks passed visual review before installation; 8fps walking GIFs are retained for QA. All 88 actual visible frames are distinct and have four transparent cell edges.

[The tracked animation manifest](../../../docs/male-pet-animation.json) records identity hashes, exact prompt hashes, real generated source hashes and dimensions, runtime hashes, normalization, cleanup and per-frame pixel hashes. Detailed local sources, intermediates, overlays and GIFs remain under ignored `output/imagegen/male-pets/`; the runtime catalog loads only the eleven local PNG atlases. The existing fourteen female atlases and Pusheen assets remain unchanged.

### Original static male imports (historical)

The eleven historical `male-*.webp` imports come from the user's `男性三视图` directory. Each original is a 1536 × 1024 three-view sheet. Only its front view was used: exterior white and the drawing baseline were removed, and the complete figure was proportionally reduced onto a transparent 384 × 384 canvas. These historical imports used a single static pose with dragging and positioning. They are preserved for provenance and are no longer referenced by the runtime catalog; the animation generation above supersedes them.

Reproduce with `python scripts/import-male-pets.py <source-directory>`. Source filenames, SHA-256 hashes, crop bounds, baseline removal and final hashes are recorded in [the import manifest](../../../docs/male-pet-import.json). The existing fourteen female companions retain their animation atlases; Pusheen remains an animal. `jiangshu` is displayed as 江述 based on its source filename; the supplied files do not include an authoritative Chinese name.


## Anatomy correction redraw (2026-11-20)

The user requested replacement art to correct extra hands and legs. Five real imagegen fallback CLI requests through the existing project gateway used `gpt-image-2`: new 4 x 2 base sheets for Maple Witch, Demon Lord, King and Holy Knight, plus a new 4 x 4 Maple Witch interaction sheet. The exact prompts are preserved in `docs/conversation-pet-prompts/redraw-20261120/`. Actual base sources are 1536 x 1024 RGB; the interaction source is 1536 x 1536 RGB. Old raw sources and runtime backups are retained locally. Original stable IDs, catalog names, asset filenames and runtime geometry are preserved.

The existing bundled chroma helper and repository normalizers produce 384px RGBA cells, using one shared alpha union, one proportional downscale and one fixed offset per atlas; alpha floor remains zero. New-source SHA-bound rules remove only sampled exterior green residue, isolated expression ticks, and the knight's green ground shadows. Demon Lord and King's seated capes cross ideal source separators slightly: verified transparent separators plus equal padding retain every original character pixel and local anchor. No limbs were cut, synthesized, mirrored or duplicated by postprocessing.

All 48 frames passed visible-pixel uniqueness, transparent-edge, height/baseline and source-downscale audits. Full-source, per-frame, gray, light/dark and seated-detail review found two connected arms and two connected legs per figure, without extra hands or shoes; clothing panels and tails remain distinct from limbs. [The redraw manifest](../../../docs/pet-redraw-20261120.json) records current source/prompt/runtime hashes, real dimensions, normalized frame bounds and local processing reports. The original eleven-male generation record retains its history and points the three replaced entries at the new accepted artwork.
