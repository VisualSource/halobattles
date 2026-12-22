# Map files

Maps are JSON files in `packages/sim/src/maps/`. To play one, pick it in the 3D viewer's map list, or start the server with `MAP=firebase pnpm dev`. Generated maps have ids too: `planet:<seed>`, `stronghold:<seed>` and `skirmish:<seed>`, the first two with an optional defence level, `planet:<seed>:<0-2>`. The map list's "new planet", "new stronghold" and "new skirmish" roll a seed. Layouts for them are in `maps/layouts.json`: rooms (`x`, `y`, `r`, optional `poly` corners, `role` landing or base) and corridors (`[room, room, width]`); a skirmish layout is written as its left half. The server restarts by itself when you save a file.

To add one, write the file, then add its import and its name to `FILES` in `packages/sim/src/map.ts`.

Everything is in **metres from the top left** (x right, y down). The ground is a grid of 4 m cells, and a cell belongs to a shape when the cell's middle is inside it.

| Key | What |
|---|---|
| `name` | Shown in the viewer |
| `mirror` | `true`: write only the left half (side 0's), and the right becomes its reflection. Leave it out for an uneven map |
| `width`, `height` | Multiples of 4 (a mirrored width, of 8) |
| `spawns` | Where the armies start: side 0, then side 1. Side 0 belongs on the left, as drop ships enter from each side's own edge. In an assault, side 0 attacks |
| `rows` | Instead of (or under) `terrain`: the ground cell by cell, one string of `width / 4` characters per 4 m row, `#` rock, `~` water, anything else open. Generated maps use it |
| `theme` | How it looks: `temperate`, `snow`, `desert` or `jungle` (ground and rock colours). The sim ignores it |
| `terrain` | `type`: `rock` (stops walking, sight and fire) or `water` (stops walking only). Shape: `rect` `[x0, y0, x1, y1]` or `poly`, a list of corners. A later entry covers an earlier one |
| `zones` | `x`, `y`, radius `r`. `home`: the side whose main zone it is. `held`: the side that starts with an ordinary zone. `start: true`: side 0 may land here; each match picks one of these by its seed and makes it side 0's home (and spawn), the rest stay neutral. Neither: neutral |
| `cover` | Sandbag rings, one infantry squad each |
| `buildings` | `type`: `hq`, `barracks`, `depot` or `generator` (stats in `data.ts` `BUILDINGS`). `side`: 0 or 1. `x`, `y`: its middle. It stands on a square as wide as twice its radius (hq 20 m, depot 16, barracks 14, generator 10), which must be open ground; nobody walks there, but shots and sight pass over. A side with an `hq` loses when it falls |
| `pads` | Turret pads. `x`, `y`: the middle of its 5 m plate (always blocked ground); infantry capture it within 10 m, like a zone. `side`: who holds it at the start (leave out: neutral). `turret`: one already standing on it (`gun`, `cannon`, `flak` or `emplacement`; needs a `side`). `capturable`: taking the pad takes its turret too (an emplacement); otherwise the turret has to be destroyed first. `kind`: a neutral building on it instead (`sensor` or `repair`, no turret), see DESIGN.md |

Any entry can have a `name`, for whoever reads the file. JSON has no comments, so that's the place for them.

Mistakes stop the map from loading, with a message saying which entry is wrong: a zone in rock, a spot nobody can walk to, an unknown type, a building on rock or another building.

Pads and emplacements get lists of their own as they're built ([BATTLES.md](BATTLES.md)).
