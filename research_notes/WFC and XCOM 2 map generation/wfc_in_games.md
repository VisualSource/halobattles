# Wave Function Collapse in Shipped Games: Case Studies and Practitioner Lessons

Research date: 2026-12-20. I used about 15 search/fetch calls. I could not watch the YouTube/GDC recordings. Claims about talk contents come from the session descriptions, from Tommy Thompson's secondary write-up, or from Boris the Brave's blog. These are marked as such below.

## Which shipped games used WFC or close variants, and for what?

### Takeaway
Two well-documented shipped uses exist. Caves of Qud uses WFC for building/ruin interiors inside a multi-pass pipeline, and Bad North uses it to generate whole islands on a 3D tile grid. Townscaper (irregular grid, real-time) is a third, but it is a toy, not a game with gameplay constraints. Other titles (Dead Static Drive, Proc Skater 2016, Matrix Awakens, Swapland, Bug with a Gun) are listed only in the WFC author's README, with little or no detail. I found no verified RTS or strategy title other than Bad North, which is real-time tactics.

### Cited Findings
- The WFC README (by mxgmn, the algorithm's author) says WFC "generates levels in" Bad North, Caves of Qud, Dead Static Drive, Townscaper, Matrix Awakens, "several smaller games and many prototypes" — [mxgmn/WaveFunctionCollapse README](https://github.com/mxgmn/WaveFunctionCollapse)
- The same README's ports/spinoffs list includes Proc Skater 2016 (skateparks), Swapland 2017 ("fantastic plateaus"), Bug with a Gun 2018 (platform levels), Rodina (wall decorations), Get Well Soon (7DRL 2019 roguelike), a GGJ 2019 game (Maureen's Chaotic Dungeon, where the player can reset parts of the WFC level), and DeepMind's open-ended learning team (RL training arenas) — [README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Caves of Qud** (Freehold Games). At GDC 2019, Brian Bucklew gave "Math for Game Developers: Tile-Based Map Generation using Wave Function Collapse in 'Caves of Qud'". The talk describes a multi-pass method for generating ruins based on the procedurally generated cultures that once occupied them: "Each pass applies increasingly fine levels of detail." Early passes set coarse architecture, middle passes use WFC to fill in detail, and final passes handle connectivity and population — [GDC Vault 1025913](https://gdcvault.com/play/1025913/Math-for-Game-Developers-Tile). The recording is at [YouTube AdCgi9E90jw](https://www.youtube.com/watch?v=AdCgi9E90jw) (not watched).
- Caves of Qud uses WFC "to procedurally generate different kinds of buildings, such as huts, crypts, lairs". The builders that use it include `CryptOfLandlords`/`CryptOfWarriors` (Tomb of the Eaters), `SultanDungeon` (historic sites), and `VillageBase.addInitialStructures`. The input is small multi-color `.png` templates in `wavetemplates/` (e.g. `compound.png`, `huts11`, `pillars1`, `spiral`), run through the overlapping model (`WaveCollapseFastModel`). Output colors are mapped to wall materials. Mods can add templates — [Caves of Qud wiki: Modding: Zone Procedural Generation](https://wiki.cavesofqud.com/wiki/Modding:Zone_Procedural_Generation)
- Caves of Qud also has a "static backbone" of hand-authored areas. Dungeons and wilderness are generated per game, and towns are mostly fixed — [Game Developer, J. Harris, 2022-03-10](https://www.gamedeveloper.com/design/tapping-into-the-potential-of-procedural-generation-in-caves-of-qud)
- Bucklew also gave a Roguelike Celebration 2019 talk on dungeon generation via WFC. It is listed in the Caves of Qud press kit and wiki videos page — [Caves of Qud press kit](https://cavesofqud.com/press-kit/), [wiki videos](https://wiki.cavesofqud.com/wiki/Caves_of_Qud/Videos)
- **Bad North** (Plausible Concept, 2018) is real-time tactics. Islands are built on a 3D grid from 300+ Maya-authored tiles (rock faces, beaches, stairwells). Valid neighbours are found by scanning tile edges on X/Y/Z. Generation starts with water at the bottom and sky at the top. Houses are placed first, hardcoded and level-specific rules add constraints, and some tiles span two cells — [Game Developer, Tommy Thompson, "How Townscaper Works", 2022-04-06](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making) (secondary source summarising Stålberg's talks)
- Oskar Stålberg's primary talk is "EPC2018 – Oskar Stålberg – Wave Function Collapse in Bad North" (Everything Procedural Conference 2018). It covers WFC theory, the Bad North implementation, and the tooling. I found it only via a search-result description and did not watch it — (search-result description; no fetched URL)
- **Townscaper** (2020). WFC runs in real time on an irregular grid: a hex grid split into quads, split again, then relaxed. It is combined with marching-cubes-style corner tiles. Tile selection is separate from decoration (windows, chimneys, gardens use priority rules) — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making); "WFC combined with marching cubes" — [README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Proc Skater 2016** (PROCJAM 2016) uses WFC for the skatepark and Markov chains for trick names. This claim comes from a player comment on itch.io plus the README listing — [itch.io jam page](https://itch.io/jam/procjam2016/rate/97479), [README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Matrix Awakens / City Sample.** The README claims WFC use, but Epic's City Sample documentation describes the city as built with Houdini and later the PCG framework / rule processors, and does not mention WFC. Separately, UE5 shipped an experimental "Wave Function Collapse" plugin. I could not confirm how much of Matrix Awakens WFC actually generated — [Epic City Sample docs](https://dev.epicgames.com/documentation/en-us/unreal-engine/city-sample-project-unreal-engine-demonstration); [UE forum on WFC plugin](https://forums.unrealengine.com/t/how-to-use-wave-function-collapse-plugin/617245)
- **Logic Islands** (Sublevel Games, a small commercial puzzle game) uses WFC to generate puzzle maps (devlog) — [itch devlog](https://sublevelgames.itch.io/logic-islands/devlog/971890/using-wave-function-collapse-to-solve-puzzle-map-generation-at-scale)

### Inferences
- In both well-documented shipped uses (Qud, Bad North), WFC is one stage inside a larger, hand-designed pipeline. It is never the whole generator.
- Bad North is the closest analogue to a tactics/strategy map. Its maps are small (single islands), have hardcoded objectives (houses), and run a reachability check. The constraints were bolted on rather than native to WFC.

### Gaps
- **Dead Static Drive:** I found nothing beyond the README listing. I don't know what is generated or how.
- **Dorfromantik:** no source found linking it to WFC. Treat it as unverified and likely false; its placement is player-driven.
- **Brogue-likes:** Brogue itself does not use WFC as far as I found; no source found.
- I did not obtain a transcript or slides for Bucklew's GDC/RC talks, so the detailed segmentation method is unverified.

## What did developers say in talks and postmortems?

### Takeaway
Stålberg is candid that WFC fails on long thin structures. He handles failure by full restart (Bad North) or by failing silently (Townscaper), and he had to add a separate navigability layer because "the generator doesn't know it's creating a level for a strategy game." Bucklew's framing (per the GDC abstract) is WFC as a middle "detail" pass between a coarse architecture pass and a connectivity/population pass.

### Cited Findings
- Stålberg: "The wave function collapse is pretty bad for long, thin things." — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- Stålberg: "In Bad North, if the algorithm fails, I just restart the entire thing." Validation restarts generation (from a saved state) if an island can't meet its requirements, and occasionally a level appears broken until it regenerates — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- Stålberg: "The generator doesn't know it's creating a level for a strategy game, it's just trying to make a nice wee island." — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- Bad North navigability: each tile records its entry and exit points so every house is reachable, and unreachable areas get forest instead of houses. The system was added late, is "not fully integrated", and assumes tiles are fully inter-navigable, which isn't always true. Tall small islands and islands needing long beaches are hard to generate — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- The README notes that Bad North used an unnamed heuristic for navigable tile selection — [README](https://github.com/mxgmn/WaveFunctionCollapse)
- Stålberg on Townscaper: "in Townscaper, it is actually allowed to fail silently." Unfit adjacent cells are simply ignored. Larger structures increase the delay between placement and decoration because changes ripple through the connected area — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- Bucklew's GDC 2019 abstract: coarse architecture passes, then WFC detail passes, then connectivity and population passes — [GDC Vault](https://gdcvault.com/play/1025913/Math-for-Game-Developers-Tile)
- mxgmn (the WFC author) in the 2016 HN launch thread: WFC "will work very slowly" with many patterns, and on noisy high-res inputs "you really want to use texture synthesis methods". He also said contradiction rate has no simple correlation with input size — [Hacker News 12612246](https://news.ycombinator.com/item?id=12612246)

### Inferences
- The developer quotes point to one design rule: WFC makes things look right locally, and anything gameplay needs (reachability, objectives) has to be a separate check or a hard constraint.

### Gaps
- No primary transcript of either Stålberg talk was fetched. The quotes are via Tommy Thompson's article, which is reputable but secondary.

## Common criticisms

### Takeaway
The criticisms are consistent across the algorithm's author, the leading practitioner blog, and the academic literature. WFC has no global structure, so large maps look samey. Connectivity is not guaranteed without an extra global constraint. Contradictions require restarts or backtracking. Long thin features and large maps cause failures or slowness. Tile authoring is real work (300+ tiles in Bad North).

### Cited Findings
- **No global structure.** "WFC doesn't have any global structure to it." Large maps look samey for the same reason — [Boris the Brave, "WFC Tips and Tricks", 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Weak, local guarantees.** WFC enforces NxN local patterns, and its distribution guarantee is only "weak". With "easy" tilesets (any tile always placeable), correlations fall off with distance, so there are no interesting global arrangements — [README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Connectivity.** "Without it [the path constraint], WFC will often generate a bunch of disconnected rooms or areas." Even with the constraint, a path is guaranteed but may not be a simple one, and extra junctions appear — [Boris the Brave 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Path length and global objectives.** Optimizing path length "requires global reasoning about the entire map structure, which traditional WFC cannot perform" — [arXiv 2509.09919](https://arxiv.org/html/2509.09919v2)
- **Contradictions and NP-hardness.** Deciding whether a valid output exists is NP-hard, so no fast algorithm always finishes. Contradictions can halt it, though the README claims they are "surprisingly rare" — [README](https://github.com/mxgmn/WaveFunctionCollapse). The original algorithm gives up on contradictions instead of backtracking — [HN thread](https://news.ycombinator.com/item?id=12612246)
- **Scale.** Logic Islands found 3 of 6 rulesets would "hang forever" above 7x7. They fixed it by changing what WFC generated (islands vs. walls) per ruleset, and then 12x12 generated "instantly" — [Logic Islands devlog](https://sublevelgames.itch.io/logic-islands/devlog/971890/using-wave-function-collapse-to-solve-puzzle-map-generation-at-scale). Nested WFC research targets scaling to large maps — [arXiv 2308.07307](https://arxiv.org/pdf/2308.07307.pdf)
- **Long thin structures** fail often (walls, pipes, steel supports) — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- **Authoring burden.** Bad North needed 300+ hand-modelled tiles, each with edge-scanned adjacency — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making). Qud reduces the burden by using tiny overlapping-model PNG samples instead of tile sets — [Qud wiki](https://wiki.cavesofqud.com/wiki/Modding:Zone_Procedural_Generation)
- **Performance on rich inputs.** WFC is slow with many patterns, and higher dimensions bring performance issues — [HN thread](https://news.ycombinator.com/item?id=12612246), [README](https://github.com/mxgmn/WaveFunctionCollapse)

### Inferences
- For a competitive RTS map, every property that matters (base spacing, resource parity, chokepoint count, lane connectivity) is a global property, which is exactly what WFC does not control.

### Gaps
- I did not retrieve a specific r/proceduralgeneration thread, so I have no Reddit anecdotes to cite. The criticisms above come from stronger sources anyway.

## Common hybrid patterns

### Takeaway
The pattern every shipped user and the main practitioner writer converge on is macro layout first (by another method or by hand), WFC for local fill, then explicit gameplay validation, rerolling or patching on failure. Other common tools are pinned/fixed tiles, a global path constraint, per-region tilesets, multi-cell "big" tiles, and irregular grids (Stålberg).

### Cited Findings
- **Macro → WFC → connectivity (Caves of Qud).** Coarse architecture pass, then WFC detail pass, then connectivity and population pass — [GDC Vault](https://gdcvault.com/play/1025913/Math-for-Game-Developers-Tile). Static hand-authored backbone plus procedural fill — [Game Developer 2022](https://www.gamedeveloper.com/design/tapping-into-the-potential-of-procedural-generation-in-caves-of-qud)
- **Regions with different settings.** Split the map into areas and run WFC with different tiles and weights per area, as Qud does for ruins and cities, to fight sameyness — [Boris the Brave 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Fixed tiles.** Pin entrances, exits, or authored set pieces, or draw a boundary/floorplan and let WFC fill it. Pinned path endpoints force the path constraint to connect them — [Boris the Brave 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Global path constraint.** Forces annotated tiles into one connected component. It is implemented in Boris the Brave's DeBroglie library — [Boris the Brave 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **"Generate some parts with another algorithm, then let WFC fill in details."** — [Boris the Brave 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Validate and reroll (Bad North).** Place objectives (houses) first, then run the navigability heuristic. On failure, restart from a saved state, and turn unreachable areas into forest — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- **Irregular grids (Townscaper).** Relaxed quad grid derived from hex, with WFC for structure and a separate rule-priority pass for decoration — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- **Big tiles and tile weights.** Multi-cell tiles hide the grid and allow set pieces. Very low weights on T-junction tiles make them appear only when needed. Disabling tiles per biome keeps levels coherent — [Boris the Brave 2020](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Reformulating the problem.** Logic Islands changed which layer WFC generates per ruleset, so constraints became local adjacency rules with no post-processing — [Logic Islands devlog](https://sublevelgames.itch.io/logic-islands/devlog/971890/using-wave-function-collapse-to-solve-puzzle-map-generation-at-scale)
- **Nested/hierarchical WFC** for large maps (research) — [arXiv 2308.07307](https://arxiv.org/pdf/2308.07307.pdf)

### Inferences
- A sensible split for an RTS testbed: a macro layer handles base positions, resource sites, lanes, and symmetry, using a graph, hand-made templates, or noise plus mirroring. WFC (or simple adjacency rules) dresses each region. Then a flow-field or pathfinding validation pass checks connectivity and parity, and rerolls or patches on failure.

### Gaps
- No primary source describes WFC being used for the macro layer of a shipped game. In every documented case WFC is the fill layer.

## WFC for competitive, multiplayer, strategy, or RTS maps

### Takeaway
I found no verified shipped competitive/multiplayer or RTS game that uses WFC for its maps, and no source discussing WFC with symmetry or fairness. The closest case is Bad North, a single-player tactics game, and even there the developer says the generator is unaware of strategy needs.

### Cited Findings
- Bad North's generator "doesn't know it's creating a level for a strategy game". Gameplay requirements were enforced by a separate navigability heuristic and restart — [Thompson 2022](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making)
- A targeted search for WFC in RTS/tactics devlogs turned up only puzzle, dungeon, and city generators and tutorials — [search results incl. Logic Islands](https://sublevelgames.itch.io/logic-islands/devlog/971890/using-wave-function-collapse-to-solve-puzzle-map-generation-at-scale), [gamedev.net Unity WFC map](https://gamedev.net/blogs/entry/2275361-wave-function-collapse-for-procedural-generation-in-unity/)
- Global properties (such as path length) are beyond traditional WFC's reasoning — [arXiv 2509.09919](https://arxiv.org/html/2509.09919v2)
- In the 2016 HN thread, one commenter (wodencafe) suggested WFC for a sprite-based strategy game's maps. This is speculation, not a shipped use — [HN thread](https://news.ycombinator.com/item?id=12612246)

### Inferences
- Symmetry can be had by generating one half or wedge and mirroring it, or by adding symmetric cell-pair constraints to the propagator. Both are my engineering inferences, not sourced practice. Mirroring then requires a seam/centre pass and a fairness check (equal path distances from each spawn to resources).

### Gaps
- No source on WFC plus competitive fairness or symmetry. No source on any RTS (e.g. StarCraft-like, AoE-like random maps) using WFC. AoE2's RMS scripting, for instance, is a different, template/script-based system, and I did not research it here.
