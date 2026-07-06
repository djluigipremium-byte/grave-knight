// Headless smoke test for Grave Knight: stubs the DOM, loads script.js,
// drives the game loop, and asserts core systems behave.
"use strict";
const fs = require("fs");
const path = require("path");

// ---------------------------------------------------------------------------
// DOM stubs
// ---------------------------------------------------------------------------
function makeClassList() {
  const set = new Set();
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    toggle: (c, force) => { const on = force === undefined ? !set.has(c) : force; on ? set.add(c) : set.delete(c); return on; },
    contains: (c) => set.has(c)
  };
}

function makeCtx() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(target, prop) {
      if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => gradient;
      if (prop === "measureText") return () => ({ width: 10 });
      if (prop === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; }
  });
}

function makeElement(tag = "div") {
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    textContent: "",
    hidden: false,
    dataset: {},
    style: {},
    width: 960,
    height: 540,
    offsetWidth: 960,
    classList: makeClassList(),
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { el.children.push(c); return c; },
    focus() {}, blur() {},
    setPointerCapture() {}, releasePointerCapture() {},
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 960, height: 540 }),
    getContext: () => makeCtx(),
    querySelectorAll: () => [],
    requestFullscreen: () => Promise.resolve()
  };
  return el;
}

const elements = new Map();
function elementById(id) {
  if (!elements.has(id)) elements.set(id, makeElement(id === "gameCanvas" ? "canvas" : "div"));
  return elements.get(id);
}

const rafQueue = [];
const storage = new Map();

const windowStub = {
  addEventListener() {}, removeEventListener() {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  location: { search: "", reload() {} },
  devicePixelRatio: 2,
  innerWidth: 1280, innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
  requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; }
};
windowStub.window = windowStub;

const documentStub = {
  getElementById: elementById,
  createElement: (tag) => makeElement(tag),
  querySelectorAll: () => [],
  querySelector: () => null,
  addEventListener() {}, removeEventListener() {},
  documentElement: makeElement("html"),
  fullscreenEnabled: false,
  body: makeElement("body"),
  hidden: false
};

const sandbox = {
  window: windowStub,
  document: documentStub,
  navigator: { userAgent: "smoke-test", maxTouchPoints: 0 },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  },
  performance,
  requestAnimationFrame: windowStub.requestAnimationFrame,
  setTimeout, clearTimeout, setInterval, clearInterval,
  console, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise,
  URLSearchParams,
  screen: { width: 1280, height: 800, orientation: { type: "landscape-primary", addEventListener() {} } }
};
windowStub.localStorage = sandbox.localStorage;
windowStub.navigator = sandbox.navigator;
windowStub.screen = sandbox.screen;
windowStub.document = documentStub;

const vm = require("vm");
const code = fs.readFileSync(path.join(__dirname, "..", "script.js"), "utf8");
const context = vm.createContext(sandbox);
// Let bare identifier references (canvas etc.) resolve; run script, expose its
// top-level consts by appending an export hook.
const exportHook = `
;globalThis.__game = { game, player, enemies, spawnEnemy, loadLevel, LEVEL_DEFINITIONS,
  COMBAT_DIFFICULTY_PROFILES, getLevelDifficulty, activateCheckpoint, damagePlayer, hitEnemy,
  update, render, MAX_PLAYER_LIVES, input, ELITE_TUNING, startFromTitle, QUALITY,
  startBossEncounter, BOSS_PROFILES, finishCampaignBossIntroOnce,
  currentAct, ACT_ATMOSPHERE, particles, completionList, endOverlay, RIVAL_DIALOGUE,
  chooseBossAttack, beginBossTeleport, chooseTeleportDestination, BOSS_TELEPORT,
  BOSS_AGGRESSION, bossNextAttackCooldown, RivalSpeech, currentArchetype,
  ENCOUNTER_ARCHETYPES, RANGED_DIFFICULTY_PROFILES, UNTARGETABLE_ENEMY_STATES,
  DIALOGUE_SAFETY };`;
try {
  vm.runInContext(code + exportHook, context, { filename: "script.js" });
} catch (error) {
  console.error("LOAD FAILURE:", error.message);
  console.error(error.stack.split("\n").slice(0, 6).join("\n"));
  process.exit(1);
}

const g = sandbox.__game;
let failures = 0;
function check(label, condition) {
  if (condition) console.log("  PASS", label);
  else { failures += 1; console.log("  FAIL", label); }
}

// Drive frames manually.
function runFrames(count, dtMs = 16.7) {
  for (let i = 0; i < count; i++) {
    const cb = rafQueue.shift();
    if (!cb) break;
    cb(performance.now() + i * dtMs);
  }
}

console.log("-- startup --");
check("game object exists", Boolean(g.game));
check("mode is running or title", ["running", "title"].includes(g.game.mode));
check("player has full lives", g.player.lives === g.MAX_PLAYER_LIVES);
runFrames(120);
console.log("-- after 120 frames on level 1 --");
check("no crash after 120 frames", true);
check("game time advanced", g.game.time > 0 || g.game.mode === "title");

console.log("-- title screen flow --");
check("boots into title mode", g.game.mode === "title");
check("QUALITY tuned for desktop stub", g.QUALITY.particleBudget === 72);
g.startFromTitle(0);
check("startFromTitle enters running mode", g.game.mode === "running");
runFrames(60);
check("game time advances after title start", g.game.time > 0);

console.log("-- difficulty scaling --");
const d0 = g.getLevelDifficulty(0);
const d14 = g.getLevelDifficulty(14);
check("level 0 health scale is 1", d0.enemyHealthScale === 1);
check("level 14 health scale > 1.5", d14.enemyHealthScale >= 1.5);
check("level 0 elite chance is 0", d0.eliteChance === 0);
check("level 14 elite chance > 0", d14.eliteChance > 0);

console.log("-- late-level enemy stats --");
g.loadLevel(13, { score: 0, resetReason: "smoke" });
g.game.mode = "running";
const before = g.enemies.length;
g.spawnEnemy("bone", g.player.x + 400);
const spawned = g.enemies[g.enemies.length - 1];
check("enemy spawned on level 14", g.enemies.length === before + 1);
check("bone health scaled up (>3)", spawned.maxHealth > 3);
check("bone speed scaled up (>76)", spawned.speed > 76);

console.log("-- elite spawning statistics --");
let elites = 0;
for (let i = 0; i < 60; i++) {
  g.enemies.length = 0;
  g.game.levelTime = i * 1.37;
  g.spawnEnemy("bone", g.player.x + 400);
  if (g.enemies[0] && g.enemies[0].elite) elites += 1;
}
check(`elites appear on level 14 (${elites}/60)`, elites > 3);
check("elite has boosted health", (() => {
  g.enemies.length = 0;
  for (let i = 0; i < 200; i++) {
    g.game.levelTime = i * 1.37;
    g.spawnEnemy("bone", g.player.x + 400);
    const e = g.enemies[g.enemies.length - 1];
    if (e && e.elite) return e.maxHealth > 3 * 1.6 * 1.8;
    g.enemies.length = 0;
  }
  return false;
})());

console.log("-- checkpoint heal --");
g.loadLevel(2, { score: 0, resetReason: "smoke" });
g.game.mode = "running";
g.player.lives = 1;
g.player.x = 99999; // past checkpoint
g.player.x = g.LEVEL_DEFINITIONS[2].checkpoint.x + 10;
// updateCheckpoint runs inside update loop; call activateCheckpoint directly
g.activateCheckpoint(g.LEVEL_DEFINITIONS[2].checkpoint.id);
check("checkpoint restored a life", g.player.lives === 2);

console.log("-- combat still works --");
g.enemies.length = 0;
g.spawnEnemy("dead", g.player.x + 60);
const target = g.enemies[g.enemies.length - 1];
target.state = "active";
const healthBefore = target.health;
g.hitEnemy(target, 1, 1, false);
check("hitEnemy reduces health", target.health < healthBefore);

console.log("-- act atmosphere --");
check("level 0 is Act I", g.currentAct(0).title === "ACT I");
check("level 5 is Act II", g.currentAct(5).title === "ACT II");
check("level 13 is Act IV", g.currentAct(13).title === "ACT IV");
check("corruption escalates", g.currentAct(14).corruption > g.currentAct(0).corruption);
check("vignette escalates", g.currentAct(14).vignette > g.currentAct(0).vignette);
check("shakeScale present", typeof g.QUALITY.shakeScale === "number");

console.log("-- guaranteed elite past checkpoint --");
g.loadLevel(6, { score: 0, resetReason: "smoke elite guarantee" });
g.game.mode = "running";
check("elite flag reset on load", g.game.eliteSpawnedThisLevel === false);
const cpx = g.LEVEL_DEFINITIONS[6].checkpoint.x;
g.enemies.length = 0;
g.spawnEnemy("bone", cpx + 200);
const guaranteed = g.enemies[g.enemies.length - 1];
check("second-half spawn is forced elite", guaranteed && guaranteed.elite === true);
check("elite flag latched", g.game.eliteSpawnedThisLevel === true);

console.log("-- gash particle on hit --");
guaranteed.state = "active";
const gashBefore = g.particles.filter((p) => p.kind === "gash").length;
g.hitEnemy(guaranteed, 1, 1, false);
check("gash streak emitted", g.particles.filter((p) => p.kind === "gash").length > gashBefore);

console.log("-- transition render --");
g.game.mode = "transition";
g.game.transitionTarget = 7;
g.game.transitionTimer = 1;
try { g.render(); check("cinematic transition renders", true); }
catch (error) { check("cinematic transition renders: " + error.message, false); }
g.game.mode = "running";

console.log("-- boss encounter on level 6 --");
g.loadLevel(5, { score: 0, resetReason: "smoke boss" });
g.game.mode = "running";
const bossDef = g.LEVEL_DEFINITIONS[5];
g.player.x = bossDef.exitX;
g.game.spawnCursor = 9999;
g.startBossEncounter(bossDef.bossProfile);
check("boss intro started", g.game.bossEncounterState === "intro");
g.finishCampaignBossIntroOnce("smoke", true);
check("boss fight active", g.game.bossEncounterState === "active");
const boss = g.enemies.find((e) => e.type === "campaignBoss");
check("campaign boss exists", Boolean(boss));
if (boss) {
  runFrames(120);
  // Drive to phase 2
  boss.health = boss.maxHealth * 0.4;
  runFrames(30);
  check("boss reached phase 2", boss.phase === 2);
  // Drive to low health (dialogue trigger)
  boss.health = boss.maxHealth * 0.2;
  runFrames(30);
  check("low-health line marked spoken", boss.lowHealthSpoken === true);
  // Kill boss
  const livesBefore = g.player.lives;
  g.hitEnemy(boss, 999, 1, false);
  check("boss died", boss.dead === true);
  runFrames(400);
  check("level completed after boss defeat", g.game.mode === "levelComplete" || g.game.mode === "transition" || g.game.nextLevelReady);
  check("completion healed a life (or already max)", g.player.lives >= Math.min(g.MAX_PLAYER_LIVES, livesBefore));
  check("completion stats populated", g.completionList.children.length === 3);
}
check("boss lowHealth lines exist", g.RIVAL_DIALOGUE.todor.lowHealth.length > 0 && g.RIVAL_DIALOGUE.velko.lowHealth.length > 0);

console.log("-- level 14 vs 15 difficulty ordering --");
const d13 = g.getLevelDifficulty(13);
const d14b = g.getLevelDifficulty(14);
check("finale pressure exceeds gauntlet", d14b.encounterPressure > d13.encounterPressure);
check("finale health scale exceeds gauntlet", d14b.enemyHealthScale > d13.enemyHealthScale);
check("finale elite chance exceeds gauntlet", d14b.eliteChance > d13.eliteChance);
const r13 = g.RANGED_DIFFICULTY_PROFILES.find((p) => p.firstLevel === 13 && p.lastLevel === 13);
const r14 = g.RANGED_DIFFICULTY_PROFILES.find((p) => p.firstLevel === 14);
check("finale ranged cadence is faster", Boolean(r14 && r13 && r14.wraithCooldown[0] < r13.wraithCooldown[0]));
check("finale archetype outpressures gauntlet",
  (g.ENCOUNTER_ARCHETYPES.finale.pressureScale || 1) > (g.ENCOUNTER_ARCHETYPES.gauntlet.pressureScale || 1));
check("elite hunt allows two elites", g.ENCOUNTER_ARCHETYPES.eliteHunt.eliteMaxAlive === 2);

console.log("-- boss attack anti-repeat --");
const fakeBoss = { attackHistory: [], profileId: "velkoObservatory", bossId: "velko" };
const obsProfile = g.BOSS_PROFILES.velkoObservatory;
let consecutiveRepeat = false;
let previousAttack = null;
for (let i = 0; i < 40; i++) {
  const attack = g.chooseBossAttack(fakeBoss, obsProfile, 100 + (i % 3) * 150);
  if (attack === previousAttack) consecutiveRepeat = true;
  previousAttack = attack;
}
check("no major attack repeats twice in a row (40 picks)", !consecutiveRepeat);

console.log("-- boss teleport safety --");
g.loadLevel(10, { score: 0, resetReason: "smoke teleport" });
g.game.mode = "running";
const tpDef = g.LEVEL_DEFINITIONS[10];
g.player.x = tpDef.exitX;
g.game.spawnCursor = 9999;
g.startBossEncounter(tpDef.bossProfile);
g.finishCampaignBossIntroOnce("smoke", true);
const tpBoss = g.enemies.find((e) => e.type === "campaignBoss");
check("teleport boss active", Boolean(tpBoss) && g.game.bossEncounterState === "active");
if (tpBoss) {
  g.beginBossTeleport(tpBoss, g.BOSS_PROFILES[tpDef.bossProfile]);
  check("teleport starts in teleportOut", tpBoss.state === "teleportOut");
  check("teleport cooldown armed", tpBoss.teleportCooldown > 0);
  check("warping boss is untargetable", g.UNTARGETABLE_ENEMY_STATES.has(tpBoss.state));
  runFrames(90); // ride out both teleport stages
  check("boss re-materialized", !g.UNTARGETABLE_ENEMY_STATES.has(tpBoss.state));
  const gap = Math.abs(tpBoss.x + tpBoss.w / 2 - (g.player.x + g.player.w / 2));
  check(`arrival respects safe distance (${Math.round(gap)}px)`, gap >= g.BOSS_TELEPORT.safeDistanceMin - 1);
  let safeAll = true;
  for (let i = 0; i < 60; i++) {
    const x = g.chooseTeleportDestination(tpBoss, g.BOSS_PROFILES[tpDef.bossProfile]);
    if (Math.abs(x + tpBoss.w / 2 - (g.player.x + g.player.w / 2)) < g.BOSS_TELEPORT.safeDistanceMin - 1) safeAll = false;
  }
  check("60 sampled destinations all respect safe distance", safeAll);

  console.log("-- dialogue danger gating --");
  g.RivalSpeech.cancel("test");
  g.game.time += 100;
  tpBoss.state = "chargeActive";
  check("taunt blocked during active charge", g.RivalSpeech.canSpeak("bundle", 1) === false);
  check("story line passes during active charge", g.RivalSpeech.canSpeak("phase2", 4) === true);
  tpBoss.state = "active";
  check("taunt allowed when boss is neutral", g.RivalSpeech.canSpeak("bundle", 1) === true);

  console.log("-- boss aggression scaling --");
  tpBoss.phase = 1;
  tpBoss.health = tpBoss.maxHealth;
  const calm = g.bossNextAttackCooldown(tpBoss);
  tpBoss.phase = 2;
  const aggressive = g.bossNextAttackCooldown(tpBoss);
  tpBoss.health = tpBoss.maxHealth * 0.1;
  const desperate = g.bossNextAttackCooldown(tpBoss);
  check("phase 2 attacks faster than phase 1", aggressive < calm);
  check("low health attacks faster than phase 2", desperate < aggressive);
}

console.log("-- player death path --");
g.loadLevel(2, { score: 0, resetReason: "smoke death" });
g.game.mode = "running";
g.player.lives = 1;
g.player.invulnerable = 0;
g.damagePlayer(g.player.x + 50, false);
check("player died", g.player.lives <= 0);
runFrames(120);
check("game over screen reached", g.game.mode === "gameover");
check("defeat styling applied", g.endOverlay.classList.contains("defeat"));

console.log("-- long soak: 600 frames with enemies --");
g.loadLevel(9, { score: 0, resetReason: "smoke soak" });
g.game.mode = "running";
g.game.mode = "running";
for (let i = 0; i < 5; i++) g.spawnEnemy("dead", g.player.x + 150 + i * 90);
try {
  runFrames(600);
  check("no crash in 600-frame soak", true);
} catch (error) {
  check("no crash in 600-frame soak: " + error.message, false);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
