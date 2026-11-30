package battle

import (
	"cmp"
	"maps"
	"math"
	"slices"

	cs "github.com/VisualSource/halobattles/server/internal/gen/contentschema"
)

// Weights tune a side's AI. Each scales one kind of choice; 1 is neutral.
type Weights struct {
	Aggression float64 // going after enemy squads in view
	Caution    float64 // shying from goals with enemies near, regrouping when hurt
	Cover      float64 // preferring cover and high ground to stop on
	Raid       float64 // going after enemy buildings
	Scout      float64 // searching when no enemy is in view
	Mass       float64 // strength a Task Force gathers over the threat at its goal
	// Limits make it easier: its difficulty's, not its Faction's. The zero
	// value has none, so Weights keep the side's whole AI setup for replays.
	Limits Limits `json:",omitzero"`
}

// Limits make a Battle AI easier (docs/specs/tactical-battle-spec.md#difficulty-step-5c).
type Limits struct {
	React       float64 `json:"react,omitempty"`       // seconds before an enemy newly in view counts
	Replan      float64 `json:"replan,omitempty"`      // seconds between Commander passes; 0 is 1
	Noise       float64 `json:"noise,omitempty"`       // the Â± share on each squad's goal scores
	SecondBest  float64 `json:"secondBest,omitempty"`  // the chance a squad takes a goal within 20% of its best
	NoTactics   bool    `json:"noTactics,omitempty"`   // no focus fire, kiting or Task Forces gathering
	NoBehaviors bool    `json:"noBehaviors,omitempty"` // no pullback or seekCounter
}

// LimitsOf reads a difficulty's battle block.
func LimitsOf(d cs.BattleDifficulty) Limits {
	return Limits{d.ReactSeconds, d.ReplanSeconds, float64(d.NoisePercent) / 100, float64(d.SecondBestPercent) / 100, !d.Tactics, !d.Behaviors}
}

// WeightsOf reads a Faction's AI block; anything it leaves out is 1.
func WeightsOf(w *cs.AIWeights) Weights {
	or := func(p *float64) float64 {
		if p == nil {
			return 1
		}
		return *p
	}
	if w == nil {
		return Weights{1, 1, 1, 1, 1, 1, Limits{}}
	}
	return Weights{or(w.Aggression), or(w.Caution), or(w.Cover), or(w.Raid), or(w.Scout), or(w.Mass), Limits{}}
}

type goalKind int

const (
	capture  goalKind = iota // take a Control Point the side doesn't hold
	defend                   // hold one it does
	kill                     // destroy an enemy squad in view
	raid                     // destroy an enemy building seen
	scout                    // look for the enemy
	patrol                   // a skirmisher's next stop on its round
	fallback                 // get clear of the enemy: back to a held point or a friend
	takePad                  // take a build pad the side doesn't hold
	assault                  // destroy the defender's Command Post
)

// role is a job the Commander gives a squad on top of the usual goals.
type role int

const (
	noRole      role = iota
	scouting         // roams to look, falls back from the enemy
	skirmish         // patrols between points, hunts what it's good against
	fallingBack      // was scouting or skirmishing, and met more than it could take
)

// matchup scales a kill or raid goal by the squad's tier against the
// target, so squads go after what they're good against. Before real
// counters, 1.5 and 0.6 won the attacker, free to pick its fights, 75% of
// Starting Kit Battles; with them it's the Hard AI's (v4, #120).
var matchup = map[string]float64{Counter: 1.5, Advantage: 1.5, Normal: 1, Disadvantage: 0.6}

// goal is what the Commander gives a squad: a place, and for kill and raid
// the target's id.
type goal struct {
	kind   goalKind
	cell   Cell
	target int
}

// same is whether two goals are the same job, wherever a target has moved.
func (g goal) same(o goal) bool {
	return g.kind == o.kind && g.target == o.target && (g.target != 0 || g.cell == o.cell)
}

// Facts a squad's plan reasons over, as bits.
type facts uint8

const (
	atGoal facts = 1 << iota
	inRange
	inCover
	nearFriendly
	atStandoff // in range of its target, out of the target's reach
)

// action is one step of a squad's plan.
type action int

const (
	goTo         action = iota // to the goal
	approach                   // to a firing position on the target, preferring high ground and cover
	takeCover                  // to a covered cell near where it is
	regroup                    // to the nearest friendly squad
	keepDistance               // to a firing position out of a target's reach, against one it kites
)

type plan struct {
	goal      goal
	steps     []action
	members   int  // its count when planned: a loss replans
	moveTo    Cell // where the current step sent it
	sent      bool
	engaged   int  // guarding a point: the enemy it has left the point to fight, or 0
	beat      int  // a guard's place on its beat round its point
	beatAt    int  // the tick it last set out on its beat
	beatUntil int  // the tick it's back from its beat
	waiting   bool // a Task Force follower holding back behind its leaders
	inRangeAt int  // a kill goal: the tick it last had its target in range, or was given it
}

// AI drives a side: a Commander that hands each squad a goal, and a
// Goal-Oriented Action Planner per squad that works out how to reach it.
// See ADR 0005.
type AI struct {
	weights Weights
	plans   map[int]*plan
	seen    map[int]Cell     // enemy buildings seen, by id, where they stand
	sighted map[int]sighting // enemy squads seen lately, by id
	owners  []Side           // Control Point holders last tick, to notice a flip
	own     []*Squad         // the side's squads on the field this tick
	looked  []int            // per block of the map, the tick the side last saw its middle
	roles   map[int]role     // squads with a job, by id
	forces  map[forceKey]*taskForce
	forceOf map[int]*taskForce // squads in a Task Force, by id
	rested  map[int]int        // the tick a squad got back from falling back
	// converging: the defender has met the attack at one point and is
	// gathering there (#124), so it sends no skirmishers.
	converging bool
	// seeking: an attacker that hasn't found the standing Command Post yet
	// (#124), so it sends scouts.
	seeking  bool
	pulled   map[int]int        // squads that have pulled back (once each), by id: the tick they rejoin
	gaveUp   map[[2]int]int     // a squad's chase it gave up, by squad and target id: the tick
	failed   map[forceKey][]int // the ticks Task Forces on a goal regrouped, by its key with n 0
	holdTill int                // a defender fallen back to its Command Post: the tick it comes out again
	inView   map[int]int        // enemies in view, by id: the tick each came into view
	round    map[int]int        // a skirmisher's place on its patrol
	// Trace, if set, hears each change in what a squad has been told to do,
	// for a Match log.
	Trace    func(Decision)
	traced   map[int]Decision
	thinking *Thinking // kept for the Battle Lab once Think is called
}

// Decision is what the Commander has a squad do: its goal, and any role.
type Decision struct {
	Tick   int    `json:"tick"`
	Squad  int    `json:"squad"`
	Unit   string `json:"unit"`
	Goal   string `json:"goal"`
	Target int    `json:"target,omitempty"` // a squad id, for kill and raid
	Cell   Cell   `json:"cell"`
	Role   string `json:"role,omitempty"`
}

var (
	goalNames = [...]string{"capture", "defend", "kill", "raid", "scout", "patrol", "fallback", "takePad", "assault"}
	roleNames = [...]string{"", "scouting", "skirmish", "fallingBack"}
)

// trace tells Trace of each squad whose goal or role changed since the last
// call; a moving target's new cell isn't a change.
func (ai *AI) trace(v View) {
	if ai.traced == nil {
		ai.traced = map[int]Decision{}
	}
	for _, sq := range ai.own {
		p := ai.plans[sq.ID]
		if p == nil {
			continue
		}
		d := Decision{Tick: v.Tick(), Squad: sq.ID, Unit: sq.Unit, Goal: goalNames[p.goal.kind], Target: p.goal.target, Cell: p.goal.cell, Role: roleNames[ai.roles[sq.ID]]}
		old, ok := ai.traced[sq.ID]
		if ok && old.Goal == d.Goal && old.Target == d.Target && old.Role == d.Role && (d.Target != 0 || old.Cell == d.Cell) {
			continue
		}
		ai.traced[sq.ID] = d
		ai.Trace(d)
	}
}

func NewAI(w Weights) *AI {
	return &AI{
		weights: w, plans: map[int]*plan{}, seen: map[int]Cell{}, sighted: map[int]sighting{},
		roles: map[int]role{}, rested: map[int]int{}, round: map[int]int{},
		pulled: map[int]int{}, gaveUp: map[[2]int]int{}, inView: map[int]int{}, failed: map[forceKey][]int{},
	}
}

// sighting is where an enemy squad was last seen, how many it had, and when.
type sighting struct {
	cell    Cell
	members int
	tick    int
}

// weightsOf is looked up per squad, so unit types can tune their own later.
func (ai *AI) weightsOf(*Squad) Weights { return ai.weights }

const (
	// recallSeconds is how long the AI keeps counting an enemy it can no longer
	// see. Without it, a squad that sights an enemy, turns away from the
	// threat, and loses sight of it would turn straight back, over and over.
	recallSeconds = 10
	// stickiness is how much better another goal must score before a squad
	// drops the one it has.
	stickiness = 1.25
	// padValue is how much the Commander wants a build pad it doesn't hold,
	// against 3 for a Control Point; setupPadValue, the defender's in setup,
	// against 2 for holding one of its own.
	padValue      = 1.2
	setupPadValue = 5
	// assaultValue is what the attacker wants the Command Post; the
	// defender holding it, holdCommandPost, before its threat; taking a
	// Landing Zone, landingZone. First pass, untuned (#95).
	assaultValue        = 4
	holdCommandPost     = 3
	landingZone         = 1.2
	attackerLandingZone = 0.3
	// holdLandingZone is what the defender wants a Landing Zone it holds:
	// holding enough keeps the Command Post's shield up (#124). First pass.
	holdLandingZone = 3
	// holdOutSeconds is how long a defender fallen back to its Command Post
	// stays after it last saw twice its numbers.
	holdOutSeconds = 30
	// retakeLandingZone is what the defender wants a Landing Zone while it
	// holds fewer than the attacker, and so would lose at the time cap (#115).
	// At 3 its squads left an enemy in plain view alone for the zones.
	retakeLandingZone = 2
	// block is the side, in cells, of the squares the AI tracks looking at.
	block = 8
	// scoutShare is the part of a defender's mobile squads sent scouting,
	// times its scout weight; at least one once it has minForScouts, and at
	// most maxScouts. A two-squad defender whose scout kept going out lost
	// its points: 63% attacker wins; scouting once, 55%.
	scoutShare   = 0.2
	minForScouts = 2
	// minForRepeat is how many mobile squads a defender needs before a scout
	// that fell back goes out again; with fewer it scouts once.
	minForRepeat = 3
	maxScouts    = 3
	// skirmishShare is the part of a side's mobile squads it sends
	// skirmishing, times its aggression weight, out of those it can spare
	// (beyond one per point for the defender, two per point for the
	// attacker): at least 1 and at most maxSkirmishers. With scoutShare, a
	// 3-squad side gets 1 scout and no skirmisher; a 10-squad one, 2 scouts
	// and 1 skirmisher.
	skirmishShare  = 0.1
	maxSkirmishers = 5
	// restSeconds is how long a squad that fell back is left to the usual
	// goals before it can take a role again.
	restSeconds = 20
	// outnumbered is how many times its own members an enemy needs before a
	// skirmisher falls back rather than fights.
	outnumbered = 1.5
	// staleCap is the most seconds since a block was looked at that count.
	staleCap = 60
	// A guard's beat: every beatEvery seconds it walks to a stop up to
	// beatReach cells from its point, inside the capture radius so the point
	// is never left open, and pauses there beatPause seconds. Out to 4 cells
	// and the pads near it, guards were caught away: 59% attacker wins
	// instead of 54%; this costs about 2.
	beatEvery = 8
	beatReach = 2
	beatPause = 3
	// leash is how far from its point, in cells, a guarding squad chases an
	// enemy, times its aggression weight.
	leash = 6
	// underFireSeconds is how long after an enemy fires on a squad that the squad
	// still answers it: going after it, or getting clear of it.
	underFireSeconds = 3
	// buildingThreat is what an armed building adds to the threat near a
	// goal, counted like an enemy squad's members.
	buildingThreat = 5
	nearRadius     = 3 // cells: a friendly this close is near
	threatRadius   = 6 // cells: enemies this close to a goal threaten it
	// postRadius is how close they threaten the Command Post: a vehicle
	// shells it from 7 cells, past threatRadius, and its guards never knew.
	postRadius = 12
	// convergeMembers: the defender converges on a point only once at least
	// this many enemy members threaten it, so a lone scout doesn't pull it in.
	convergeMembers = 3
	// attackerScouts is the most squads an attacker sends looking for a hidden
	// Command Post; the rest work on the Landing Zones meanwhile.
	attackerScouts = 2
	distScale      = 12.0
	// The Hard AI's fixes (v4): chaseSeconds is how long a squad goes after a
	// target it can't hit before it gives up on it for as long again;
	// regroupSeconds, how long after falling back before it goes in again.
	chaseSeconds   = 6
	regroupSeconds = 5
	// pullback: a squad down to pullbackShare of its members backs off to its
	// nearest friendlies for pullbackSeconds, once, then rejoins.
	pullbackShare   = 0.3
	pullbackSeconds = 10
	// raiderValue scales a raid goal for a raider; seekValue, a kill goal on
	// an enemy a seekCounter unit counters.
	raiderValue = 2
	seekValue   = 1.5
)

// does is whether a unit squad has a behaviour (cs.Unit.Behaviors).
func (s *Sim) does(sq *Squad, b cs.UnitBehaviorsElem) bool {
	return !sq.Building && slices.Contains(s.content.Units[sq.Unit].Behaviors, b)
}

func (ai *AI) Orders(v View) []Order {
	s := v.sim
	enemies := ai.noticed(v, v.Enemies())
	own := v.Own()
	ai.own = own
	ai.remember(v, own, enemies)

	flipped := false
	for i, p := range s.Points {
		flipped = flipped || i < len(ai.owners) && ai.owners[i] != p.Owner
	}
	ai.owners = ai.owners[:0]
	for _, p := range s.Points {
		ai.owners = append(ai.owners, p.Owner)
	}
	var out []Order
	if flipped || v.Tick()%ai.replanTicks(v) == 0 {
		ai.look(v, own)
		ai.command(v, own, enemies)
		if ai.Trace != nil {
			ai.trace(v)
		}
		out = append(out, ai.build(v)...)
	}

	for _, sq := range own {
		p := ai.plans[sq.ID]
		if p == nil || sq.speed == 0 || sq.retreating {
			continue
		}
		if p.goal.target != 0 {
			t := s.squad(p.goal.target)
			if t == nil || !t.alive() {
				continue // gone: the Commander picks a new goal next second
			}
			if s.visible[v.Side][t.ID] {
				p.goal.cell = t.Cell
			}
		}
		tf := ai.forceOf[sq.ID]
		// The chase clock runs only once it's going: not while its force gathers.
		if t := s.squad(p.goal.target); t != nil && (tf != nil && !tf.going || s.canHit(sq, t)) {
			p.inRangeAt = v.Tick()
		}
		out = append(out, ai.aim(v, sq, tf)...)
		if o, ok := ai.pullback(v, sq); ok {
			out = append(out, o...)
			continue
		}
		if e := ai.foe(v, sq, p, enemies); e != nil {
			if s.tier(sq, e) == None {
				out = append(out, ai.evade(v, sq, p, e)...)
			} else {
				out = append(out, ai.engage(v, sq, p, e)...)
			}
			continue
		}
		if p.engaged != 0 { // it's dead or gone: back to the plan
			p.engaged, p.steps, p.sent, p.moveTo = 0, nil, false, Cell{}
		}
		if tf != nil && !tf.going {
			out = append(out, ai.gather(v, sq, p, tf)...)
			continue
		}
		if tf != nil {
			if o, ok := ai.follow(v, sq, p, tf); ok {
				out = append(out, o...)
				continue
			}
		}
		if p.goal.kind == defend && !s.setup() { // no beats in setup either
			if v.Tick() < p.beatUntil {
				continue // walking its beat, or pausing at a stop
			}
			if o, ok := ai.walkBeat(v, sq, p); ok {
				out = append(out, o)
				continue
			}
			if o, ok := ai.takePost(v, sq, p); ok {
				out = append(out, o)
				continue
			}
		}
		if p.steps == nil || flipped || len(sq.Members) < p.members || (v.Tick()+sq.ID)%v.sim.TPS() == 0 {
			ai.replan(v, sq, p)
		}
		for _, o := range ai.execute(v, sq, p) {
			if tf != nil && o.Kind == Move {
				o.Pace = tf.pace // in together
			}
			out = append(out, o)
		}
	}
	return out
}

// remember keeps where enemy buildings were seen, and forgets one whose
// cell is in Sight but which isn't there any more.
func (ai *AI) remember(v View, own, enemies []*Squad) {
	for _, e := range enemies {
		if e.Building {
			ai.seen[e.ID] = e.Cell
		} else {
			ai.sighted[e.ID] = sighting{e.Cell, len(e.Members), v.Tick()}
		}
	}
	inSight := func(at Cell) bool {
		return slices.ContainsFunc(own, func(o *Squad) bool { return v.sim.sees(o, at, false) })
	}
	for _, id := range slices.Sorted(maps.Keys(ai.sighted)) {
		// Forgotten after a while, or once the spot is in Sight and it's gone.
		if sg := ai.sighted[id]; v.Tick()-sg.tick > recallSeconds*v.sim.TPS() || sg.tick != v.Tick() && inSight(sg.cell) {
			delete(ai.sighted, id)
		}
	}
	for _, id := range slices.Sorted(maps.Keys(ai.seen)) {
		if t := v.sim.squad(id); t == nil || !t.alive() {
			at := ai.seen[id]
			if inSight(at) {
				delete(ai.seen, id)
			}
		}
	}
}

// command is the Commander: it lists goals and hands each mobile squad the
// one it scores highest. A goal's score is its value, less for distance, for
// squads already on it, and, except for holding a point, for enemies the
// side has seen near it lately. A squad's current goal scores a quarter more,
// so near-ties don't flip it back and forth. A Task Force's goal (see
// taskforce.go) loses nothing for squads on it until it has the strength
// the threat there calls for, so squads mass on it rather than spread out.
func (ai *AI) command(v View, own, enemies []*Squad) {
	s := v.sim
	var goals []goal
	var values []float64
	add := func(g goal, value float64) {
		goals = append(goals, g)
		values = append(values, value)
	}
	w := ai.weights
	// The Command Post decides the Battle; Landing Zones count for little
	// until reinforcements land on them (#57).
	cp := s.commandPost()
	raider := s.Raid && v.Side == Attacker // after the buildings, not the Command Post or the Landing Zones
	// The attacker knows where the Command Post is once it has seen it (#124).
	cpAt, found := Cell{}, false
	if cp != nil && cp.alive() {
		if at, ok := ai.seen[cp.ID]; ok && v.Side == Attacker && !s.ShowCommandPost {
			cpAt, found = at, true
		} else if v.Side == Defender || s.ShowCommandPost {
			cpAt, found = cp.Cell, true
		}
	}
	ai.seeking = v.Side == Attacker && !raider && cp != nil && cp.alive() && !found
	// Two phases (#124): while the Landing Zones keep the Command Post's shield
	// up, or it hasn't been found, the attacker masses on them; then on it.
	zones := v.Side == Attacker && !raider && cp != nil && cp.alive() && (s.shielded() || !found)
	// A defender behind on zones loses at the time cap, and standing by its
	// Command Post brings no shield back up: with no enemy seen near it, its
	// squads go for the zones instead (#115). One fallen back there stays.
	holdOut := ai.holdOut(v, own)
	sally := v.Side == Defender && !s.setup() && !holdOut && cp != nil && s.zones()[Attacker] > s.zones()[Defender] &&
		!slices.ContainsFunc(slices.Collect(maps.Values(ai.sighted)), func(sg sighting) bool { return dist(sg.cell, cp.Cell) <= postRadius })
	if cp != nil && cp.alive() && !raider && !sally {
		if zones {
			// No assault yet: the shield blocks every hit, or it's not been found.
		} else if v.Side == Attacker {
			add(goal{kind: assault, cell: cpAt, target: cp.ID}, assaultValue)
		} else if s.setup() {
			add(goal{kind: defend, cell: cp.Cell}, 1) // the attacker can't move yet: pads first
		} else {
			add(goal{kind: defend, cell: cp.Cell}, holdCommandPost)
		}
	}
	// The attacker never stops to hold one, and takes one only in passing:
	// its squads are for the assault.
	for _, p := range s.Points {
		switch {
		case raider:
		case p.Owner != v.Side && zones:
			add(goal{kind: capture, cell: p.Cell}, assaultValue) // what the assault is worth: the way to it
		case p.Owner != v.Side && v.Side == Attacker:
			add(goal{kind: capture, cell: p.Cell}, attackerLandingZone)
		case p.Owner != v.Side && s.zones()[Attacker] > s.zones()[Defender]:
			// Behind on zones, the defender loses at the time cap, or sooner.
			add(goal{kind: capture, cell: p.Cell}, retakeLandingZone)
		case p.Owner != v.Side:
			add(goal{kind: capture, cell: p.Cell}, landingZone)
		case v.Side == Defender:
			add(goal{kind: defend, cell: p.Cell}, holdLandingZone) // they hold its shield up
		}
	}
	pad := padValue
	if s.setup() && v.Side == Defender {
		pad = setupPadValue // the attacker can't move yet: take them now
	}
	for _, p := range s.PadsFor(v.Side) { // as the side last saw them
		if p.Owner != v.Side && p.Turret == 0 {
			add(goal{kind: takePad, cell: p.Cell}, pad)
		}
	}
	if s.Raid && v.Side == Defender {
		for _, sq := range own {
			if sq.planetBuilding() {
				add(goal{kind: defend, cell: sq.Cell}, 1) // worth more under threat, as a Landing Zone is
			}
		}
	}
	// A raider's buildings are worth what an assault is; others, in sight,
	// 1.2 Ã— the Raid weight, and as last seen 1 Ã—.
	raidValue := func(e *Squad, inSight bool) float64 {
		switch {
		case raider && e.planetBuilding():
			return assaultValue * w.Raid
		case inSight:
			return 1.2 * w.Raid
		}
		return w.Raid
	}
	for _, e := range enemies {
		if e.CommandPost {
			continue // its own goal, above
		}
		if e.Building {
			add(goal{kind: raid, cell: e.Cell, target: e.ID}, raidValue(e, true))
		} else {
			add(goal{kind: kill, cell: e.Cell, target: e.ID}, 1.5*w.Aggression)
		}
	}
	known := false // a raider knows where a building is
	for _, id := range slices.Sorted(maps.Keys(ai.seen)) {
		b := s.squad(id)
		known = known || b.planetBuilding()
		if !s.visible[v.Side][id] && (cp == nil || id != cp.ID) {
			add(goal{kind: raid, cell: ai.seen[id], target: id}, raidValue(b, false))
		}
	}
	if raider && !known && cp != nil {
		// The buildings stand in the base: look for them round the Command Post.
		add(goal{kind: scout, cell: cp.Cell}, assaultValue*w.Raid)
	}
	if len(enemies) == 0 {
		// Toward where the enemy comes from, or else the middle of the map.
		at := Cell{s.Field.W / 2, s.Field.H / 2}
		if v.Side == Defender {
			in := inward[s.Edge]
			at = at.add(Cell{-in.X * s.Field.W / 4, -in.Y * s.Field.H / 4})
		}
		add(goal{kind: scout, cell: at}, 0.6*w.Scout)
	}
	if len(goals) == 0 {
		return
	}
	// A defender that has lost its points and is outnumbered 2 to 1 falls
	// back to its Command Post, rather than dying spread over them.
	if holdOut {
		var keep []goal
		var kept []float64
		for i, g := range goals {
			if g.kind == defend && cp != nil && g.cell == cp.Cell {
				keep, kept = append(keep, g), append(kept, values[i])
			}
		}
		goals, values = keep, kept
		clear(ai.roles) // no scouting or skirmishing either
	}

	// Threat counts enemies seen lately, not only those in view now, and
	// armed buildings seen, out to their reach: a turret outranges infantry.
	threat := make([]float64, len(goals))
	foes := make([][]foe, len(goals)) // the same, with their strength, for staffing
	for i, g := range goals {
		for _, id := range slices.Sorted(maps.Keys(ai.sighted)) {
			reach := threatRadius
			if g.kind == defend && cp != nil && g.cell == cp.Cell {
				reach = postRadius
			}
			if sg := ai.sighted[id]; id != g.target && dist(sg.cell, g.cell) <= float64(reach) {
				threat[i] += float64(sg.members)
				if e := s.squad(id); e != nil {
					foes[i] = append(foes[i], foe{e, s.power(e, sg.members)})
				}
			}
		}
		for _, id := range slices.Sorted(maps.Keys(ai.seen)) {
			if b := s.squad(id); id != g.target && b != nil && b.alive() && b.Armed && dist(ai.seen[id], g.cell) <= max(threatRadius, b.reach) {
				threat[i] += buildingThreat
				foes[i] = append(foes[i], foe{b, buildingThreat})
			}
		}
	}
	strength := 0.0
	for _, sq := range own {
		strength += float64(len(sq.Members))
	}
	// Converge (#124): once most of the attack it has seen is at one point,
	// the guards of its other points go there too, and its skirmishers come
	// back, rather than meeting the attack a squad at a time.
	ai.converging = false
	if v.Side == Defender && !s.setup() && !holdOut {
		seen, at := 0.0, -1
		for _, sg := range ai.sighted {
			seen += float64(sg.members)
		}
		for i, g := range goals {
			if g.kind == defend && (at < 0 || threat[i] > threat[at]) {
				at = i
			}
		}
		if at >= 0 && threat[at] >= convergeMembers && threat[at] >= seen/2 {
			ai.converging = true
			var keepG []goal
			var keepV, keepT []float64
			var keepF [][]foe
			for i, g := range goals {
				if g.kind == defend && i != at && (cp == nil || g.cell != cp.Cell) {
					continue // a quiet point: left for the threatened one
				}
				keepG, keepV, keepT, keepF = append(keepG, g), append(keepV, values[i]), append(keepT, threat[i]), append(keepF, foes[i])
			}
			goals, values, threat, foes = keepG, keepV, keepT, keepF
		}
	}
	assigned := make([]float64, len(goals))
	on := make([][]*Squad, len(goals))
	need, members := make([]float64, len(goals)), make([]float64, len(goals))
	for i, g := range goals {
		need[i] = (margin + failContrast*float64(ai.failures(v, g))) * w.Mass * strengthOf(foes[i])
		if g.kind == defend && v.Side == Defender { // an attacker holding a Landing Zone under fire isn't worth more for it
			// Worth leaving a quiet point for. Against Task Forces, at 2 the
			// attacker won 59% of Starting Kit Battles; at 3, 51%.
			values[i] *= 1 + 3*threat[i]/max(1, strength)
		}
	}
	// Urgency: the attacker's caution fades as the time cap nears, so a
	// stalled attack pushes rather than sitting out the clock on the points
	// it holds.
	caution := w.Caution
	if v.Side == Attacker {
		limit := float64(s.rules.TimeCap * s.TPS())
		caution *= max(0, 1-float64(s.Tick-s.Setup)/limit)
	}
	chose := map[int]Choice{}
	busy := map[int]bool{} // setup is for taking pads: jobs wait for the fighting
	if !s.setup() && !holdOut {
		busy = ai.assignRoles(v, own, enemies)
	}
	// Staffing (#115, after Empire at War's): a Task Force goes only where the
	// squads free to go could beat what's there, counted by strength and the
	// counter table, minContrast times over, and more for each time it failed
	// there lately. Marines don't walk at Spectres without their Warthogs.
	beaten := make([]bool, len(goals))
	staffable := false
	for i, g := range goals {
		if t := s.squad(g.target); g.kind.forms() && t != nil && t.alive() && t.Armed {
			foes[i] = append(foes[i], foe{t, s.power(t, len(t.Members))}) // the target fights back too
			need[i] = (margin + failContrast*float64(ai.failures(v, g))) * w.Mass * strengthOf(foes[i])
		}
		if g.kind.forms() {
			beaten[i] = !ai.couldWin(v, own, busy, g, foes[i])
			staffable = staffable || !beaten[i]
		}
	}
	if !staffable {
		// Nothing it could win: it fights anyway. A Battle has no reinforcements
		// to wait for, and holding back loses at the time cap.
		clear(beaten)
	}
	for _, sq := range own {
		if until, ok := ai.pulled[sq.ID]; sq.speed == 0 || sq.retreating || busy[sq.ID] || ok && v.Tick() < until {
			continue
		}
		best, bestScore := -1, math.Inf(-1)
		second, secondScore := -1, math.Inf(-1)
		var bestWhy, secondWhy factors
		current := ai.plans[sq.ID]
		// A chase it's had no shot in for chaseSeconds: given up, for as long again.
		if current != nil && current.goal.kind == kill && v.Tick()-current.inRangeAt > chaseSeconds*s.TPS() {
			ai.gaveUp[[2]int{sq.ID, current.goal.target}] = v.Tick()
		}
		back, fellBack := ai.rested[sq.ID]
		regrouping := fellBack && v.Tick()-back < regroupSeconds*s.TPS()
		for i, g := range goals {
			if g.target != 0 && s.tier(sq, s.squad(g.target)) == None {
				continue // it can't hurt that
			}
			if g.kind == takePad && s.setup() && (!s.Builders[v.Side] || !ai.backInTime(v, sq, g.cell)) {
				continue // no use to it yet, or it would still be out when the fighting starts
			}
			if g.kind == takePad && assigned[i] > 0 {
				continue // one squad takes a pad: the rest have better to do
			}
			if beaten[i] && (current == nil || !current.goal.same(g)) {
				continue // more than it could take on; one it's already on it sees through, as EaW keeps a running plan
			}
			if at, ok := ai.gaveUp[[2]int{sq.ID, g.target}]; g.kind == kill && ok && v.Tick()-at < chaseSeconds*s.TPS() {
				continue // no relentless chase
			}
			if regrouping && g.kind.forms() {
				continue // fell back lately: no going straight back in
			}
			f := factors{value: values[i], dist: 1 + dist(sq.Cell, g.cell)/distScale, crowd: 1, matchup: 1, fear: 1, stick: 1}
			// Spread out, once a Task Force has what it needs; but the attacker
			// masses everything on the assault rather than touring pads and
			// arriving a squad at a time (#109).
			massing := g.kind == assault || zones && g.kind == capture // the job: no spreading out
			if !massing && (!g.kind.forms() || len(on[i]) >= minForce && members[i] >= need[i]) {
				f.crowd = 1 + assigned[i]
			}
			if g.target != 0 && g.kind != assault { // the Command Post is the job, whatever the tier
				t := s.tier(sq, s.squad(g.target))
				f.matchup = matchup[t] // go after what it's good against
				if t == Counter && g.kind == kill && ai.does(s, sq, cs.UnitBehaviorsElemSeekCounter) {
					f.matchup *= seekValue
				}
			}
			if g.kind == raid && s.does(sq, cs.UnitBehaviorsElemRaider) {
				f.value *= raiderValue
			}
			if g.kind != defend { // a threatened point is the one to hold, not to shy from
				f.fear = 1 + caution*threat[i]/max(1, strength)
			}
			if current != nil && current.goal.same(g) {
				f.stick = stickiness
			}
			score := f.value / f.dist / f.crowd * f.matchup / f.fear * f.stick
			if l := ai.weights.Limits; l.Noise > 0 {
				score *= 1 + l.Noise*(2*s.rng.Float64()-1)
			}
			if score > bestScore { // ties keep the earlier goal
				second, secondScore, secondWhy = best, bestScore, bestWhy
				best, bestScore, bestWhy = i, score, f
			} else if score > secondScore {
				second, secondScore, secondWhy = i, score, f
			}
		}
		if best < 0 {
			continue
		}
		if l := ai.weights.Limits; l.SecondBest > 0 && second >= 0 && secondScore >= 0.8*bestScore && s.rng.Float64() < l.SecondBest {
			best, bestScore, bestWhy = second, secondScore, secondWhy // a plausible mistake
		}
		assigned[best]++
		if ai.thinking != nil {
			chose[sq.ID] = Choice{Squad: sq.ID, Goal: best, Score: bestScore, Why: bestWhy.why()}
		}
		if goals[best].kind.forms() {
			on[best] = append(on[best], sq)
			members[best] += s.against(sq, foes[best])
		}
		if p := ai.plans[sq.ID]; p != nil && p.goal.same(goals[best]) {
			p.goal = goals[best]
			continue
		}
		ai.plans[sq.ID] = &plan{goal: goals[best], inRangeAt: v.Tick()}
	}
	ai.form(v, goals, on)
	for _, tf := range ai.forces {
		ai.pickTarget(v, tf, enemies)
	}
	ai.think(v, goals, values, threat, need, assigned, chose)
}

// home is where a side falls back to: the Landing Zones it holds, and for
// the defender its Command Post.
func home(v View) []Cell {
	var at []Cell
	for _, p := range v.sim.Points {
		if p.Owner == v.Side {
			at = append(at, p.Cell)
		}
	}
	if cp := v.sim.commandPost(); v.Side == Defender && cp != nil && cp.alive() {
		at = append(at, cp.Cell)
	}
	return at
}

// backInTime is whether sq can walk into a pad's range, finish taking it,
// and walk on to the nearest point its side holds before the setup phase
// ends. Progress the side has made on the pad counts, so a squad partway
// through doesn't give up on it.
func (ai *AI) backInTime(v View, sq *Squad, pad Cell) bool {
	s := v.sim
	back := math.Inf(1)
	for _, c := range home(v) {
		back = min(back, dist(pad, c))
	}
	take := s.rules.CaptureSeconds
	for _, p := range s.Pads {
		if p.Cell == pad && p.Taker == v.Side {
			take -= float64(p.Progress) / float64(s.TPS())
		}
	}
	walk := (max(0, dist(sq.Cell, pad)-s.rules.CaptureRadius) + back) / max(sq.speed, 0.1)
	return walk+take <= float64(s.Setup-s.Tick)/float64(s.TPS())
}

// walkBeat sends an idle guard to the next stop on its beat round its point,
// so a garrison doesn't stand still: covered cells by the point, or else a
// spot each way. It goes only when it's settled on the point and the side
// knows of no enemy, and the usual plan brings it back once it has paused
// there. Walking beats with the enemy about got guards caught out.
func (ai *AI) walkBeat(v View, sq *Squad, p *plan) (Order, bool) {
	s := v.sim
	if len(p.steps) > 0 || len(sq.path) > 0 || dist(sq.Cell, p.goal.cell) > s.rules.CaptureRadius ||
		v.Tick()-max(p.beatAt, s.Setup) < beatEvery*v.sim.TPS() || (v.Tick()+sq.ID)%v.sim.TPS() != 0 { // the first one 8 s into the fighting
		return Order{}, false
	}
	if len(ai.sighted) > 0 {
		return Order{}, false // the enemy's been seen: stay put
	}
	var stops []Cell
	// Covered cells by the point if there are any, so it keeps its cover;
	// else a spot each way.
	for y := -beatReach; y <= beatReach; y++ {
		for x := -beatReach; x <= beatReach; x++ {
			c := p.goal.cell.add(Cell{x, y})
			if c != sq.Cell && dist(c, p.goal.cell) <= beatReach && !sq.air && s.standable(sq, c) && s.coverAt(c) < 0 {
				stops = append(stops, c)
			}
		}
	}
	if len(stops) == 0 {
		for _, d := range steps[:4] {
			for r := beatReach; r > 1; r-- {
				if c := p.goal.cell.add(d.scale(r)); s.standable(sq, c) {
					stops = append(stops, c)
					break
				}
			}
		}
	}
	if len(stops) == 0 {
		return Order{}, false
	}
	to := stops[p.beat%len(stops)]
	p.beat++
	p.beatAt = v.Tick()
	p.beatUntil = v.Tick() + int(dist(sq.Cell, to)/max(sq.speed, 0.1)*float64(v.sim.TPS())) + beatPause*v.sim.TPS()
	p.steps, p.sent = nil, false // back to the point afterwards
	return Order{Kind: Move, Squad: sq.ID, Cell: to}, true
}

// takePost moves a guard settled on its point to the best ground there, if
// that's clearly better than where it stands: see guardPost.
func (ai *AI) takePost(v View, sq *Squad, p *plan) (Order, bool) {
	s := v.sim
	if len(p.steps) > 0 || len(sq.path) > 0 || dist(sq.Cell, p.goal.cell) > s.rules.CaptureRadius ||
		(v.Tick()+sq.ID)%v.sim.TPS() != 0 {
		return Order{}, false
	}
	w := ai.weightsOf(sq).Cover
	best, ok := s.guardPost(sq, p.goal.cell, w)
	if !ok || s.postScore(sq, p.goal.cell, sq.Cell, w)+0.5 >= s.postScore(sq, p.goal.cell, best, w) {
		return Order{}, false
	}
	return Order{Kind: Move, Squad: sq.ID, Cell: best}, true
}

// guardPost is the best cell a guard can stand on within capture radius of
// its point, so it still holds it: see postScore. Where there's cover there
// and the guard cares for it, only covered cells will do, so a post never
// takes it out of cover: without cover, Covenant attacks on UNSC won 62%
// instead of 53%.
func (s *Sim) guardPost(sq *Squad, point Cell, cover float64) (Cell, bool) {
	r := s.rules.CaptureRadius
	_, covered := s.coverNear(sq, point, r)
	covered = covered && cover > 0 && !sq.air
	best, bestScore, found := Cell{}, math.Inf(-1), false
	for y := point.Y - int(r); y <= point.Y+int(r); y++ {
		for x := point.X - int(r); x <= point.X+int(r); x++ {
			c := Cell{x, y}
			if dist(c, point) > r || !s.standable(sq, c) || covered && s.coverAt(c) >= 0 {
				continue
			}
			if score := s.postScore(sq, point, c, cover); score > bestScore { // ties keep the first found
				best, bestScore, found = c, score, true
			}
		}
	}
	return best, found
}

// postScore rates a guard's cell: high ground most (a to-hit bonus and more
// Sight), then cover by the cover weight, then a little for the side of the
// point facing the attacker's edge. A flyer gets neither high ground nor
// cover, so only the facing counts.
func (s *Sim) postScore(sq *Squad, point, c Cell, cover float64) float64 {
	facing := float64(s.depth(s.Edge, point)-s.depth(s.Edge, c)) / max(s.rules.CaptureRadius, 1)
	if sq.air {
		return 0.5 * facing
	}
	return 2*float64(s.height(c)) - cover*float64(s.coverAt(c)) + 0.5*facing
}

// shooter is the enemy that fired on sq lately, if the side can see it:
// its muzzle flash shows it for a while.
func (ai *AI) shooter(v View, sq *Squad) *Squad {
	if sq.hitBy == 0 || v.Tick()-sq.hitAt > underFireSeconds*v.sim.TPS() {
		return nil
	}
	if e := v.sim.squad(sq.hitBy); e != nil && e.alive() && v.sim.visible[v.Side][e.ID] {
		return e
	}
	return nil
}

// foe is the enemy a squad should break off its plan for. A guard takes on
// an intruder on its leash, or a shooter it can hurt there, so it never
// leaves its point far behind. Any other squad takes on an armed building
// firing on it, such as a turret that outranges it, and keeps at it till
// it's dead or gone; enemy squads that fire on it are the Commander's call:
// chasing every shooter won Starting Kit attackers 70% of Battles, not 50%.
// A squad falling back runs rather than fights.
func (ai *AI) foe(v View, sq *Squad, p *plan, enemies []*Squad) *Squad {
	s := v.sim
	e := ai.shooter(v, sq)
	switch p.goal.kind {
	case fallback:
		return nil
	case defend:
		// A shooter it can reach a firing position on from its leash: one
		// that outranges it from just off the leash isn't left unanswered.
		if e != nil && s.tier(sq, e) != None && dist(e.Cell, p.goal.cell) <= leash*ai.weightsOf(sq).Aggression+sq.reach {
			return e
		}
		return ai.intruder(v, sq, p, enemies)
	}
	if e != nil && e.Building {
		return e
	}
	if e := s.squad(p.engaged); e != nil && e.Building && e.alive() && s.visible[v.Side][e.ID] && s.tier(sq, e) != None {
		return e // keep at it till it's dead or gone
	}
	return nil
}

// evade moves a squad clear of a shooter it can't hurt: to the nearest
// cell it can stand on past the shooter's reach.
func (ai *AI) evade(v View, sq *Squad, p *plan, e *Squad) []Order {
	s := v.sim
	if p.engaged == e.ID && len(sq.path) > 0 {
		return nil // on its way
	}
	p.engaged = e.ID
	best, found := Cell{}, false
	r := int(e.reach) + 3
	for y := sq.Cell.Y - r; y <= sq.Cell.Y+r; y++ {
		for x := sq.Cell.X - r; x <= sq.Cell.X+r; x++ {
			c := Cell{x, y}
			if dist(c, e.Cell) <= e.reach || !s.standable(sq, c) {
				continue
			}
			if !found || dist2(sq.Cell, c) < dist2(sq.Cell, best) {
				best, found = c, true
			}
		}
	}
	if !found {
		return nil
	}
	p.moveTo, p.sent = best, false
	return []Order{{Kind: Move, Squad: sq.ID, Cell: best}}
}

// intruder is the enemy a guarding squad should leave its point to fight:
// the one it's already fighting while that's still on the leash, or else,
// among those it can see and hurt within the leash of the point, the best
// matchup, then the nearest.
func (ai *AI) intruder(v View, sq *Squad, p *plan, enemies []*Squad) *Squad {
	s := v.sim
	reach := leash * ai.weightsOf(sq).Aggression
	onLeash := func(e *Squad) bool {
		return e.alive() && e.Armed && s.visible[v.Side][e.ID] && s.tier(sq, e) != None &&
			dist(e.Cell, p.goal.cell) <= reach
	}
	if e := s.squad(p.engaged); e != nil && onLeash(e) {
		return e
	}
	var best *Squad
	for _, e := range enemies {
		if onLeash(e) && (best == nil || cmp.Or(
			cmp.Compare(tierRank[s.tier(sq, e)], tierRank[s.tier(sq, best)]),
			cmp.Compare(dist2(sq.Cell, e.Cell), dist2(sq.Cell, best.Cell)),
		) < 0) {
			best = e
		}
	}
	return best
}

// engage has a guarding squad fight e: stop and fire if it's in range, or
// else move to a firing position on it, refreshed once a second.
func (ai *AI) engage(v View, sq *Squad, p *plan, e *Squad) []Order {
	s := v.sim
	fresh := p.engaged != e.ID
	p.engaged = e.ID
	standoff := ai.standoff(s, sq, e)
	if s.canHit(sq, e) && dist(sq.Cell, e.Cell) > standoff {
		if len(sq.path) > 0 {
			return []Order{{Kind: Hold, Squad: sq.ID}}
		}
		return nil
	}
	if !fresh && len(sq.path) > 0 && (v.Tick()+sq.ID)%v.sim.TPS() != 0 {
		return nil
	}
	to, ok := s.firingPosition(sq, e.Cell, ai.weightsOf(sq).Cover, standoff)
	if s.canHit(sq, e) && (!ok || to == sq.Cell || dist(to, e.Cell) <= standoff) {
		if len(sq.path) > 0 {
			return []Order{{Kind: Hold, Squad: sq.ID}} // no room to back off: it holds and fires where it is
		}
		return nil
	}
	if !ok || to == sq.Cell || (!fresh && len(sq.path) > 0 && dist(p.moveTo, to) <= 2) {
		return nil
	}
	p.moveTo, p.sent = to, false // sent is for its plan's steps; this isn't one
	return []Order{{Kind: Move, Squad: sq.ID, Cell: to}}
}

// PadTurrets lists the Buildings that can go on a build pad, cheapest first
// (by their costs added up, ties by id): the order a garrison's AI buys
// them in.
func PadTurrets(c *cs.Content) []string {
	var turrets []string
	for _, id := range slices.Sorted(maps.Keys(c.Buildings)) {
		if b := c.Buildings[id]; b.PadTurret != nil && *b.PadTurret && b.Combat != nil {
			turrets = append(turrets, id)
		}
	}
	total := func(id string) int {
		n := 0
		for _, v := range c.Buildings[id].Cost {
			n += v
		}
		return n
	}
	slices.SortStableFunc(turrets, func(a, b string) int { return cmp.Compare(total(a), total(b)) })
	return turrets
}

// Affords is whether funds cover cost.
func Affords(funds, cost map[string]int) bool {
	for r, n := range cost {
		if funds[r] < n {
			return false
		}
	}
	return true
}

// build spends a side's own funds, which only a neutral garrison has, on
// a turret for each empty pad it holds: the cheapest it can afford. A
// player's money is theirs to spend, so their side never builds on its own.
func (ai *AI) build(v View) []Order {
	s := v.sim
	if s.Funds[v.Side] == nil {
		return nil
	}
	turrets := PadTurrets(s.content)
	left := maps.Clone(s.Funds[v.Side]) // spent pad by pad this tick
	affords := func(id string) bool { return Affords(left, s.content.Buildings[id].Cost) }
	var out []Order
	for i := range s.Pads {
		for _, id := range turrets {
			if s.CanBuild(v.Side, i, id) == nil && affords(id) {
				out = append(out, Order{Kind: Build, Target: i, Building: id})
				for r, n := range s.content.Buildings[id].Cost {
					left[r] -= n
				}
				break
			}
		}
	}
	return out
}

// look marks the blocks whose middles the side can see now.
func (ai *AI) look(v View, own []*Squad) {
	f := v.sim.Field
	bw, bh := (f.W+block-1)/block, (f.H+block-1)/block
	if ai.looked == nil {
		ai.looked = make([]int, bw*bh)
		for b := range ai.looked {
			ai.looked[b] = -staleCap * v.sim.TPS() // not seen yet: as stale as it gets
		}
	}
	for b := range ai.looked {
		mid := Cell{min(b%bw*block+block/2, f.W-1), min(b/bw*block+block/2, f.H-1)}
		for _, o := range own {
			if v.sim.sees(o, mid, false) {
				ai.looked[b] = v.Tick()
				break
			}
		}
	}
}

// assignRoles gives out the Commander's jobs on top of the usual goals, and
// reports the squads it has a job for:
//   - scouts: the defender's few, preferring units tagged for it, then
//     small squads, then fast ones, roam to the parts of the map it has
//     looked at least lately;
//   - skirmishers: squads a side can spare from its points, preferring
//     units tagged for it, then fast ones, patrol between the points and
//     hunt enemies they meet that they're good against;
//   - a scout, or a skirmisher meeting more than it can take, falls back to
//     a point its side holds or a friend, then rests as an ordinary squad.
func (ai *AI) assignRoles(v View, own, enemies []*Squad) map[int]bool {
	s := v.sim
	w := ai.weights
	busy := map[int]bool{}
	var mobile []*Squad
	for _, sq := range own {
		if sq.speed > 0 && !sq.retreating {
			mobile = append(mobile, sq)
		}
	}

	// Squads already on a job: carry on, hunt, or fall back.
	for _, sq := range mobile {
		r := ai.roles[sq.ID]
		switch {
		case r == noRole:
			continue
		case r == fallingBack:
			p := ai.plans[sq.ID]
			if p == nil || p.goal.kind != fallback || dist(sq.Cell, p.goal.cell) <= closeEnough {
				delete(ai.roles, sq.ID) // safe: back to the usual goals, for a while
				ai.rested[sq.ID] = v.Tick()
				continue
			}
		case r == scouting && (v.Side == Defender && len(ai.sighted) > 0 || v.Side == Attacker && !ai.seeking) && !ai.inContact(v, sq):
			// What it looked for is found (the enemy; for the attacker, the
			// Command Post): back to the usual goals. Scouting on, a Warthog
			// roamed empty corners while its base fell (seed 246130).
			delete(ai.roles, sq.ID)
			delete(ai.plans, sq.ID)
			ai.rested[sq.ID] = v.Tick()
			continue
		case !ai.inContact(v, sq):
		case r == skirmish && ai.prey(v, sq, enemies) != nil:
			e := ai.prey(v, sq, enemies)
			if p := ai.plans[sq.ID]; p == nil || p.goal.kind != kill || p.goal.target != e.ID {
				ai.plans[sq.ID] = &plan{goal: goal{kind: kill, cell: e.Cell, target: e.ID}}
			}
		default:
			ai.roles[sq.ID] = fallingBack
			ai.plans[sq.ID] = &plan{goal: goal{kind: fallback, cell: ai.safety(v, sq)}}
		}
		busy[sq.ID] = true
	}

	count := func(r role) int {
		n := 0
		for _, sq := range mobile {
			if ai.roles[sq.ID] == r {
				n++
			}
		}
		return n
	}
	free := func() []*Squad {
		var out []*Squad
		for _, sq := range mobile {
			back, rested := ai.rested[sq.ID]
			if ai.roles[sq.ID] == noRole && (!rested || v.Tick()-back >= restSeconds*v.sim.TPS()) && !ai.inContact(v, sq) {
				out = append(out, sq)
			}
		}
		return out
	}
	tagged := func(sq *Squad, r string) int {
		if slices.Contains(sq.roles, r) {
			return 1
		}
		return 0
	}
	small := func(sq *Squad) int {
		if len(sq.Members) <= 2 {
			return 1
		}
		return 0
	}

	scouts := 0
	// A small force sends one scout out once: after it has fallen back, the
	// points need every squad more.
	scoutedOnce := len(ai.rested) > 0 && len(mobile) < minForRepeat
	if v.Side == Defender && len(mobile) >= minForScouts && w.Scout > 0 && !scoutedOnce && len(ai.sighted) == 0 {
		scouts = min(max(1, int(math.Round(float64(len(mobile))*scoutShare*w.Scout))), maxScouts, len(mobile)-1)
	}
	// The attacker looks for a hidden Command Post (#124): one or two scouts.
	// Even its only squad: one that never looks never finds it, and waits out the cap.
	// Not while the shield is up: it can't assault yet, and its fastest squads,
	// its vehicles, were off looking while its infantry met the defence (#115).
	// And once: a scout driven back went out again every half minute, and
	// holding the zones wins without the Command Post.
	if ai.seeking && !s.shielded() && len(ai.rested) == 0 && len(mobile) > 0 && w.Scout > 0 {
		scouts = min(max(1, int(math.Round(float64(len(mobile))*scoutShare*w.Scout))), attackerScouts, max(1, len(mobile)-1))
	}
	if want := scouts - count(scouting); want > 0 {
		cands := free()
		slices.SortStableFunc(cands, func(a, b *Squad) int {
			// Tagged scouts first; units tagged to skirmish only if nothing else fits.
			return cmp.Or(-cmp.Compare(tagged(a, "scout"), tagged(b, "scout")),
				cmp.Compare(tagged(a, "skirmisher"), tagged(b, "skirmisher")),
				-cmp.Compare(small(a), small(b)), -cmp.Compare(a.speed, b.speed), cmp.Compare(a.ID, b.ID))
		})
		for _, sq := range cands[:min(want, len(cands))] {
			ai.roles[sq.ID] = scouting
		}
	}

	// Squads it needs on the points: one per point for the defender, held or
	// to win back (counting only held ones sent squads skirmishing just as
	// points fell), and two per point for the attacker.
	need := len(s.Points)
	if v.Side == Attacker {
		need = 2 * len(s.Points)
	}
	spare := len(mobile) - need - scouts
	// A handful at most: they find and delay the enemy for the main force.
	skirmishers := min(spare, maxSkirmishers, max(1, int(math.Round(float64(len(mobile))*skirmishShare*w.Aggression))))
	// The attacker goes in as one mass (#124): its skirmishers, its fastest
	// squads, ranged out ahead of it and met the defence alone.
	if skirmishers <= 0 || w.Aggression <= 0 || v.Side == Attacker || ai.converging {
		skirmishers = 0
	}
	for i := len(mobile) - 1; i >= 0 && count(skirmish) > skirmishers; i-- {
		if sq := mobile[i]; ai.roles[sq.ID] == skirmish {
			delete(ai.roles, sq.ID) // too many now, say the force shrank: the newest go back
			delete(ai.plans, sq.ID)
		}
	}
	if want := skirmishers - count(skirmish); want > 0 {
		cands := free()
		slices.SortStableFunc(cands, func(a, b *Squad) int {
			return cmp.Or(-cmp.Compare(tagged(a, "skirmisher"), tagged(b, "skirmisher")),
				cmp.Compare(tagged(a, "scout"), tagged(b, "scout")),
				-cmp.Compare(a.speed, b.speed), cmp.Compare(a.ID, b.ID))
		})
		for _, sq := range cands[:min(want, len(cands))] {
			ai.roles[sq.ID] = skirmish
		}
	}

	// Send each squad on a job where it goes next.
	taken := map[Cell]bool{}
	stops := ai.stops(v)
	for _, sq := range mobile {
		p := ai.plans[sq.ID]
		switch ai.roles[sq.ID] {
		case scouting:
			busy[sq.ID] = true
			if p != nil && p.goal.kind == scout && dist(sq.Cell, p.goal.cell) > closeEnough {
				taken[p.goal.cell] = true
				continue // still on its way
			}
			if at, ok := ai.waypoint(v, sq, taken); ok {
				taken[at] = true
				ai.plans[sq.ID] = &plan{goal: goal{kind: scout, cell: at}}
			}
		case skirmish:
			busy[sq.ID] = true
			if p != nil && p.goal.kind == kill {
				continue // hunting
			}
			if len(stops) == 0 {
				continue
			}
			k := ai.round[sq.ID] % len(stops)
			if p != nil && p.goal.kind == patrol && dist(sq.Cell, p.goal.cell) <= closeEnough {
				k = (k + 1) % len(stops) // there: on to the next stop
			}
			ai.round[sq.ID] = k
			if p == nil || p.goal.kind != patrol || p.goal.cell != stops[k] {
				ai.plans[sq.ID] = &plan{goal: goal{kind: patrol, cell: stops[k]}}
			}
		}
	}
	return busy
}

// stops is a skirmisher's round: each Control Point and the halfway mark to
// the next, in order.
func (ai *AI) stops(v View) []Cell {
	pts := v.sim.Points
	var out []Cell
	for i, p := range pts {
		out = append(out, p.Cell)
		if len(pts) > 1 {
			q := pts[(i+1)%len(pts)].Cell
			out = append(out, Cell{(p.Cell.X + q.X) / 2, (p.Cell.Y + q.Y) / 2})
		}
	}
	return out
}

// prey is the enemy a skirmisher in contact should take on: in view and in
// its Sight, not one it's at a disadvantage against, and not outnumbering it
// badly; the best matchup first, then the nearest.
func (ai *AI) prey(v View, sq *Squad, enemies []*Squad) *Squad {
	s := v.sim
	r := sq.sight
	var best *Squad
	for _, e := range enemies {
		t := s.tier(sq, e)
		if t == None || t == Disadvantage || float64(dist2(sq.Cell, e.Cell)) > r*r ||
			float64(len(e.Members)) > outnumbered*float64(len(sq.Members)) {
			continue
		}
		if best == nil || cmp.Or(
			cmp.Compare(tierRank[t], tierRank[s.tier(sq, best)]),
			cmp.Compare(dist2(sq.Cell, e.Cell), dist2(sq.Cell, best.Cell)),
		) < 0 {
			best = e
		}
	}
	return best
}

// safety is where a squad falls back to: the nearest point its side holds,
// or else the nearest friendly squad, or else where it is.
func (ai *AI) safety(v View, sq *Squad) Cell {
	at := home(v)
	if len(at) == 0 {
		for _, o := range ai.own {
			if o != sq && !o.Building && ai.roles[o.ID] == noRole {
				at = append(at, o.Cell)
			}
		}
	}
	if len(at) == 0 {
		return sq.Cell
	}
	return slices.MinFunc(at, func(a, b Cell) int {
		return cmp.Or(cmp.Compare(dist2(sq.Cell, a), dist2(sq.Cell, b)), cmp.Compare(v.sim.Field.index(a), v.sim.Field.index(b)))
	})
}

// inContact is whether an enemy the side has seen lately is in or near the
// squad's Sight.
func (ai *AI) inContact(v View, sq *Squad) bool {
	r := sq.sight + 2
	for _, sg := range ai.sighted {
		if float64(dist2(sq.Cell, sg.cell)) <= r*r {
			return true
		}
	}
	return false
}

// waypoint is the middle of the block a scout should look at next: the one
// looked at least lately, leaning toward the attacker's edge and against a
// long walk, and well clear of the side's own points, which it can see.
func (ai *AI) waypoint(v View, sq *Squad, taken map[Cell]bool) (Cell, bool) {
	s := v.sim
	f := s.Field
	bw := (f.W + block - 1) / block
	best, bestScore, found := Cell{}, math.Inf(-1), false
	for b, at := range ai.looked {
		mid := Cell{min(b%bw*block+block/2, f.W-1), min(b/bw*block+block/2, f.H-1)}
		reachable := sq.air || s.costsFor(sq.class)[f.index(mid)] > 0 && s.reachFor(sq.class)[f.index(mid)]
		if taken[mid] || !reachable ||
			slices.ContainsFunc(s.Points, func(p Point) bool { return dist(p.Cell, mid) < block }) {
			continue
		}
		stale := min(float64(v.Tick()-at)/float64(v.sim.TPS()), staleCap)
		toward := float64(max(f.W, f.H)-s.depth(s.Edge, mid)) / float64(max(f.W, f.H)) // 1 at the attacker's edge
		if v.Side == Attacker {
			toward = 1 - toward // its scouts look for the Command Post, on the defender's side
		}
		score := stale + 20*toward - dist(sq.Cell, mid)/max(sq.speed, 0.1)/2
		if score > bestScore { // ties keep the lower block
			best, bestScore, found = mid, score, true
		}
	}
	return best, found
}

// state reads a squad's facts now.
// arrival is how near its cell a squad must be to have reached g: a point
// or pad is reached only within the capture radius, where it counts.
func (s *Sim) arrival(g goal) float64 {
	if g.kind == scout || g.kind == patrol || g.kind == fallback || g.target != 0 {
		return closeEnough
	}
	return s.rules.CaptureRadius
}

func (ai *AI) state(v View, sq *Squad, g goal) facts {
	s := v.sim
	var f facts
	if dist(sq.Cell, g.cell) <= s.arrival(g) {
		f |= atGoal
	}
	if t := s.squad(g.target); t != nil && s.canHit(sq, t) {
		f |= inRange
		if dist(sq.Cell, t.Cell) > ai.standoff(s, sq, t) {
			f |= atStandoff
		}
	}
	if s.coverAt(sq.Cell) < 0 && !sq.air {
		f |= inCover
	}
	for _, o := range ai.own {
		if o != sq && !o.Building && dist(o.Cell, sq.Cell) <= nearRadius {
			f |= nearFriendly
			break
		}
	}
	return f
}

func (s *Sim) coverAt(c Cell) int {
	return int(s.content.Terrains[s.Field.Terrains[s.Field.Terrain[s.Field.index(c)]]].Cover)
}

// want is the facts a goal asks for. Holding a point wants cover if the
// faction cares for it and there's some by the point; going after a target
// wants friends near when the squad is down to half strength.
func (ai *AI) want(v View, sq *Squad, g goal) facts {
	w := ai.weightsOf(sq)
	switch g.kind {
	case kill, raid, assault:
		want := inRange
		if t := v.sim.squad(g.target); t != nil && ai.standoff(v.sim, sq, t) > 0 {
			want |= atStandoff // it kites this one
		}
		if len(sq.Members)*2 < sq.Start && w.Caution >= 1 {
			return want | nearFriendly
		}
		return want
	case defend:
		if w.Cover > 0 && !sq.air {
			if _, ok := v.sim.coverNear(sq, g.cell, v.sim.rules.CaptureRadius); ok {
				return atGoal | inCover
			}
		}
	}
	return atGoal
}

// replan finds the cheapest steps from the squad's facts now to its goal's:
// a search over the few states its facts make, at most 4 steps deep. Ties
// go to the action declared first.
func (ai *AI) replan(v View, sq *Squad, p *plan) {
	start, want := ai.state(v, sq, p.goal), ai.want(v, sq, p.goal)
	w := ai.weightsOf(sq)
	speed := max(sq.speed, 0.1)
	travel := func(to Cell) float64 { return dist(sq.Cell, to) / speed }
	type node struct {
		f     facts
		cost  float64
		steps []action
	}
	open := []node{{f: start}}
	best := map[facts]float64{start: 0}
	var found *node
	for len(open) > 0 {
		slices.SortStableFunc(open, func(a, b node) int { return cmp.Compare(a.cost, b.cost) })
		n := open[0]
		open = open[1:]
		if n.f&want == want {
			found = &n
			break
		}
		if len(n.steps) == 4 {
			continue
		}
		for _, a := range []action{goTo, approach, takeCover, regroup, keepDistance} {
			f, cost, ok := n.f, 0.0, true
			switch a {
			case goTo:
				f, cost = (f|atGoal)&^inCover, travel(p.goal.cell)
			case approach:
				ok = p.goal.target != 0
				f, cost = (f|inRange)&^inCover, max(0, dist(sq.Cell, p.goal.cell)-sq.reach)/speed
			case takeCover:
				_, ok = v.sim.coverNear(sq, sq.Cell, nearRadius)
				f, cost = f|inCover, 2/max(w.Cover, 0.1)
			case regroup:
				f, cost = (f|nearFriendly)&^(inCover|atGoal), 3/max(w.Caution, 0.1)
			case keepDistance:
				t := v.sim.squad(p.goal.target)
				ok = t != nil && ai.standoff(v.sim, sq, t) > 0
				f, cost = (f|inRange|atStandoff)&^inCover, 1+max(0, dist(sq.Cell, p.goal.cell)-sq.reach)/speed
			}
			if !ok || f == n.f {
				continue
			}
			c := n.cost + cost
			if old, seen := best[f]; seen && old <= c {
				continue
			}
			best[f] = c
			open = append(open, node{f: f, cost: c, steps: append(slices.Clone(n.steps), a)})
		}
	}
	steps := []action{}
	if found != nil {
		steps = found.steps
	}
	// The same next step keeps where it was sent: re-sending costs a path.
	if len(steps) == 0 || len(p.steps) == 0 || steps[0] != p.steps[0] {
		p.sent = false
	}
	p.steps, p.members = steps, len(sq.Members)
}

// execute carries out a squad's plan: it drops steps whose effect already
// holds, then sends the squad where the next one needs it. With nothing
// left to do it stops and fires at what's in range.
func (ai *AI) execute(v View, sq *Squad, p *plan) []Order {
	now := ai.state(v, sq, p.goal)
	effect := map[action]facts{goTo: atGoal, approach: inRange, takeCover: inCover, regroup: nearFriendly, keepDistance: atStandoff}
	for len(p.steps) > 0 && now&effect[p.steps[0]] != 0 {
		p.steps, p.sent = p.steps[1:], false
	}
	if len(p.steps) == 0 {
		if len(sq.path) > 0 {
			return []Order{{Kind: Hold, Squad: sq.ID}}
		}
		return nil
	}
	// On its way: look again only on its slot each second, as each new
	// destination costs a path.
	if p.sent && len(sq.path) > 0 && (v.Tick()+sq.ID)%v.sim.TPS() != 0 {
		return nil
	}
	to, ok := ai.cellFor(v, sq, p)
	// Stopped short (a crowd round the cell halts a move within closeEnough):
	// sent again unless that's near enough for the goal.
	near := min(closeEnough, v.sim.arrival(p.goal))
	if !ok || (p.sent && dist(p.moveTo, to) <= 2 && (len(sq.path) > 0 || dist(sq.Cell, to) <= near)) {
		return nil
	}
	p.moveTo, p.sent = to, true
	return []Order{{Kind: Move, Squad: sq.ID, Cell: to}}
}

// cellFor is where a squad's next step sends it.
func (ai *AI) cellFor(v View, sq *Squad, p *plan) (Cell, bool) {
	s := v.sim
	switch p.steps[0] {
	case approach:
		return s.firingPosition(sq, p.goal.cell, ai.weightsOf(sq).Cover, 0)
	case keepDistance:
		standoff := 0.0
		if t := s.squad(p.goal.target); t != nil {
			standoff = ai.standoff(s, sq, t)
		}
		return s.firingPosition(sq, p.goal.cell, ai.weightsOf(sq).Cover, standoff)
	case takeCover:
		return s.coverNear(sq, sq.Cell, nearRadius)
	case regroup:
		var near []Cell
		for _, o := range ai.own {
			if o != sq && !o.Building {
				near = append(near, o.Cell)
			}
		}
		if len(near) == 0 {
			return Cell{}, false
		}
		return slices.MinFunc(near, func(a, b Cell) int {
			return cmp.Or(cmp.Compare(dist2(sq.Cell, a), dist2(sq.Cell, b)), cmp.Compare(s.Field.index(a), s.Field.index(b)))
		}), true
	}
	return p.goal.cell, true
}

// standable is whether sq could stop on c: in bounds, its ground, and free.
func (s *Sim) standable(sq *Squad, c Cell) bool {
	f := s.Field
	if c.X < 0 || c.Y < 0 || c.X >= f.W || c.Y >= f.H {
		return false
	}
	i := f.index(c)
	if s.costsFor(sq.class)[i] == 0 || (!sq.air && !s.reachFor(sq.class)[i]) {
		return false
	}
	id := s.layer(sq)[i]
	return id == 0 || id == sq.ID
}

// coverNear is the covered cell within radius of around that's nearest the
// squad, if any.
func (s *Sim) coverNear(sq *Squad, around Cell, radius float64) (Cell, bool) {
	best, found := Cell{}, false
	r := int(radius)
	for y := around.Y - r; y <= around.Y+r; y++ {
		for x := around.X - r; x <= around.X+r; x++ {
			c := Cell{x, y}
			if dist(c, around) > radius || !s.standable(sq, c) || s.coverAt(c) >= 0 {
				continue
			}
			if !found || dist2(sq.Cell, c) < dist2(sq.Cell, best) {
				best, found = c, true
			}
		}
	}
	return best, found
}

// firingPosition is a cell in range of target, with a clear line to it, that the squad can stand on,
// trading the walk there against high ground and cover by the cover weight.
// With a standoff, a cell further than that from the target comes first, if
// there is one: room to back off from one it kites.
func (s *Sim) firingPosition(sq *Squad, target Cell, cover, standoff float64) (Cell, bool) {
	type pick struct {
		c     Cell
		score float64
		found bool
	}
	anywhere, past := pick{score: math.Inf(1)}, pick{score: math.Inf(1)} // past: beyond the standoff
	hang := s.does(sq, cs.UnitBehaviorsElemHangBack)
	r := int(sq.reach)
	for y := target.Y - r; y <= target.Y+r; y++ {
		for x := target.X - r; x <= target.X+r; x++ {
			c := Cell{x, y}
			d := dist(c, target)
			// shortcut: a ground shooter wants a clear line even to an aircraft,
			// which needs none; fine while a firing position is mostly for ground targets.
			if d > sq.reach || d < sq.minRange || !s.standable(sq, c) || !sq.air && !s.clearLine(c, target) {
				continue
			}
			score := dist(sq.Cell, c)
			if hang {
				score += 2 * (sq.reach - d) // from its full range
			}
			if !sq.air {
				score -= cover * (2*float64(s.height(c)-s.height(target)) - float64(s.coverAt(c)))
			}
			if score < anywhere.score {
				anywhere = pick{c, score, true}
			}
			if standoff > 0 && d > standoff && score < past.score {
				past = pick{c, score, true}
			}
		}
	}
	if past.found {
		return past.c, true
	}
	return anywhere.c, anywhere.found
}

// standoff is how far from e, in cells, sq should fire from: beyond e's
// reach, against an armed enemy that can hurt it and that it outranges and
// outruns, so it can fire and back off as e closes. A hangBack unit with a
// minRange always keeps off: past that, and past e's reach while it can
// still hit e. 0: it doesn't kite e.
func (s *Sim) standoff(sq, e *Squad) float64 {
	if sq.minRange > 0 && s.does(sq, cs.UnitBehaviorsElemHangBack) {
		return max(sq.minRange+1, min(e.reach, sq.reach-1)) // never nearer than its minRange; past e's reach if it can
	}
	if e.Armed && e.speed > 0 && sq.speed > e.speed && sq.reach > e.reach && s.tier(e, sq) != None {
		return e.reach
	}
	return 0
}

// pullback has a squad down to pullbackShare of its members back off to its
// nearest friendly squad for pullbackSeconds, once, then rejoin. It reports
// whether the squad is pulling back.
func (ai *AI) pullback(v View, sq *Squad) ([]Order, bool) {
	if ai.weights.Limits.NoBehaviors {
		return nil, false
	}
	if until, done := ai.pulled[sq.ID]; done {
		return nil, v.Tick() < until
	}
	if float64(len(sq.Members)) >= pullbackShare*float64(sq.Start) {
		return nil, false
	}
	var near *Squad
	for _, o := range ai.own {
		if o != sq && o.alive() && !o.Building && (near == nil || dist2(sq.Cell, o.Cell) < dist2(sq.Cell, near.Cell)) {
			near = o
		}
	}
	if near == nil {
		ai.pulled[sq.ID] = v.Tick() // no one to pull back to: it fights on
		return nil, false
	}
	ai.pulled[sq.ID] = v.Tick() + pullbackSeconds*v.sim.TPS()
	if p := ai.plans[sq.ID]; p != nil {
		p.steps, p.sent, p.engaged = nil, false, 0 // its plan starts afresh after
	}
	return []Order{{Kind: Move, Squad: sq.ID, Cell: near.Cell}}, true
}

// holdOut is whether a defender falls back to its Command Post: the fighting
// has started, it isn't Raided (a raider is after the buildings), it holds
// none of the Control Points, and the enemy it has seen lately has twice its
// members. It stays holdOutSeconds past the last such sighting: huddled at
// the Command Post it loses sight of an army waiting on the points, and would
// walk straight back out into it. But not for good: holding no zone it loses
// at the time cap (#115), so once the enemy has gone quiet it comes out.
func (ai *AI) holdOut(v View, own []*Squad) bool {
	s := v.sim
	if v.Side != Defender || s.setup() || s.Raid {
		return false
	}
	if slices.ContainsFunc(s.Points, func(p Point) bool { return p.Owner == Defender }) {
		ai.holdTill = 0
		return false
	}
	if cp := s.commandPost(); cp == nil || !cp.alive() {
		return false
	}
	mine, theirs := 0, 0
	for _, sq := range own {
		if !sq.Building {
			mine += len(sq.Members)
		}
	}
	for _, sg := range ai.sighted {
		theirs += sg.members
	}
	if theirs >= 2*mine {
		ai.holdTill = v.Tick() + holdOutSeconds*s.TPS()
	}
	return v.Tick() < ai.holdTill
}

// does is whether a squad has a behaviour that this AI plays: an Easy one
// leaves seekCounter out.
func (ai *AI) does(s *Sim, sq *Squad, b cs.UnitBehaviorsElem) bool {
	return s.does(sq, b) && !(ai.weights.Limits.NoBehaviors && b == cs.UnitBehaviorsElemSeekCounter)
}

// standoff is Sim.standoff, but an AI without tactics doesn't kite: only a
// hangBack unit keeps off.
func (ai *AI) standoff(s *Sim, sq, e *Squad) float64 {
	if ai.weights.Limits.NoTactics && !s.does(sq, cs.UnitBehaviorsElemHangBack) {
		return 0
	}
	return s.standoff(sq, e)
}

// replanTicks is how often the Commander hands out goals, in ticks.
func (ai *AI) replanTicks(v View) int {
	if r := ai.weights.Limits.Replan; r > 0 {
		return max(1, v.sim.ticks(r))
	}
	return v.sim.TPS()
}

// noticed is the enemies in view that have been for the AI's reaction time.
func (ai *AI) noticed(v View, enemies []*Squad) []*Squad {
	react := v.sim.ticks(ai.weights.Limits.React)
	seen := map[int]bool{}
	var out []*Squad
	for _, e := range enemies {
		seen[e.ID] = true
		at, ok := ai.inView[e.ID]
		if !ok {
			at = v.Tick()
			ai.inView[e.ID] = at
		}
		if v.Tick()-at >= react {
			out = append(out, e)
		}
	}
	for id := range ai.inView {
		if !seen[id] {
			delete(ai.inView, id) // out of view: noticed afresh next time
		}
	}
	return out
}

const (
	// minContrast is how many times the strength at a Task Force's goal the
	// squads free to go must be able to bring for it to go there at all;
	// margin is what it gathers for. failContrast is added to both for each
	// time a force on that goal had to regroup in the last failSeconds.
	// Empire at War's land AI defaults: 1.1, 1.5 and 0.1.
	minContrast  = 1.1
	failContrast = 0.1
	failSeconds  = 60
)

// foe is an enemy threatening a goal, and its strength.
type foe struct {
	sq    *Squad
	power float64
}

func strengthOf(foes []foe) float64 {
	n := 0.0
	for _, f := range foes {
		n += f.power
	}
	return n
}

// power is a squad's strength with members left: its unit's Command Points
// each, so a vehicle counts for more than a soldier; 1 each with none.
func (s *Sim) power(sq *Squad, members int) float64 {
	if u, ok := s.content.Units[sq.Unit]; ok && u.CommandPoints > 0 {
		return float64(members * u.CommandPoints)
	}
	return float64(members)
}

// against is a squad's strength against foes: its power, times its tier
// against each (tierFit, a Normal 1), averaged by their strength.
func (s *Sim) against(sq *Squad, foes []foe) float64 {
	p := s.power(sq, len(sq.Members))
	total := strengthOf(foes)
	if total == 0 {
		return p
	}
	fit := 0.0
	for _, f := range foes {
		fit += tierFit[s.tier(sq, f.sq)] * f.power
	}
	return p * fit / total
}

// failures is how many times a Task Force on g regrouped in the last failSeconds.
func (ai *AI) failures(v View, g goal) int {
	k := keyOf(g, 0)
	ticks := slices.DeleteFunc(ai.failed[k], func(t int) bool { return v.Tick()-t > failSeconds*v.sim.TPS() })
	ai.failed[k] = ticks
	return len(ticks)
}

// couldWin is whether the squads free to go could beat foes at g: their
// strength against them, by the counter table, at least minContrast times
// theirs, and failContrast more for each time it failed there lately.
func (ai *AI) couldWin(v View, own []*Squad, busy map[int]bool, g goal, foes []foe) bool {
	s := v.sim
	could := 0.0
	for _, sq := range own {
		if sq.speed > 0 && !sq.retreating && !busy[sq.ID] {
			could += s.against(sq, foes)
		}
	}
	return could >= (minContrast+failContrast*float64(ai.failures(v, g)))*strengthOf(foes)
}
