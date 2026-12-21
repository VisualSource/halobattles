# XCOM 2 (incl. War of the Chosen) tactical map generation: plots, parcels, PCPs

Source-quality legend:
- **[CODE]** = Firaxis UnrealScript or config that ships with the XCOM 2 / WotC SDK, read from community GitHub mirrors. The X2WOTCCommunityHighlander repo is a community-maintained *modified* copy of Firaxis classes; its changes are marked with `// Issue #NNN` comments, and I only cite code outside those blocks. The daakru/xcom2-wotc-modding repo mirrors the SDK's `SrcOrig` and `Config` folders. Its provenance is not officially verified, but the content matches the Highlander copy. The config includes WotC plots such as ChosenShowdown and LostAndAbandoned, so it is the WotC-era data.
- **[DEV]** = statements by Firaxis staff in interviews or talks.
- **[COMMUNITY]** = modders' and players' descriptions.

## 1. Layers of the system

### Takeaway
XCOM 2 builds each map in layers. First a mission definition is chosen, then a **plot** (a hand-built, map-sized road/terrain layout with empty sockets) that matches the mission's tags and the biome. The sockets hold **parcels**: hand-built 16x16, 16x32 or 32x32-tile building/area chunks. One parcel (or, for some missions, one PCP) is the **objective parcel**. The gaps between parcels are filled with **PCPs** (Plot Cover Parcels): road/street/stream strips with cover. After that, **swap passes** change biome, material, foliage and deco, a **brand** pass varies signage, and **layers** randomly toggle groups of actors. Once tile data is built, the objectives, the XCOM spawn and the enemy pods are placed by distance rules measured along a "Line of Play".

### Cited findings
**Developer descriptions**
- Plot, parcel and PCP as described by Firaxis senior environment artist Justin Rodriguez [DEV]:
  - "Plots were these big roadway networks that had sockets to place individual parcels."
  - Parcels were "little levels" that randomly switch in and out, organized as small, medium or large. Their dimensions were taken from well-received XCOM: EU levels.
  - "The PCPs were sets of cover and deco that could randomize and spawn in the roadways… They could range from 8 to 16 tiles long and would usually be the width of our streets/paths."
  - Because PCPs can appear anywhere, many were lit and only lightly decorated.
  - Source: [80.lv – Environment Storytelling in XCOM 2](https://80.lv/articles/environment-storytelling-in-xcom-2/)
- PCP is spelled out as "Plot Cover Parcels" by the former Firaxis artist ([80.lv](https://80.lv/articles/environment-storytelling-in-xcom-2/)). Community guides use "Plot-Covering Parcels" for the same thing [COMMUNITY] ([Nexus More Maps Pack docs, via search snippet](https://www.nexusmods.com/xcom2/mods/302?tab=docs)). The source code names the class `XComPlotCoverParcel` [CODE] ([XComPlotCoverParcel.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotCoverParcel.uc)).
- Jake Solomon's metaphor: "If you view our maps as a giant quilt, than we simply punch out the individual tiles in the quilt" and replace them [DEV]. ([Game Developer](https://www.gamedeveloper.com/design/jake-solomon-explains-the-careful-use-of-randomness-in-i-xcom-2-i-))
- Lead producer Garth DeAngelis: plot areas (roads, forest paths) follow a common layout but get random cars, lights, phone booths, ADVENT checkpoints and random cover. "We think more about it as like a little bit of a diorama set." [DEV] ([Game Rant, citing IGN](https://gamerant.com/xcom-2-procedural-level-detail/))

**Parcels (code and config)**
- Parcel sizes come from code [CODE]:
  - `const SMALLEST_PARCEL_SIZE = 16;`
  - `eParcelSizeType_Small` (16x16), `eParcelSizeType_Medium` (16x32), `eParcelSizeType_Large` (32x32)
  - Source: [XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)
- The `ParcelDefinition` struct, config `XComParcels.ini`, key `arrAllParcelDefinitions` [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)):
  - `MapName`, `arrZoneTypes`, `arrPlotTypes` (a weighted `strPlotType` / `fWeight` pair), `arrBiomeTypes`, `eSize`
  - `ObjectiveSpawnDensity` (Dispersed or Compact)
  - eight entrance flags: `bHasEntranceN1`/`N2`/`E1`/`E2`/`S1`/`S2`/`W1`/`W2`
  - `eFacing`, the "direction the street front is facing"
  - `bForceEntranceCount`
  - `ObjectiveTags`
  - `bAllowNonObjectiveOverride`
  - `arrAvailableLayers`
  - `iAlienGroupModifier`: "modifies the number of alien groups on Objective parcels, can be + or -"
- A real shipped entry [CODE] ([XComParcels.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComParcels.ini)):
  `arrAllParcelDefinitions=(MapName="sm_ArmsDealer_01", eSize=eParcelSizeType_Small, arrZoneTypes[0]="Shanty", arrZoneTypes[1]="ArmsDealer", arrPlotTypes[0]=(strPlotType="Shanty"), eFacing=EParcelFacingType_E, ObjectiveTags[0]="Terror", ObjectiveTags[1]="ChosenRetaliation", bAllowNonObjectiveOverride=true)`
- Map names carry a size prefix: `sm_`, `md_`, `lg_` [CODE] (same file).
- Counts in the base WotC `XComParcels.ini` (my tally of the mirrored file) [CODE] ([XComParcels.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComParcels.ini)):
  - About 249 entries: 107 Small, 92 Medium, 50 Large. Some lines are duplicates, so unique parcels are slightly fewer.
  - Entries per plot type: Wilderness 51, CityCenter 39, SmallTown 38, Abandoned 26, Shanty 26, Slums 20, Stronghold 15, Facility 13, Rooftops 8.
  - Common zone tags: Retail, Neighborhood, Commercial, Shanty, Civic, Developed, Tunnel, Waterfront, plus shape tags such as Corner, T, Endcap, Middle and `*_NoAlley`.
  - DLC folders add more entries.

**Plots (code and config)**
- `PlotDefinition` entries live in `XComPlots.ini` under the key `arrPlots` [CODE] ([XComPlots.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComPlots.ini)). Fields include `MapName`, `strType` (the plot type), `ValidBiomes[]`, `ObjectiveTags[]` and `FloorCount`. Example: `arrPlots=(MapName="Plot_WLD_Sabotage_LgObj_Ravine", strType="Wilderness", ValidBiomes[0]="Temperate", ValidBiomes[1]="Arid", ValidBiomes[2]="Tundra", ValidBiomes[3]="Xenoform", ObjectiveTags[0]="Sabotage")`.
- Plot map names encode the objective-slot size (`LgObj`, `MdObj`) and the terrain variant (`Ravine`, `Stream`) [CODE] (same file).
- Plot types (`arrPlotTypes`) [CODE] (same file): CityCenter, Wilderness, Shanty, SmallTown, Slums, Facility, Rooftops, Abandoned, Tunnels_Sewer, Tunnels_Subway, Stronghold, plus MP_Test and DLC types such as DerelictFacility and LostTower. Each type has:
  - `MinCivilianCount` (e.g. CityCenter=14, Shanty=20, Wilderness=0)
  - `bUseEmptyClosedEntrances`
  - an optional Skyranger intro override
  - an optional `strDecoEditorLayer`
- About 197 `arrPlots` entries in base WotC `XComPlots.ini` (my tally; this includes 38 Multiplayer-tagged and 31 TestPlot-tagged entries). By plot type: Wilderness 40, Abandoned 31, CityCenter 26, Slums 24, SmallTown 21, Shanty 20, Facility 9, Stronghold 8, Rooftops 6 [CODE] (same file).

**Biomes**
- `arrBiomes` holds Temperate, Arid, Tundra and Xenoform. Each maps to a deco editor layer, e.g. `PlotTypeDeco_Arid` [CODE] ([XComPlots.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComPlots.ini)).

**Entrances**
- `arrAllEntranceDefinitions` maps a plot type and an entrance length (`eEntranceLengthType_1`..`_6`) to an open or closed archetype (`bIsClosed`). Examples: `ARC_RdDriveway_x08` (open) and `ARC_RdDriveCap_x08` (closed). This is how a parcel's road-facing openings get driveways or are capped [CODE] (same file).

**PCPs**
- PCP definitions are in `XComPCPs.ini`, key `arrAllPCPDefs`, using the `PCPDefinition` struct [CODE] ([XComPlotCoverParcelManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotCoverParcelManager.uc); [XComPCPs.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComPCPs.ini)). Fields: `strPCPType`, `strTurnType`, `arrPlotTypes`, `arrBiomeTypes`, `MapName`, `iWidth`, `iLength`, `ObjectiveTags`, `bAllowNonObjectiveOverride`, `arrAvailableLayers`, `bAdventCheckpoint`. Example: `arrAllPCPDefs=(MapName="WLD_DirtRd_Crn_08x08_01", arrPlotTypes[0]="Wilderness", arrPlotTypes[1]="Shanty", strPCPType="DirtRoad", strTurnType="Corner", iWidth=8, iLength=8)`.
- Base WotC `XComPCPs.ini` has about 704 PCP entries (my tally) [CODE] ([XComPCPs.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComPCPs.ini)):
  - Most common types: Periphery 152, Street 84, Boulevard 77, Stream 40, Canal 22, DirtRoad 21, Fence 18, Ravine 16, AdventRoad 16, AdventTrain 15, Highway 15.
  - Most common turn types: Straight 187, Corner 26, Intersection 25, T 25, Court 23.
  - Most common footprints: 8x16 (149), 8x8 (145), 16x16 (138), 16x32 (57), 32x32 (31), 16x64 (15).
- The PCP actor (`XComPlotCoverParcel`) is placed in the plot map [CODE] ([XComPlotCoverParcel.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotCoverParcel.uc)). Its properties:
  - `SizeX`/`SizeY`, `strPCPType`, `strTurnType`, `iWidth`/`iLength`
  - `bIsPeriphery`: periphery PCPs take a random map from their own `arrLevelNames` list instead of the global definitions
  - `bCanBeObjective`
  - `arrPCPsToBlockOnObjectiveSpawn`: "allows for special setups such as convoys that need to straddle multiple ground plates"

**Swaps, brands and layers**
- Swaps are handled by `XComPlotSwapData`, config `XComPlotSwaps.ini` [CODE] ([XComPlotSwapData.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotSwapData.uc)):
  - There are bucketed swap tables for actors and blueprints (`arrPlotActorSwapInfo`), materials, foliage and water particles.
  - Firaxis comment: "if we find an archetype in a bucket that doesn't match the type of plot we are loading into, we can find another bucket of the same bucket type but the correct plot type and replace with one of its archetypes. Example: … a bushy tree in temperate wilderness that needs to be a dead tree when you load into an arid map."
  - `AlwaysSwap`: "even if this is the bucket we want, swap the contents around to increase variety."
  - `AdjustParcelsForBiomeType` runs `SwapActorsAndBlueprints`, `SwapFoliage`, `SwapMaterials`, `SwapDeco` (which also takes mission type) and `SwapWaterParticles`, after re-seeding from `iLevelSeed`.
- Brands: `XComBrandManager.SwapBrandsForParcels(MapData)` runs during generation, and each stored parcel records a `BrandIndex`. This is native code. My reading is that it re-skins storefront branding per parcel [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc); [XComBrandManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComBrandManager.uc)).
- Layers [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)):
  - `InitLayers` turns each `XComLayerActor` on with 50% chance, or always if `bAlwaysAppearIfLayerActive`.
  - There is a debug "Chaos" layer toggle.
  - Parcel/PCP layer *requirements* were assigned at 50% "until we figure out how this is controlled". The matching check `MeetsLayerRequirements` is commented out ("Disabled until we have enough parcels with layers to actually make this work"), so in shipped code it always returns true.

**Destructibility**
- Walls and floors are fully destructible. XCOM 2 is the first game in the reboot where floors can be destroyed mid-combat [DEV via press] ([Game Rant](https://gamerant.com/xcom-2-procedural-level-detail/)).
- The code has a `SilenceDestruction` pass over `XComDestructibleActor` that disables sound/FX and zeroes radial damage on destruction events. Its exact use context is unclear [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)).

**Generation phases** [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc))
- Phase 1: `InitMission`, then `GenerateParcelLayout`, which chooses the objective parcel or PCP, the non-objective parcels, the PCPs and the periphery PCPs, and starts streaming.
- Phase 2: after streaming, the biome swaps, brands, layers, and linking parcel patrol paths to plot paths.
- Phase 3: rebuild tile world data.
- Phase 4: `SpawnMissionObjectives`, line-of-play anchor override, `ChooseSoldierSpawn`, evac zone, VIP.
- The whole result is serialized into `StoredMapData`: plot map name, biome, lighting map, active layers, `ParcelData`, `PlotCoverParcelData`, entrances, objective parcel index, soldier spawn, objective location. This lets a save reload the exact map from the seed plus choices.

### Inferences
- The hierarchy is **mission → plot type/plot → sockets (parcels and PCP slots) → map chunks → cosmetic swap passes**. Only the plot is a full "map"; everything else is a streamed sub-level placed at a socket's transform.
- The layer system was clearly planned to be richer than what shipped (its requirements check is commented out), so per-actor variety mostly comes from the 50% layer toggles and the swap buckets.

### Gaps
- The native C++ parts are not visible: `ChoosePCPs`, `MatchesPCPDef`, `GetValidPlotsForMission`, `GetValidParcelDefinitionsForObjective`, `IsPlotValidForMission` and Line-of-Play computation (`GetLineOfPlayEndpoint`). Their behavior is inferred from names, comments and config only.
- I could not watch or read a transcript of Brian Hess's GDC 2018 talk, so its specifics (plot rules, zoning, "golden path missions") are unverified. See section 3.

## 2. How parcels are chosen and fitted, and how spawns, objectives and pods relate

### Takeaway
Parcel selection is a **deterministic exhaustive backtracking search over a pre-shuffled list**. The list is shuffled by a "card deck" weighted toward recently unseen content. Hard constraints are:
- size match
- no duplicate parcel per map
- objective-only parcels kept out of normal slots
- facing/rotation compatible with the socket's street sides
- the required number of entrances lining up
- zone tags intersecting

The objective parcel is chosen first, filtered by mission tags. Everything else is then **placed relative to a "Line of Play" (LOP) from the XCOM spawn to the objective**. XCOM spawns at a configured ideal or minimum tile distance from the objective. Enemy pods are put in encounter bands at configured offsets along and across the LOP.

### Cited findings
**Choosing the plot**
- Mission definitions (`XComMissionDefs.ini`, `arrMissions`) list `RequiredPlotObjectiveTags`, `RequiredParcelObjectiveTags`, optionally `ExcludedParcelObjectiveTags`, `MissionSchedules[]` and `MapNames[]` (the kismet/script maps loaded on top) [CODE] ([XComMissionDefs.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComMissionDefs.ini)). Example "RecoverItem": `sType="Recover"`, `RequiredPlotObjectiveTags[0]="GuerillaOps"`, `RequiredParcelObjectiveTags[0]="Recover"`, `RequiredParcelObjectiveTags[1]="Civilian"`, schedules `Guerilla_D1_Standard`….
- Plots are filtered by mission (`GetValidPlotsForMission`, `RemovePlotDefinitionsThatAreInvalidForMission`) and by biome (`ValidBiomes`). Recently used plots and plot types are tracked with `X2CardManager.MarkCardUsed('Plots', …)` and `('PlotTypes', …)` [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)).

**Anti-repetition shuffle**
- `X2CardManager` purpose, from its header: "Allows a common method whereby random selections can be done while maintaining weighting towards selections that have not been made recently. It behaves as a sort of cross between a shuffle bag and a card deck." Each card has `UseCount` and `InitialWeight` [CODE] ([X2CardManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/X2CardManager.uc)).
- Parcels are added to a 'Parcels' deck using their per-plot-type `fWeight`. The "most recently seen maps will be at the end of the array" [CODE] (`GetRandomizedParcelDefinitions`, [XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)).
- Firaxis comment: "Since the layout algorithm is deterministic, we randomize the input data to get a random output." [CODE] (same file).

**Objective parcel first** (`ChooseObjectiveParcel`) [CODE] (same file)
- Candidate definitions are filtered to those valid for the mission's objective tags.
- They are then tried in deck order against every socket that has `CanBeObjectiveParcel`, a matching size, facing/entrances, and zoning.
- The first fit wins.
- Fallback: ignore entrance requirements ("Could not find a valid objective parcel").

**Objective on a PCP** (`ChooseObjectivePCP`) [CODE] (same file)
- Used if the mission sets `ObjectiveSpawnsOnPCP`.
- A random `bCanBeObjective` PCP actor is picked and replaced by an objective PCP map.
- Linked PCPs in `arrPCPsToBlockOnObjectiveSpawn` are destroyed.
- Fallback message: "Could not find a matching objective pcp, get ready for trains in the streets."
- Missions that use it in base WotC config [CODE] ([XComMissionDefs.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComMissionDefs.ini)): RecoverItemTrain, RecoverItemVehicle, HackWorkstationTrain, RescueVIPVehicle, NeutralizeTargetVehicle, SupplyLineRaidTrain, SupplyLineRaidConvoy, RecoverFlightDevice, RecoverExpedition, CovertEscape, LostAndAbandonedA/B/C. These are the train, convoy and vehicle objectives.

**Non-objective parcels** (`ChooseNonObjectiveParcels`) [CODE] (same file)
- Firaxis comment: "the parcel layout generation uses an exhaustive backtracking algorithm… It exhaustively searches the possible valid combinations until a solution is found. Since the input arrays are randomized, the first solution found will also be randomized."
- Sockets are sorted by X/Y location so the same seed reproduces the same layout ("They do not always load in the same order").
- If no non-duplicating solution exists ("LDs are still prototyping and don't have enough parcel maps"), it falls back to a greedy fill that allows duplicates.
- `IsParcelDefinitionValidForLayout` checks, in order:
  1. `eSize` == socket size
  2. reject if `ObjectiveTags.Length > 0 && !bAllowNonObjectiveOverride`
  3. reject if same `MapName` as the objective parcel
  4. reject if `MapName` was already used on this map (no duplicates)
  5. `MeetsFacingAndEntranceRequirements`
  6. `MeetsZoningRequirements`
  7. `MeetsLayerRequirements` (a no-op in shipped code)

**Facing and rotation** [CODE] (same file)
- A socket (`XComParcel` actor) has `bFacingNorth`/`East`/`South`/`West`, meaning which sides face a street. If none are set, all four are allowed.
- A parcel definition has one `eFacing` (its street front), or None, in which case all four are tried.
- The rotation is `(sourceFacing - targetFacing) * -16384` yaw units (90° steps).
- Entrance flags are rotated with the parcel. After rotation, the count of entrances that line up with the socket's entrances must be at least `bForceEntranceCount`.
- Non-square (16x32) parcels may only rotate 0/180° or 90/270° to match the socket's orientation (`MeetsParcelAlignment`).
- Facing options are tried in random order.

**Zoning** [CODE] (same file; socket field in [XComParcel.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComParcel.uc))
- A socket's `arrForceZoneTypes` must share at least one tag with the definition's `arrZoneTypes`. A pass is automatic if either list is empty.

**PCP selection** [CODE] ([XComPlotCoverParcelManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotCoverParcelManager.uc))
- Definitions are pre-filtered by plot type and biome.
- ADVENT checkpoint PCPs are skipped if the mission has `DisallowCheckpointPCPs` or the alert level doesn't support checkpoints.
- The actual matching is native `ChoosePCPs` / `MatchesPCPDef`. By field names it presumably matches the slot's `strPCPType`, `strTurnType` and width/length.

**Objective spawn points (OSPs)** [CODE] ([XComTacticalMissionManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComTacticalMissionManager.uc); [ObjectiveSpawnPossibility.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/ObjectiveSpawnPossibility.uc))
- Objectives spawn on hand-placed `ObjectiveSpawnPossibility` actors inside parcels. These carry `arrMissionTypes`, `arrSubObjectiveTypes`, `arrActorsToSwap` (e.g. turning a laptop on a desk into the objective terminal), `bHideSwapActorsIfUnused` and tile volume dimensions.
- `ObjectiveSpawnInfo` fields: `iMinObjectives`, `iMaxObjectives`, `iMinTilesBetweenObjectives`, `iMinTilesFromObjectiveCenter`, `iMaxTilesFromObjectiveCenter`, `bCanSpawnOutsideObjectiveParcel`.
- Primary objectives must be inside the objective parcel unless flagged otherwise. Sub-objectives must be *outside* it.
- When objectives need spacing, the code makes up to 20 random attempts to satisfy the minimum separation. Firaxis comment: "Please don't just make the attempt count something silly like 1000".

**XCOM squad spawn** (`ChooseSoldierSpawn`, `ScoreSoldierSpawn`) [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc))
- Candidates are hand-placed `XComGroupSpawn` actors, optionally limited to `XComFalconVolume` regions.
- The objective location is the Line-of-Play endpoint.
- Spawns closer than `MinXComSpawnDistance` tiles score 0.
- Other spawns score `d²/(d² + |d² − ideal²|) + rand·SoldierSpawnSlush` (`SoldierSpawnSlush=0.6` in `XComPlots.ini`).
- Candidates are shuffled, then stable-sorted, and the best one that `HasValidFloorLocations` for the squad size is taken.
- Fallback: the spawn furthest from the objective that is not near the map edge.
- SitReps can modify the distances (`X2SitRepEffect_ModifyXComSpawn`).

**Evac / level exit** (`ScoreLevelExit`) [CODE] (same file)
- Score +4 if beyond `iExitFromObjectiveMinTiles`.
- Score +2 if within `MaxDegreesToSpawnExit` (=90 in config) of the objective→spawn direction ("discourages backtracking").
- Score +1 if within `iExitFromObjectiveMaxTiles`.
- In the shipped code `DistanceFromObjective = VSize(ObjectiveToSpawn)` is read *before* `ObjectiveToSpawn` is assigned. As written, that distance is always 0 (my reading of the code; this is a latent bug).

**Enemy pods** [CODE] ([XComSchedules.ini, mirrored](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComSchedules.ini); field docs from [Rising Tides mod's XComSchedules.ini header](https://github.com/Aleosiss/rising_tides/blob/HEAD/Config/XComSchedules.ini), which appears to be copied from Firaxis's own documentation [COMMUNITY-hosted])
- Pods are placed by `MissionSchedules` in `XComSchedules.ini`, selected by alert/force level and tactical tags. Example `Guerilla_D2_Standard`:
  `IdealXComSpawnDistance=44, MinXComSpawnDistance=40, EncounterZonePatrolDepth=4.0, PrePlacedEncounters[0]=(EncounterID="OPNx2_Standard", EncounterZoneOffsetAlongLOP=18.0), PrePlacedEncounters[1]=(EncounterID="OPNx2_Standard", EncounterZoneOffsetAlongLOP=4.0, EncounterZoneWidth=6.0), PrePlacedEncounters[2]=(EncounterID="LIST_BOSSx2_Standard_Chosen", …)`
- Field docs:
  - "EncounterZoneOffsetAlongLOP: In which encounter zone should this group spawn and reside?"
  - "EncounterZoneWidth: How wide should this encounter band be? (Default: 36.0)"
  - "EncounterZoneOffsetFromLOP: … offset from the LOP that this encounter band should be centered (In Tiles)"
  - "EncounterZonePatrolDepth: how deep in the encounter zone units are allowed to spawn and patrol (In Tiles). (Default: 8.0)"
  - `TurretZoneWidth`, `TurretZoneObjectiveOffset`, `MaxTurrets`, `MaxSecurityTowersToSpawn`, `XComSquadStartsConcealed`
- Distances vary by mission: Supply Raid uses `IdealXComSpawnDistance=80, MinXComSpawnDistance=52` with wide 28-tile bands, while early Guerilla Ops uses 32/28.
- `MaxDistanceBetweenParcelToPlotPatrolLinks=1200` links each parcel's patrol paths into the plot's patrol network (`LinkParcelPatrolPathsToPlotPaths`) [CODE] ([XComPlots.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComPlots.ini)).
- Enemy *composition* is driven by campaign calendar time and spread to avoid repeating aliens (Jake Solomon) [DEV] ([Shacknews](https://www.shacknews.com/article/91599/xcom-2-devs-address-mod-support-procedural-levels)).

### Inferences
- The "playability guarantee" comes from authoring, not search: hand-made plots with known streets, hand-placed spawn and OSP markers, entrance and facing contracts, and distance bands along a single objective axis. Only the content inside the slots is random. The solver only has to satisfy local contracts, so failure is rare, and every failure path has a logged fallback.
- The LOP is the key abstraction for transfer: one axis from spawn to objective, with pods placed at signed offsets along it. That gives every map a similar pacing curve whatever parcels were chosen.

### Gaps
- The exact Line-of-Play computation and how the encounter band is projected onto tiles happen in native code; I did not find them in script.
- The PCP matching algorithm is native.

## 3. What Firaxis said about why they moved to procedural maps

### Takeaway
Firaxis gives two reasons for the move: Enemy Unknown players saw the same handmade maps too often, and the team could not hand-build enough maps. They chose a hybrid ("plot and parcel") because Enemy Unknown-era experiments with fully random maps looked bad and played badly. The main public talk is lead level designer **Brian Hess**, "Plot and Parcel: Procedural Level Design in XCOM 2", GDC 2018.

### Cited findings
- Art director Greg Foertsch [DEV] ([Shacknews](https://www.shacknews.com/article/91599/xcom-2-devs-address-mod-support-procedural-levels)):
  - "The feedback from EU was 'I want more maps.'"
  - "We had a really nice handcrafted feel and we didn't want to step backwards from that… procedural presents the potential to step backwards from that."
  - "There are a lot of little rules under the hood."
  - "I feel like we've come away with something that feels a lot like what we had in EU, but in a more dynamic way."
- Foertsch also said: "Random's not fun – that's the lesson we learned." and "visually, it also looks terrible", about scattered random cover in procedural attempts [DEV] ([Game Rant, citing IGN](https://gamerant.com/xcom-2-procedural-level-detail/)). Game Rant says this was about *Enemy Unknown's* procedural levels. Shipped EU maps were handmade, so this most likely refers to EU's abandoned prototypes. Game Developer says the EU team "tried procedurally generating maps but couldn't make them look convincing and mechanically interesting" ([Game Developer](https://www.gamedeveloper.com/design/jake-solomon-explains-the-careful-use-of-randomness-in-i-xcom-2-i-)).
- Jake Solomon (creative director) [DEV] ([Game Developer](https://www.gamedeveloper.com/design/jake-solomon-explains-the-careful-use-of-randomness-in-i-xcom-2-i-)):
  - "If we were to use one word to describe our tactic, it would be the idea of unpredictability."
  - On ending map repetition: "When we started XCOM 2, that was at the very, very top of the list for us."
- Parcels are hand designed: "the buildings and road segments will have the same well-designed feel… but they'll be assembled differently each time" ([Escapist, via search snippet](https://escapistmagazine.com/xcom-2-is-what-happens-when-you-lose-enemy-unknown)). This conflicts with Game Rant's line that "the buildings themselves are not hand-crafted" ([Game Rant](https://gamerant.com/xcom-2-procedural-level-detail/)). The code and config (named, hand-authored parcel maps such as `sm_ArmsDealer_01`) and the 80.lv artist interview support *hand-crafted parcels*, so Game Rant's wording is probably a garbling.
- The GDC 2018 talk is by Brian Hess, Firaxis lead level designer. It covers the "trials and tribulations of designing and implementing such a system, as well as the benefits it offers and problems to avoid" ([GDC Vault](https://gdcvault.com/play/1025213/contactUs); [Game Developer video post](https://gamedeveloper.com/design/video-procedural-level-design-in-i-xcom-2-i-)). A third-party chapter index lists: XCOM level components, analysis of EU maps, Initial Plot Types, Initial Plot Rules, Plot Cover Parcels, Zoning, Asset Swapping, Golden Path Missions ([Class Central index, via search snippet](https://classcentral.com/classroom/youtube-plot-and-parcel-procedural-level-design-in-xcom-2-158048)).
- Rodriguez credits lead level designer Brian Hess and lead programmer Ryan McFall with building "an interface and toolset for us to use in debugging and creating levels" [DEV] ([80.lv](https://80.lv/articles/environment-storytelling-in-xcom-2/)).
- Most script comments in the parcel/swap/card code are authored by **David Burchanowski** (file headers dated 2014) [CODE] ([X2CardManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/X2CardManager.uc); [XComPlotSwapData.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotSwapData.uc)).
- Other names the brief suggested checking:
  - **Mark Nauta** (designer) described maps as combining hand-crafted and procedural portions (IGN-sourced, via search snippet only).
  - I found no evidence of a "Dan Adams" on XCOM 2 level design. The confirmed lead LD is Brian Hess.

### Inferences
- "Golden Path Missions" in the talk outline probably refers to the hand-authored story missions (Blacksite, Forge, Psi Gate, etc.), which use dedicated plots (`FacilityLeadup`, `FacilityShowdown`, Stronghold plot types). This is not verified.

### Gaps
- No transcript or slides of the Hess GDC talk were obtained. Its specific lessons (plot rules, zoning heuristics, problems to avoid) are not captured here. The talk is free on GDC's YouTube channel.
- The official xcom.com article "XCOM 2's procedural maps: how do they work" now redirects to 2k.com and could not be read.

## 4. What the SDK, ini files and modding community reveal

### Takeaway
Map packs are almost entirely data:
1. Author a parcel/plot/PCP `.umap` in the SDK editor, with socket actors (`XComParcel`, `XComPlotCoverParcel`), `XComGroupSpawn`, and `ObjectiveSpawnPossibility`.
2. Register it with `+arrAllParcelDefinitions=` / `+arrPlots=` / `+arrAllPCPDefs=` lines in the mod's `XComParcels.ini` / `XComPlots.ini` / `XComPCPs.ini`.

The config file names are plural: **XComParcels.ini, XComPlots.ini, XComPCPs.ini, XComPlotSwaps.ini, XComSchedules.ini, XComMissionDefs.ini**. The brief's guessed names were "XComParcel.ini" and "PlotTypes".

### Cited findings
- Config bindings in code [CODE] ([XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc); [XComPlotCoverParcelManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotCoverParcelManager.uc); [XComPlotSwapData.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotSwapData.uc)):
  - `class XComParcelManager … config(Parcels)` contains:
    - `var config(Plots) array<PlotDefinition> arrPlots;`
    - `var config array<ParcelDefinition> arrAllParcelDefinitions;`
    - `var config(Plots) array<EntranceDefinition> arrAllEntranceDefinitions;`
    - `var config(Plots) array<PlotTypeDefinition> arrPlotTypes;`
    - `var config(Plots) array<BiomeDefinition> arrBiomes;`
    - plus `MaxDegreesToSpawnExit`, `MaxDistanceBetweenParcelToPlotPatrolLinks`, `SoldierSpawnSlush`
  - PCPs: `config(PCPs)`, `arrAllPCPDefs`.
  - Swaps: `config(PlotSwaps)`, `arrPlotActorSwapInfo` / `arrPlotMaterialSwapInfo` / `arrPlotFoliageSwapInfo` / `arrWaterParticleSwapInfo`.
- Mod examples [COMMUNITY]:
  - Long War of the Chosen adds rooftop parcels: `+arrAllParcelDefinitions=(MapName="ReshiParcel_Rooftops_01", eSize=eParcelSizeType_Medium, arrPlotTypes[0]=(strPlotType="Rooftops"), eFacing=EParcelFacingType_N, arrZoneTypes[0]="Open", arrZoneTypes[1]="Open_mid")`. It also removes base entries with `-arrAllParcelDefinitions=` and prunes PCPs in script (`arrAllPCPDefs.Find('MapName', …)`) ([LWOTC XComParcels.ini](https://github.com/long-war-2/lwotc/blob/master/LongWarOfTheChosen/Config/XComParcels.ini)).
  - LWOTC's alien-base parcels use mission-specific objective tags, e.g. `ObjectiveTags[0]="AssaultAlienBase_LW", bAllowNonObjectiveOverride=true` ([LWOTC_Overhaul XComParcels.ini](https://github.com/X2LongWarOfTheChosen/LWOTC_Overhaul/blob/master/LWOTC_Overhaul/Config/XComParcels.ini)).
- More Maps Pack readme [COMMUNITY] ([Nexus, via search snippet](https://www.nexusmods.com/xcom2/mods/302?tab=docs)): "The plot tells the game where the roads / rivers / overpasses etc are, and where parcels can be placed inside the plot. You can configure what parcels will spawn where, and set the size allowed in each parcel space." It also says PCPs "are essentially things like road pieces, corners, sidewalks, and everything else that isn't a parcel".
- Steam map-pack comment threads report crashes and missing-asset errors from packs. That fits the code, which redscreens and drops deck cards whose map package is missing (`DoesMapPackageExist`) [COMMUNITY] ([Steam workshop comments](https://steamcommunity.com/sharedfiles/filedetails/comments/625430712); [XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)).
- Modders can force a plot or parcel for testing (`ForceIncludeType` = `eForceInclude_Plot` / `eForceInclude_Parcel`, `ForceBiome`, `ForceLighting`) [CODE] (same file).

### Inferences
- Because selection is data-driven with additive ini arrays, map packs compose: any mod's parcels join the same weighted deck if their `strPlotType` and size match.

### Gaps
- I could not read the r/xcom2mods wiki or Steam guides directly (HTTP 403/429 errors). The community content above comes from search snippets and GitHub mod configs.

## 5. Weaknesses players noted

### Takeaway
The main complaint is recognizability. The pool is a few hundred hand-made chunks spread across 9+ plot types, and some mission types are tied to a few plot templates, so experienced players learn individual parcels and plot layouts. Map packs exist mainly to widen the pool. Phoenix Point's developers faced the same complaint about procedural maps (see section 6).

### Cited findings
- A Steam commenter said XCOM 2 maps "do get repetitious". Another called them "mostly the same", saying the only thing that changes is where you spawn and where pods walk [COMMUNITY] ([Steam workshop comments, via search snippet](https://steamcommunity.com/sharedfiles/filedetails/comments/1139192059)).
- Map packs (More Maps Pack, Maps by Vozati, Even More Maps!) exist to add parcels, plots and PCPs [COMMUNITY] ([Nexus More Maps Pack](https://nexusmods.com/xcom2/mods/302); [Maps by Vozati](https://catalogue.smods.ru/?p=32843)).
- The no-duplicate rule only applies within one map. Across maps, variety depends on deck weighting. Each plot type draws from a limited set (e.g. about 8 Rooftops parcels, 13 Facility parcels in base WotC) [CODE] ([XComParcels.ini](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/XCOM%202%20Config/XComParcels.ini)).
- Specific "edge-case" fallbacks show up as visible artifacts. The Firaxis log text admits this possibility: "get ready for trains in the streets" for an objective PCP mismatch; "Could not find a layout solution without duplicating parcel maps"; spawn fallback to "furthest" [CODE] ([XComPlotCoverParcelManager.uc](https://github.com/daakru/xcom2-wotc-modding/blob/HEAD/Firaxis/XCOM/SrcOrig/XComGame/Classes/XComPlotCoverParcelManager.uc); [XComParcelManager.uc](https://github.com/X2CommunityCore/X2WOTCCommunityHighlander/blob/master/X2WOTCCommunityHighlander/Src/XComGame/Classes/XComParcelManager.uc)).

### Inferences
- Line-of-sight and cover oddities likely cluster at parcel/PCP seams and edges. The 80.lv interview describes props authored to an 80x80-unit footprint inside 96x96 tiles to leave margin, and thin walls kept so pathing and cover aren't broken. That points to seams being a known authoring risk ([80.lv](https://80.lv/articles/environment-storytelling-in-xcom-2/)).

### Gaps
- I found no reliable sourced compilation of LOS bugs, map-edge complaints, or Reddit threads specifically about parcel recognizability. Reddit did not appear in search results.

## 6. Similar "hand-authored chunks + procedural assembly" systems

### Takeaway
Phoenix Point uses almost the same scheme: designer layouts with pre-allocated building slots filled by random variants of the right type and size, plus door-faces-road and stair-access rules. Its developers then had to add visual variety after repetition complaints. The other comparisons (Chimera Squad, Spelunky, Diablo) were not researched in this pass.

### Cited findings
- Phoenix Point (Snapshot Games, Julian Gollop) [DEV] ([Phoenix Point blog, "Haven Design and Map Generation", Nov 2017](https://phoenixpoint.info/blog/2017/11/28/haven-design-and-map-generation)):
  - "While some of the maps within Phoenix Point will be hand-crafted, most will be procedurally generated."
  - "an algorithm takes a selection of premade assets and assembles them based on a set of rules."
  - Designers create layouts that set map size, roads and paths, and cover/building positions. The algorithm fills each pre-allocated building space with a random variant of the correct type and size.
  - Rules include external doors facing a path or road, and multi-floor buildings needing a staircase.
  - Buildings are made of "smaller, reusable building blocks", which also eases destruction.
- After players reported seeing the same or very similar maps, Phoenix Point's devs changed the generation algorithms to add visual variety. A reviewer felt more hand-crafted maps were needed ([search summary of Phoenix Point dev updates/reviews](https://gamebanshee.com/39d3a); [PCGamesN review](https://www.pcgamesn.com/phoenix-point/review)). This was not individually verified.

### Inferences
- Background knowledge, not verified in this pass:
  - Spelunky uses a 4x4 grid of room templates with a guaranteed solution path.
  - Diablo and Diablo II assemble tile sets / preset chunks.
  - Both are the same "authored chunk + procedural placement under constraints" family.
  - XCOM 2's distinctive additions are the mission-tag filtering, the anti-repetition card deck, the backtracking no-duplicates solver, and LOP-relative encounter placement.

### Gaps
- XCOM: Chimera Squad map construction, Spelunky and Diablo were not researched with sources in this pass. Treat them as unsourced context.

## Transferable design lessons (summary for the report writer)

These are inferences drawn from the cited findings above.

1. **Hand-author the macro structure, randomize the contents.** Plots fix roads, sightlines and spawn markers. Parcels supply local tactical content. This avoids the "random cover everywhere" failure Firaxis named explicitly.
2. **Use explicit, cheap-to-check socket contracts**: size class, street facing, numbered edge entrances with rotation transform, and zone tags. This turns assembly into a small constraint-satisfaction problem that a backtracking solver can handle.
3. **Randomize the input order, not the algorithm.** Shuffle candidates with a recency-weighted deck, then run a deterministic first-fit or backtracking solver. Sort sockets so output is reproducible from a seed, and store the choices so saves reload exactly.
4. **Place the objective first, then measure everything from it.** Objectives come from tagged spawn markers. Spawn is at an ideal or minimum distance from the objective. Exit is scored to avoid backtracking. Pods sit in bands at offsets along the spawn→objective line, which keeps pacing consistent across random maps.
5. **Use cosmetic swap passes** (biome buckets, materials, brands, 50% layers) for cheap visual variety without changing tactical layout.
6. **Always have a logged fallback** (duplicates allowed, ignore entrances, furthest spawn) so generation never hard-fails.
7. **Content volume still limits variety.** Players recognize chunks, so plan the content budget or allow mods to extend the pool via additive data.
