# Glossary

- **Squad** — a group of identical units ordered as one (EaW "company"). The unit of command.
- **Class** — infantry, vehicle or air. Drives the counter triangle.
- **Role** — line, scout, artillery, antiVehicle, antiAir. Overrides damage vs a class and drives targeting.
- **Command** — an order from a player or bot to one or more squads. The only way anyone changes the game.
- **SideView** — what one side can see: its own squads plus enemy units inside its fog. All a bot ever gets.
- **Commander** — the bot's top layer. Picks a goal and issues commands within its APM and reaction limits.
- **Army** — the Commander's main body of squads (everything except healthy scouts).
- **Engagement check** — the Commander's rule: only commit when gathered and its power estimate beats the enemy's by the commit ratio.
- **Power** — Lanchester-style strength estimate: counter-weighted dps × hp.
- **Commit ratio** — the power ratio needed to attack. Patience lowers it over time.
- **Stall** — 60 s game time with no damage and no closing of the gap between the armies. Flagged by the watchdog.
- **Tick** — one 50 ms simulation step (20 Hz).
