# Wave Function Collapse (WFC) for Procedural 2D Grid Map Generation

Research date: 2026-12-20. Source dates are given inline. Focus: 2D top-down grids, with 3D mentioned briefly.

## 1. How does WFC work, and where did it come from?

### Takeaway
WFC is a greedy constraint solver that does not backtrack. Every cell starts with a domain holding all tiles or patterns (the "wave"). The loop is:
1. Pick the uncollapsed cell with the lowest nonzero Shannon entropy.
2. Collapse it to one weighted-random option.
3. Propagate arc consistency (AC-3/AC-4 style) until nothing changes.
4. Repeat until every cell is collapsed, or a contradiction (an empty domain) occurs.

Maxim Gumin released it in 2016 (mxgmn/WaveFunctionCollapse). It builds on Paul Merrell's model synthesis work (2007 dissertation; the WFC README cites 2009). WFC adds the overlapping NxN model, the min-entropy heuristic and a tile symmetry system.

### Cited Findings
- Goal: "generates bitmaps that are locally similar to the input bitmap." Condition (C1): the output contains only NxN patterns found in the input. Condition (C2), weak form: pattern frequencies roughly match the input. A typical N is 3. — [mxgmn/WaveFunctionCollapse README](https://github.com/mxgmn/WaveFunctionCollapse) (repo active; ~25.6k stars at capture)
- Steps in the README:
  - Read the input and count NxN patterns, optionally adding rotations and reflections.
  - Initialize the wave with every coefficient true ("completely unobserved").
  - **Observation:** pick the element with "lowest Shannon entropy" (minimal nonzero) and collapse it according to its coefficients and the input pattern distribution.
  - **Propagation:** push the consequences through the wave.
  - **Termination:** stop when every element is either observed or contradictory. Output is returned only if all are observed.

  — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- The "quantum" name is a metaphor. The coefficients are real numbers or booleans, not complex numbers. — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- Gumin tried loopy belief propagation first. He switched to constraint propagation with a saved stationary distribution because BP was slower without heavy parallelization. — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- Credits: WFC builds on Merrell, who "derives adjacency constraints between tiles from an example model." WFC generalizes this to NxN overlapping patterns, so a single image can be the input. WFC is credited with adding the lowest-entropy heuristic and the symmetry system. Merrell's incremental-modification (modify-in-blocks) technique is *not* used in WFC. — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- The README's background references include Mackworth's arc consistency (1977), Mohr & Henderson's AC-4 (1986), Harrison's dissertation (2005), and Efros & Leung texture synthesis (1999). — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- Model synthesis is from Merrell's 2007 PhD dissertation, so its core ideas came "a full decade earlier" than WFC (2016).
  - Model synthesis visits cells in a **linear scanline order**. WFC uses min-entropy.
  - Model synthesis uses **AC-4** propagation: a tile is removed from a cell when all its supporting adjacencies are gone.
  - On the Escheresque sample, Merrell's method preferred some linear scans over min-entropy.
  - Naive WFC must search repeatedly for the min-entropy cell, a cost that linear scans avoid.

  — [Boris the Brave, "Model Synthesis and Modifying in Blocks" (2021-10-26)](https://www.boristhebrave.com/2021/10/26/model-synthesis-and-modifying-in-blocks/)
- Boris the Brave's version of the core loop:
  - Each cell has a boolean domain with one entry per tile.
  - While any cell has more than one option, pick the least-entropy cell. With equal weights, that is the cell with the fewest options (≥2). Otherwise minimize −Σ pᵢ log pᵢ.
  - Pick a random tile from the domain, then propagate.
  - Propagation uses a queue of changed cells and rechecks only the constraints touching them.

  — [Boris the Brave, "Wave Function Collapse Explained" (2020-04-13, updated 2025-02-28)](https://www.boristhebrave.com/2020/04/13/wave-function-collapse-explained/)
- **AC-4 style support counts:** store, for each (cell, direction, tile), how many tiles in the neighbor's domain are still compatible. When a count reaches 0, remove that tile and enqueue the cell. This replaces nested loops over domains. — [Boris the Brave (2020)](https://www.boristhebrave.com/2020/04/13/wave-function-collapse-explained/)
- Entropy for weighted options (Heaton's form): `H = log(Σw) − (Σ w·log w)/Σw`, computed over the remaining tiles. The chosen tile is sampled in proportion to its weight. — [Robert Heaton, "The Wavefunction Collapse Algorithm explained very clearly" (2018-12-17)](https://robertheaton.com/2018/12/17/wavefunction-collapse-algorithm/)
- Karth & Smith, "WaveFunctionCollapse is constraint solving in the wild," FDG 2017 (DOI 10.1145/3102071.3110566).
  - The paper explains WFC in constraint-solving terms and probes it with an answer set programming (ASP) surrogate implementation.
  - It notes that WFC is a "non-backtracking, greedy search method."

  — [bibtex record](https://bibtex.github.io/FDG-2017-KarthS.html); [eScholarship](https://escholarship.org/uc/item/1f29235t) (abstract seen via search snippet only)

### Inferences
- An implementer can map WFC onto a CSP:
  - variables = cells
  - domains = bitsets of tile or pattern IDs
  - constraints = a binary adjacency table `compatible[dir][tileA] → bitset of tileB`
- The propagator is AC-3 if it re-filters neighbors from scratch, or AC-4 if it keeps support counters, as mxgmn's and Merrell's do.
- A common performance trick is to cache the entropy terms per cell (Σw, Σw·log w) and update them on each ban, so recomputing entropy is O(1).
- Gumin's implementation breaks ties among equal-entropy cells with a small random noise term. This comes from memory of the source code and is unverified here.

### Gaps
- I did not open the full text of Merrell's 2007 dissertation or his 2009/2010 papers ("Model Synthesis: A General Procedural Modeling Algorithm," IEEE TVCG 2011, recalled from memory). Dates and titles beyond Boris's summary are unverified.
- I could not load the IEEE ToG/ToG-adjacent Karth & Smith journal paper (IEEE doc 9421370, believed to be "WaveFunctionCollapse: Content Generation via Constraint Solving and Machine Learning," IEEE Transactions on Games, ~2021). The page returned empty, so the title and contents are unverified.

## 2. Overlapping model vs. simple tiled model

### Takeaway
- **Overlapping model:** learns every NxN window from one sample bitmap, optionally augmented with rotations and reflections. Two patterns are compatible if their overlapping regions agree. Weights are pattern frequencies. The output pixel is the top-left (or averaged) value of each pattern.
- **Simple tiled model:** takes an explicit tile list, adjacency rules or edge sockets, a symmetry class per tile, and hand-set weights.

For an RTS map with authored terrain tiles, the simple tiled model plus sockets is the usual choice. The overlapping model suits learning "looks like this example map" textures.

### Cited Findings
- The simple tiled model is the 1×2-pattern special case of the overlapping model, and its propagation is "just adjacency constraint propagation." The relationship is likened to first-order vs. higher-order Markov chains. — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Symmetry:** each tile is assigned a symmetry class named after a letter with the same symmetry (X, T, I, L, \\ in mxgmn's tilesets). Only adjacencies up to symmetry need to be listed, which makes adjacency lists "several times shorter." — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- Some tilesets (Circuit, Summer, Rooms) are "non-Wang": their adjacency cannot be derived from edge labels, so explicit neighbor lists are needed. Very easy tilesets, such as unrestricted Knots, are uninteresting because "you can't run into a situation where you can't place a tile." — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Rule extraction from an example map (Heaton's "Even Simpler Tiled Model"):**
  - Scan the example and record every adjacent pair as (tile, neighbor, direction), including the reverse direction.
  - Tile weights = tile frequencies in the example. For example, 20 land to 10 coast gives land a ~2/3 pick probability.

  — [Heaton (2018-12-17)](https://robertheaton.com/2018/12/17/wavefunction-collapse-algorithm/)
- **Socket/connector design, from Marian Kleineberg's 3D city:**
  - ~100 modules, each with 6 face connectors identified by numbers.
  - Horizontal connectors are flipped, not-flipped or symmetric. Vertical connectors carry a rotation index 0–3 or are invariant.
  - Two modules are adjacent if their connector numbers match and their symmetry is compatible.
  - Neighbor lists and rotated variants are generated automatically from "module prototypes," and manual exclusion rules remove valid but ugly pairings.

  — [Marian Kleineberg, "Infinite procedurally generated city with WFC" (2019-01-06)](https://marian42.de/article/wfc/)
- The overlapped model is "much more sensitive" (more contradiction-prone) than adjacency-only tile constraints, because each 3×3 output group must match a sample pattern. — [Boris the Brave (2020)](https://www.boristhebrave.com/2020/04/13/wave-function-collapse-explained/)
- **Tileset design tips:**
  - Design tiles by corner states (marching-squares style). Missing tiles are fine, since WFC routes around them.
  - Multi-cell "big tiles" hide the grid (Bad North uses them for beaches, houses and cliffs).
  - Visual variants with identical sockets add variety, or they can be swapped in as a post-process.

  — [Boris the Brave, "WFC Tips and Tricks" (2020-02-08, updated 2025-02-28)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Weights:** tuning room-tile weights changes room sizes. Give T-junction path tiles very low weight so they appear only when needed. — [Boris the Brave Tips (2020)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)

### Inferences
- For a 2D RTS terrain map:
  - Define tiles as corner-labeled terrain transitions (water/sand/grass/cliff), i.e. a marching-squares/Wang-corner set.
  - Derive adjacency automatically from matching edge corner labels.
  - Add rotations automatically.
  - Set weights by hand.
- This keeps the tileset "Wang," so the rules are generated rather than hand-listed.

### Gaps
- Exact output rendering for the overlapping model (top-left pixel vs. averaging) was not confirmed from the README excerpt.

## 3. Contradictions: restart vs. backtracking vs. modifying in blocks

### Takeaway
- Deciding whether a tileset admits nontrivial outputs is NP-hard. In practice, WFC on reasonable tilesets "runs into contradictions surprisingly rarely" at small sizes.
- The failure probability grows with output size and constraint tightness, so restart-on-fail stops scaling.
- Options, from simplest to most robust:
  1. **Restart:** use a new seed.
  2. **Backtracking:** keep a trail of domain changes since each decision, undo, and ban the choice. Risk: "rabbit holes."
  3. **Merrell's modify-in-blocks:** solve overlapping blocks one at a time, restart only the failing block, and fall back to known-good border tiles.
  4. **Local undo:** Kleineberg's partial undo.
  5. **Tileset engineering:** "complete" or "sub-complete" tilesets that cannot contradict (Nested WFC, 2023).

### Cited Findings
- "Determining whether a certain bitmap allows other nontrivial bitmaps" is NP-hard. Yet "the algorithm runs into contradictions surprisingly rarely." — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- Basic WFC skips backtracking because it is rarely needed with a reasonable tileset.
  - General backtracking saves state before each guess, restores on contradiction, and removes the guessed value.
  - Each backtrack eliminates at least one possibility, so the search terminates.

  — [Boris the Brave (2020)](https://www.boristhebrave.com/2020/04/13/wave-function-collapse-explained/)
- Restart works while contradictions are rare but "doesn't scale to large outputs."
  - On Escheresque, "contradictions are quite common," and "the odds of completing the entire 30x30x10 area are tiny" with restarts.
  - Backtracking can stall in "rabbit holes": a doomed partial solution whose variants it keeps exploring.

  — [Boris the Brave, "Model Synthesis and Modifying in Blocks" (2021-10-26)](https://www.boristhebrave.com/2021/10/26/model-synthesis-and-modifying-in-blocks/)
- **Modifying in Blocks (Merrell):**
  - The output is split into overlapping blocks that are solved sequentially. A contradiction restarts only the current block.
  - Block borders are fixed to a known-good tile set (an initial trivially valid solution). After too many restarts, that block falls back to the known-good tiles.
  - It completed the full 30x30x10 Escheresque output that the other approaches failed on. Overlap means redundant work, so it is slower but scales.
  - It needs careful tuning and generous restart settings. No block sizes are given.

  — [Boris the Brave (2021-10-26)](https://www.boristhebrave.com/2021/10/26/model-synthesis-and-modifying-in-blocks/)
- Kleineberg's infinite city records the collapse order and propagation history, then undoes part of it on failure. Late-detected errors can force many undos, and occasionally the player's own area is regenerated, which the author considers unsuitable for commercial games. An earlier version just spawned a placeholder block at error sites. — [Kleineberg (2019-01-06)](https://marian42.de/article/wfc/)
- DeBroglie: custom constraints can call `SetContradiction()`. The propagator then gives up or backtracks depending on its settings. Combining many constraints makes solving harder, and "enabling backtracking can help." — [DeBroglie Constraints docs](https://boristhebrave.github.io/DeBroglie/articles/constraints.html)
- Nested WFC (2023) proposes "complete and sub-complete tilesets" designed to avoid conflicts and backtracking entirely. — [Nie et al., arXiv 2308.07307 (2023-08-14)](https://arxiv.org/abs/2308.07307)
- A secondary blog post (2026-03-10) describes the standard trail-based backtracking: log the changes since the last decision point, roll them back, and try a different collapse. — [vera-wren blog (2026-03-10)](https://vera-wren.github.io/posts/2026-03-10-the-constraint-engine-that-cant-see-the-whole.html) (secondary, not peer reviewed)

### Inferences
- For RTS-sized 2D maps (e.g. 64×64–256×256) with a corner-based terrain tileset, restart-with-new-seed plus a cap of N attempts is usually enough.
- Add trail-based backtracking (with a backtrack budget) once global constraints such as path, count or fixed bases are added, because those raise the contradiction rate.

### Gaps
- No source gave quantitative contradiction rates versus grid size for 2D tilesets. Boris's Escheresque comment is qualitative.

## 4. Imposing global and non-local constraints

### Takeaway
WFC enforces only local adjacency. Global structure comes from five techniques:
1. **Pre-seeding:** fixed or banned cells and borders, applied before the first observation and then propagated.
2. **Global constraint plug-ins checked after each step:** path/connectivity, count, separation, mirror/symmetry, max-consecutive.
3. **Weight biasing:** global or spatially varying weights, e.g. Nested WFC's "weight brush."
4. **Region decomposition:** different tilesets or settings per region (Caves of Qud).
5. **Chunked or nested solving:** for large or infinite maps.

### Cited Findings
- **DeBroglie constraint catalogue:**
  - **Border:** restrict edge regions. Applied only at startup, as Ban/Select.
  - **FixedTile:** a given location, or a random legal one.
  - **Path constraints:** connectivity of chosen tiles; documented on a separate page.
  - **MaxConsecutive:** along x/y/z.
  - **MirrorX/MirrorY** and a generalized **Symmetry** constraint.
  - **Count:** at least / at most N of a tile set.
  - **Separation:** spread tiles out.
  - **PairSeparation:** keep set A away from set B.
  - **Custom ITileConstraint:** `Init` once per run, `Check` after each selection step.

  — [DeBroglie Constraints docs](https://boristhebrave.github.io/DeBroglie/articles/constraints.html)
- The **path constraint** requires the chosen tiles to form one connected region. It fixes disconnected rooms and creates doors automatically, but adds spurious T-junctions unless endpoints are fixed and junction tiles are down-weighted. — [Boris the Brave Tips (2020)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Fixed tiles:**
  - Uses: entrances and exits, pre-authored content, combining with other algorithms, drawing a floorplan for WFC to fill.
  - Constrained synthesis lets WFC "autocomplete" human-started levels.

  — [Boris the Brave Tips (2020)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/); [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Variety across a map:**
  - Large WFC maps look repetitive. Caves of Qud subdivides the map into regions and runs WFC with different settings and tilesets in each.
  - Bad North picks a biome per level and disables tiles that don't fit.

  — [Boris the Brave Tips (2020)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)
- **Combining with other generators:** the README suggests running ConvChain (which satisfies strong C2 but not C1) first and then WFC to fix local defects. — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- **Boundary handling in an "infinite" map:** Kleineberg applies top="air"/bottom="solid" boundary constraints to a finite wrapped 1×n×1 column. New slots are initialized from the matching position, which avoids infinite propagation cascades. — [Kleineberg (2019)](https://marian42.de/article/wfc/)
- **Infinite or chunked generation:**
  - Kleineberg generates lazily, but constraints propagate outside the generated area. Isolated finite chunks sometimes left later chunks unsolvable, so he switched to a sparse dictionary of slots.
  - The result is non-deterministic, because different evaluation orders give different outputs.

  — [Kleineberg (2019)](https://marian42.de/article/wfc/); [Boris the Brave, "Infinite Modifying in Blocks" (2021-11-08)](https://www.boristhebrave.com/2021/11/08/infinite-modifying-in-blocks/)
- **Boris's deterministic infinite scheme ("Infinite Modifying in Blocks"):**
  - **Layer 1:** a grid of independent blocks with gaps.
  - **Layers 2–4:** each layer is offset 50% (x, then y, then x), and each block depends on 2 blocks of the previous layer.
  - A layer-4 block needs 12 earlier blocks. This gives a fixed dependency tree that is lazy, deterministic and constant-time per block, at ~4× the work before caching.
  - Failed blocks carry forward tiles from earlier layers.
  - Bigger blocks hide seams, but patterns larger than a block are not representable.

  — [Boris the Brave (2021-11-08)](https://www.boristhebrave.com/2021/11/08/infinite-modifying-in-blocks/)
- **Nested WFC (N-WFC):**
  - Internal fixed-size WFC solves are nested inside an exterior process.
  - Complete and sub-complete tilesets avoid conflicts and backtracking.
  - The claimed result is aperiodic, deterministic infinite content with polynomial time complexity, plus a "weight brush" for designer-controlled spatial weight biasing.
  - Accepted at IEEE CoG 2023 (Best Paper nominee). Authors: Yuhe Nie, Shaoming Zheng, Zhan Zhuang, Xuan Song.

  — [arXiv 2308.07307 (2023-08-14)](https://arxiv.org/abs/2308.07307)
- A search snippet reports a later journal version, "Nested wave function collapse enables large-scale content generation," IEEE Transactions on Games, 2024, with a possibly different author list (Togelius?). — [search snippet, ar5iv 2308.07307](https://ar5iv.labs.arxiv.org/html/2308.07307) (unverified)
- **Path/layout WFC (Scurti et al., 2018, arXiv 1808.04317):**
  - Obstacles are pre-fixed, and wildcard masks handle unseen obstacle shapes.
  - Generation time scales roughly linearly with output area at 10⁴–10⁵ tiles.

  — [Emergent Mind summary of arXiv 1808.04317](https://www.emergentmind.com/topics/wave-function-collapse-wfc) (aggregator)
- Constraint-based generation is "be careful what you wish for": design the game around procgen's strengths rather than forcing exact outputs. — [Boris the Brave Tips (2020)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)

### Inferences
- **A practical RTS pipeline (hierarchical / multi-pass):**
  1. Generate a coarse macro layout with a non-WFC method: player start positions, resource fields, chokepoints, and mirror symmetry for fairness.
  2. Stamp those as fixed tiles or banned regions.
  3. Run tile WFC to fill in terrain transitions.
  4. Validate connectivity between bases with a flood fill or A* afterwards. Reject and reseed on failure, or use a path constraint during the solve.
- **Mirror/rotational symmetry for competitive fairness:** either use a Mirror constraint, or generate half the map and reflect it, which also halves the solve size.

### Gaps
- I did not fetch the DeBroglie path-constraint subpage, so the exact variants (Connected, Acyclic, Loop, and the edge-path vs. tile-path distinction) are unverified here.
- Hierarchical/semantic WFC papers (e.g. Alaka & Bidarra, ~2023) are recalled but were not verified in this session.

## 5. Performance and determinism

### Takeaway
- Each observe+propagate step costs roughly O(T) per banned (cell, tile) pair times the number of neighbors. AC-4 support counts bound total propagation work to about O(cells × T × D) per full run without restarts, where T = number of tiles and D = number of directions.
- Naive min-entropy selection adds O(cells) per step, which can be fixed with a heap or bucket structure.
- Memory is about cells × T bits for the wave plus cells × D × T integers for the support counts.
- The worst case is exponential or NP-hard once restarts or backtracking are needed.
- Propagation dominates runtime.
- Output is deterministic for a given seed and given iteration order (single-threaded). Lazy or infinite chunking breaks determinism unless the dependency order is fixed.

### Cited Findings
- "The constraint propagation step is the most computationally expensive part of the algorithm." — [Kleineberg (2019)](https://marian42.de/article/wfc/)
- Boris's performance advice:
  - Use incremental queue-based propagation and support counts instead of nested loops.
  - Use least-entropy selection.
  - Guess order and propagation scheduling matter a lot.

  — [Boris the Brave (2020)](https://www.boristhebrave.com/2020/04/13/wave-function-collapse-explained/)
- Naive WFC must repeatedly scan for the min-entropy cell, while linear-scan ordering avoids this. — [Boris the Brave (2021-10-26)](https://www.boristhebrave.com/2021/10/26/model-synthesis-and-modifying-in-blocks/)
- Nested WFC is motivated by standard WFC's "exponential time complexity" limiting large-scale or real-time infinite generation. — [arXiv 2308.07307](https://arxiv.org/abs/2308.07307)
- **Measured timings (Scurti et al., 2018, path WFC, via aggregator):**

  | Exemplar / map | Patterns | Output | Time |
  |---|---|---|---|
  | Poly 2 / arena1 | 206 | 49×49 | 0.89 s |
  | Poly 2 / orz000d | 253 | 79×137 | 7.61 s |
  | Square / lak519d | 304 | 168×145 | 49.6 s |
  | Poly 2 / arena2 | 267 | 281×209 | 78.4 s |

  These are overlapping-pattern counts in the hundreds. Small tile sets are far faster. — [Emergent Mind summary](https://www.emergentmind.com/topics/wave-function-collapse-wfc) (aggregator; hardware unknown)
- Boris's layered infinite scheme is deterministic and constant-time per block. Kleineberg's lazy approach is non-deterministic because of evaluation order. — [Boris the Brave (2021-11-08)](https://www.boristhebrave.com/2021/11/08/infinite-modifying-in-blocks/)

### Inferences
- **Lockstep or server-authoritative RTS:** run WFC once on the server, or deterministically on all clients from a shared seed.
- **Deterministic generation needs:**
  - a seeded PRNG (not `Math.random`)
  - fixed tie-breaking
  - integer or bitset domains
  - weighted sampling on cumulative sums, with a stable iteration order

  Floating-point entropy is deterministic within one JS engine, but sending the finished map is safer than relying on cross-platform float equality.
- A simple-tiled 2D map with ~20–50 tiles at 128×128 should take milliseconds to low hundreds of ms in JS/TS with bitset domains. This is extrapolated, not measured.

### Gaps
- No primary benchmark for simple-tiled 2D WFC versus tile count and grid size was found.

## 6. Related and newer work (MarkovJunior, Karth & Smith, 2023–2026)

### Takeaway
- Gumin's follow-up, MarkovJunior, is a probabilistic programming language made of rewrite rules, with inference via constraint propagation. It uses WFC as one node type and models dungeons and mazes well.
- Karth & Smith frame WFC as constraint solving and extend it with discriminative learning: artists give positive and negative examples.
- Notable 2023–2026 work: Nested WFC (CoG 2023, ToG 2024) and Karth's 2023 dissertation.
- I found no major new 2024–2026 algorithmic breakthrough for contradiction handling.

### Cited Findings
- MarkovJunior: "programs are combinations of rewrite rules and inference is performed via constraint propagation."
  - **Node types:** single-match rulenode `(...)`, all/forall `{...}` (a maximal non-conflicting set), sequence, and markov (apply the first child that matches; nestable).
  - **Inference:** observe a goal state, with a temperature parameter.
  - **Propagation:** rule propagation fields generalize Dijkstra maps, plus A* search.
  - **WFC nodes:** e.g. "Apartemazements" starts with a WFC node using the Paths tileset, then rule-based post-processing.
  - **Dungeon/maze models:** a port of Bob Nystrom's rooms-and-mazes dungeon, DungeonGrowth, MazeGrowth, River, SeaVilla key-lock puzzles.
  - MIT license, ~8.7k stars.

  — [mxgmn/MarkovJunior](https://github.com/mxgmn/MarkovJunior)
- Karth & Smith 2017 (FDG): WFC as constraint solving, with an ASP surrogate. — [bibtex](https://bibtex.github.io/FDG-2017-KarthS.html)
- Karth & Smith 2018/2019, "Addressing the Fundamental Tension of PCGML with Discriminative Learning" (arXiv 1809.04432, 2018-09-10, FDG 2019).
  - A modest modification to WFC lets it learn design validity from positive and negative examples.
  - This supports a mixed-initiative workflow where artists refine the generator by critiquing outputs.
  - The 2019 paper describes WFC as expressing "a weighted constraint satisfaction problem."

  — [arXiv 1809.04432](https://arxiv.org/abs/1809.04432); [search snippet, eScholarship](https://escholarship.org/uc/item/3rm1w0mn)
- Isaac Karth's 2023 UCSC dissertation, "Recomposing Procgen," includes the chapter "Constraint Solving in the Wild with WaveFunctionCollapse." — [search snippet, eScholarship](https://escholarship.org/content/qt3rm1w0mn/qt3rm1w0mn.pdf?t=qwgn02) (snippet only)
- **Shipped and production uses:**
  - Games: Bad North, Caves of Qud, Townscaper, Dead Static Drive, The Matrix Awakens.
  - Tools and engines: Unity, Unreal Engine 5, Godot 4, Houdini.
  - Research: DeepMind used WFC for RL arenas (arXiv 2107.12808, 2021).

  — [mxgmn README](https://github.com/mxgmn/WaveFunctionCollapse)
- "Quantum Wave Function Collapse for Procedural Content Generation" (arXiv 2312.13853, Dec 2023) exists. It showed up in search but was not read. — [arXiv 2312.13853](https://arxiv.org/pdf/2312.13853)
- **3D note:**
  - Model synthesis was 3D-focused from the start.
  - Kleineberg's city is a 3D voxel-slot WFC with 6-face connectors.
  - Boris's Tessera (Unity) supports big multi-cell tiles in 3D.

  — [Boris (2021-10-26)](https://www.boristhebrave.com/2021/10/26/model-synthesis-and-modifying-in-blocks/); [Kleineberg (2019)](https://marian42.de/article/wfc/); [Boris Tips (2020)](https://www.boristhebrave.com/2020/02/08/wave-function-collapse-tips-and-tricks/)

### Inferences
- **For a 2D RTS:** MarkovJunior-style rewrite rules (rooms → corridors → loops → remove dead ends) produce *structural* layouts with guaranteed connectivity. WFC is better at *local texture* and terrain transitions.
- A hybrid is the pragmatic choice: a structural pass first, then a WFC fill.

### Gaps
- Searches for 2024–2026 WFC algorithm papers mostly returned quantum-physics results. I did not find, and so cannot confirm, notable 2024–2026 advances beyond the N-WFC journal version.
- I did not verify the MarkovJunior release date (believed 2022) from the repo page.
