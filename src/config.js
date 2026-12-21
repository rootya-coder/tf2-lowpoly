// Game tuning data: teams, classes, stock weapons and Engineer buildings.

export const TEAMS = {
  red: {
    key: 'red',
    num: 2,
    name: 'Красные',
    en: 'RED',
    short: 'RED',
    sign: 1,
    color: 0xb74c3f,
    css: '#c0503f',
    cssLight: '#ef7b6b',
    cssDark: '#7a2c26',
    rgb: '192, 80, 63',
  },
  blue: {
    key: 'blue',
    num: 3,
    name: 'Синие',
    en: 'BLU',
    short: 'BLU',
    sign: -1,
    color: 0x3c6fa6,
    css: '#3d74b0',
    cssLight: '#6ca2df',
    cssDark: '#24466d',
    rgb: '61, 116, 176',
  },
};

export const TEAM_KEYS = ['blue', 'red'];

export const GAME_MODES = {
  ctf: {
    key: 'ctf', name: 'Захват разведданных', short: 'CTF', mapId: 'twoforts', mapName: 'Два форта',
    announce: 'Захватите разведданные врага — до трёх захватов',
  },
  koth: {
    key: 'koth', name: 'Король горы', short: 'KOTH', mapId: 'koth', mapName: 'Перевал',
    announce: 'Удерживайте центральную точку — владеющая ею команда набирает очки',
  },
};
export const ENEMY_TEAM = { blue: 'red', red: 'blue' };

export const CLASS_ORDER = ['scout', 'soldier', 'pyro', 'demoman', 'heavy', 'engineer', 'medic', 'sniper', 'spy'];

export const CLASSES = {
  scout: {
    key: 'scout',
    name: 'Разведчик',
    en: 'Scout',
    role: 'Штурм',
    hp: 125,
    speed: 7.2,
    jump: 6.4,
    desc: 'Самый быстрый боец. Двойной прыжок и дробовик в упор.',
    tip: 'Пробел в воздухе — второй прыжок.',
    weapons: ['scattergun', 'pistol', 'bat'],
    accent: '#d7b13d',
    hud: 'doubleJump',
  },
  soldier: {
    key: 'soldier',
    name: 'Солдат',
    en: 'Soldier',
    role: 'Атака',
    hp: 200,
    speed: 5.05,
    jump: 6.4,
    desc: 'Ракетница с уроном по площади. Умеет ракетный прыжок.',
    tip: 'Прыжок + выстрел вниз — ракетный прыжок.',
    weapons: ['rocket', 'shotgun', 'shovel'],
    accent: '#b98b3e',
    hud: 'rocketJump',
  },
  pyro: {
    key: 'pyro',
    name: 'Поджигатель',
    en: 'Pyro',
    role: 'Атака',
    hp: 175,
    speed: 5.8,
    jump: 6.4,
    desc: 'Огнемёт, поджог и воздушный толчок. Страшен вблизи.',
    tip: 'ПКМ — воздушный толчок: тушит союзников и отталкивает врагов.',
    weapons: ['flame', 'shotgun', 'axe'],
    accent: '#c36b3e',
    hud: 'flame',
  },
  demoman: {
    key: 'demoman',
    name: 'Подрывник',
    en: 'Demoman',
    role: 'Оборона',
    hp: 175,
    speed: 5.35,
    jump: 6.4,
    desc: 'Гранаты и липучки. Взрывает всё, что подороже.',
    tip: 'ПКМ с липучками — детонация. Липучки дают липучковый прыжок.',
    weapons: ['grenade', 'sticky', 'bottle'],
    accent: '#9d7a4c',
    hud: 'stickies',
  },
  heavy: {
    key: 'heavy',
    name: 'Пулемётчик',
    en: 'Heavy',
    role: 'Оборона',
    hp: 300,
    speed: 4.55,
    jump: 6.4,
    desc: 'Толстый, медленный и с пулемётом. Настоящая стена.',
    tip: 'Зажми ЛКМ, чтобы раскрутить пулемёт.',
    weapons: ['minigun', 'shotgun', 'fists'],
    accent: '#a67c48',
    hud: 'spinup',
  },
  engineer: {
    key: 'engineer',
    name: 'Инженер',
    en: 'Engineer',
    role: 'Поддержка',
    hp: 125,
    speed: 5.65,
    jump: 6.4,
    desc: 'Строит турель, диспенсер и телепорт. Держит оборону.',
    tip: 'B — меню построек. Ключ чинит и улучшает (апгрейд 200 металла). Аммо-ящики и убийства дают металл.',
    weapons: ['shotgun', 'pistol', 'wrench'],
    accent: '#d49a3d',
    hud: 'metal',
  },
  medic: {
    key: 'medic',
    name: 'Медик',
    en: 'Medic',
    role: 'Поддержка',
    hp: 150,
    speed: 6.1,
    jump: 6.4,
    desc: 'Лечит союзников и копит Убер-заряд. Без него команда долго не живёт.',
    tip: 'ПКМ с лечебной пушкой — Убер-заряд, если шкала полна.',
    weapons: ['syringe', 'medigun', 'bonesaw'],
    accent: '#d7d7ce',
    hud: 'uber',
  },
  sniper: {
    key: 'sniper',
    name: 'Снайпер',
    en: 'Sniper',
    role: 'Поддержка',
    hp: 125,
    speed: 5.55,
    jump: 6.4,
    desc: 'Винтовка с оптикой. Заряженный выстрел в голову убивает.',
    tip: 'ПКМ — прицел. Чем дольше держишь, тем сильнее выстрел.',
    weapons: ['sniper', 'smg', 'kukri'],
    accent: '#b88b5a',
    hud: 'scope',
  },
  spy: {
    key: 'spy',
    name: 'Шпион',
    en: 'Spy',
    role: 'Разведка',
    hp: 125,
    speed: 6.05,
    jump: 6.4,
    desc: 'Маскировка, плащ, сапёр и нож в спину. Тихий кошмар инженера.',
    tip: 'ПКМ — плащ, B — маскировка, 2 — сапёр.',
    weapons: ['revolver', 'sapper', 'knife'],
    accent: '#a79168',
    hud: 'cloak',
  },
};

export const DEFAULT_RESERVE = {
  scattergun: 32,
  pistol: 36,
  rocket: 20,
  shotgun: 32,
  grenade: 16,
  sticky: 24,
  minigun: 0,
  syringe: 150,
  sniper: 24,
  smg: 75,
  revolver: 24,
};

/**
 * Damage is HP per pellet unless noted. All numbers are deliberately tuned for
 * an arcade match rather than being a 1:1 copy of Valve's spreadsheet.
 */
export const WEAPONS = {
  scattergun: {
    name: 'Обрез', en: 'Scattergun', type: 'hitscan', damage: 7, pellets: 10, spread: 7,
    fireDelay: 0.625, mag: 6, reserve: 32, reload: 1.5, range: 40, falloffStart: 8, falloffEnd: 22,
    falloffMin: 0.18, sound: 'shotgun', tracer: 'pellet', crit: true,
  },
  pistol: {
    name: 'Пистолет', en: 'Pistol', type: 'hitscan', damage: 15, pellets: 1, spread: 1.1,
    fireDelay: 0.17, mag: 12, reserve: 36, reload: 1.1, range: 55, falloffStart: 14, falloffEnd: 34,
    falloffMin: 0.5, sound: 'pistol', tracer: 'bullet', crit: true,
  },
  bat: { name: 'Бита', en: 'Bat', type: 'melee', damage: 35, fireDelay: 0.5, range: 2.1, sound: 'melee', crit: true },
  rocket: {
    name: 'Ракетница', en: 'Rocket Launcher', type: 'projectile', projectile: 'rocket', damage: 100,
    splashDamage: 45, splashRadius: 3.4, fireDelay: 0.8, mag: 4, reserve: 20, reload: 1.15, speed: 32,
    gravity: 0, selfFactor: 0.3, sound: 'rocket', crit: true,
  },
  shotgun: {
    name: 'Дробовик', en: 'Shotgun', type: 'hitscan', damage: 6, pellets: 10, spread: 6,
    fireDelay: 0.625, mag: 6, reserve: 32, reload: 1.5, range: 35, falloffStart: 8, falloffEnd: 22,
    falloffMin: 0.18, sound: 'shotgun', tracer: 'pellet', crit: true,
  },
  shovel: { name: 'Лопата', en: 'Shovel', type: 'melee', damage: 65, fireDelay: 0.8, range: 2.2, sound: 'melee', crit: true },
  flame: {
    name: 'Огнемёт', en: 'Flamethrower', type: 'flame', dps: 110, fireDelay: 0.05, maxAmmo: 200,
    fuelPerSec: 12, range: 7, cone: 0.44, afterburn: { dps: 4, duration: 4 }, sound: 'flame', crit: true,
  },
  axe: { name: 'Топор', en: 'Fire Axe', type: 'melee', damage: 65, fireDelay: 0.8, range: 2.2, sound: 'melee', crit: true },
  grenade: {
    name: 'Гранатомёт', en: 'Grenade Launcher', type: 'projectile', projectile: 'grenade', damage: 90,
    splashDamage: 45, splashRadius: 3.4, fireDelay: 0.6, mag: 4, reserve: 16, reload: 1.5, speed: 26,
    gravity: 14, fuse: 2.2, bounce: 0.35, selfFactor: 0.35, sound: 'grenade', crit: true,
  },
  sticky: {
    name: 'Липучки', en: 'Stickybomb Launcher', type: 'projectile', projectile: 'sticky', damage: 100,
    splashRadius: 3.8, fireDelay: 0.6, mag: 8, reserve: 24, reload: 0.7, speed: 24, gravity: 14,
    armTime: 0.8, selfFactor: 0.35, sound: 'sticky', crit: true,
  },
  bottle: { name: 'Бутылка', en: 'Bottle', type: 'melee', damage: 65, fireDelay: 0.8, range: 2.2, sound: 'melee', crit: true },
  minigun: {
    name: 'Пулемёт', en: 'Minigun', type: 'minigun', damage: 8, fireDelay: 0.1, spread: 2.6,
    spinUp: 0.75, maxAmmo: 200, range: 55, falloffStart: 18, falloffEnd: 45, falloffMin: 0.4,
    sound: 'minigun', tracer: 'bullet', crit: true,
  },
  fists: { name: 'Кулаки', en: 'Fists', type: 'melee', damage: 65, fireDelay: 0.8, range: 1.9, sound: 'melee', crit: true },
  syringe: {
    name: 'Шприцемёт', en: 'Syringe Gun', type: 'projectile', projectile: 'syringe', damage: 10,
    fireDelay: 0.105, mag: 40, reserve: 150, reload: 1.4, speed: 32, gravity: 8, sound: 'syringe', crit: true,
  },
  medigun: {
    name: 'Лечебная пушка', en: 'Medi Gun', type: 'beam', healRate: 24, uberRate: 2.6, range: 14,
    cone: 0.2, fireDelay: 0.05, sound: 'medigun', crit: false,
  },
  bonesaw: { name: 'Костоправ', en: 'Bonesaw', type: 'melee', damage: 65, fireDelay: 0.8, range: 2.2, sound: 'melee', crit: true },
  sniper: {
    name: 'Снайперская винтовка', en: 'Sniper Rifle', type: 'sniper', damage: 45, maxDamage: 120,
    chargeTime: 2.2, headMult: 3, fireDelay: 1.5, mag: 1, reserve: 24, reload: 1.45, range: 140,
    zoomFov: 26, scopedSpeed: 0.55, crit: true,
  },
  smg: {
    name: 'ПП', en: 'SMG', type: 'hitscan', damage: 8, pellets: 1, spread: 2.2, fireDelay: 0.1,
    mag: 25, reserve: 75, reload: 1.2, range: 45, falloffStart: 15, falloffEnd: 35, falloffMin: 0.55,
    sound: 'smg', tracer: 'bullet', crit: true,
  },
  kukri: { name: 'Кукри', en: 'Kukri', type: 'melee', damage: 65, fireDelay: 0.8, range: 2.2, sound: 'melee', crit: true },
  revolver: {
    name: 'Револьвер', en: 'Revolver', type: 'hitscan', damage: 40, pellets: 1, spread: 0.45, fireDelay: 0.5,
    mag: 6, reserve: 24, reload: 1.2, range: 70, falloffStart: 20, falloffEnd: 45, falloffMin: 0.5,
    sound: 'revolver', tracer: 'bullet', crit: true,
  },
  sapper: { name: 'Сапёр', en: 'Sapper', type: 'sapper', fireDelay: 0.8, range: 3.2, damagePerSec: 25, sound: 'sapper', crit: false },
  knife: { name: 'Нож', en: 'Knife', type: 'melee', damage: 40, fireDelay: 0.75, range: 2.1, backstab: true, sound: 'knife', crit: false },
  wrench: { name: 'Гаечный ключ', en: 'Wrench', type: 'melee', damage: 65, fireDelay: 0.8, range: 2.2, build: true, sound: 'melee', crit: true },
};

export const WEAPON_SLOTS = ['Основное', 'Дополнительное', 'Ближний бой'];

// Stock Team Fortress 2 building economy: Sentry Gun 130, Dispenser 100,
// Teleporter entrance/exit 50 each; every upgrade step (1→2 and 2→3) costs
// 200 metal. A teleporter upgrade is bought once and raises both ends one
// level (see BuildingSystem.applyWrench); losing one end drops the other back
// to level 1 (see BuildingSystem.destroyBuilding).
export const BUILDABLES = {
  sentry: {
    key: 'sentry', name: 'Турель', cost: 130, hp: [150, 180, 216], upgradeCost: [0, 200, 200],
    fireDelay: [0.22, 0.18, 0.15], damage: [8, 10, 11], range: 26, rocketDelay: 2.2, rocketDamage: 55,
    rocketRadius: 2.4,
  },
  dispenser: {
    key: 'dispenser', name: 'Диспенсер', cost: 100, hp: [150, 180, 216], upgradeCost: [0, 200, 200],
    healRate: [10, 15, 20], ammoRate: [10, 16, 22], metalRate: [10, 16, 22], range: 6.5,
  },
  tele_entrance: {
    key: 'tele_entrance', name: 'Телепорт-вход', cost: 50, hp: [150, 180, 216], upgradeCost: [0, 200, 200],
    recharge: [5, 3, 1.5],
  },
  tele_exit: {
    key: 'tele_exit', name: 'Телепорт-выход', cost: 50, hp: [150, 180, 216], upgradeCost: [0, 200, 200],
    recharge: [5, 3, 1.5],
  },
};

export const BUILD_MENU = ['sentry', 'dispenser', 'tele_entrance', 'tele_exit'];

export const MATCH = {
  targetTeamSize: 9, // 9v9, one bot per class until humans fill the slots
  capturesToWin: 3,
  respawnTime: 5.5,
  botRespawnTime: 5,
  maxPlayersOnline: 18,
  pickupRespawn: 12,
  kothCaptureTime: 7,
  kothScoreLimit: 60,
};

// A small Russian nick-name pool used when the player leaves the nick empty or asks for a random one.
export const NICKNAME_ADJECTIVES = ['Ржавый', 'Быстрый', 'Упрямый', 'Тихий', 'Крепкий', 'Хитрый', 'Дикий', 'Весёлый', 'Грозный', 'Ленивый'];
export const NICKNAME_NOUNS = ['Болт', 'Котёл', 'Гвоздь', 'Ветер', 'Кирпич', 'Снаряд', 'Шестерня', 'Кабан', 'Фонарь', 'Пирог'];

export function randomNickname() {
  const a = NICKNAME_ADJECTIVES[Math.floor(Math.random() * NICKNAME_ADJECTIVES.length)];
  const n = NICKNAME_NOUNS[Math.floor(Math.random() * NICKNAME_NOUNS.length)];
  return `${a} ${n}`;
}

export const BOT_NAMES = {
  blue: ['Борис', 'Влад', 'Гоша', 'Дима', 'Женя', 'Илья', 'Кирилл', 'Лёша', 'Миша'],
  red: ['Аня', 'Вера', 'Даша', 'Ева', 'Зоя', 'Ира', 'Катя', 'Лена', 'Маша'],
};

export const BOT_LOADOUTS = {
  scout: ['scattergun', 'pistol', 'bat'],
  soldier: ['rocket', 'shotgun', 'shovel'],
  pyro: ['flame', 'shotgun', 'axe'],
  demoman: ['grenade', 'sticky', 'bottle'],
  heavy: ['minigun', 'shotgun', 'fists'],
  engineer: ['shotgun', 'pistol', 'wrench'],
  medic: ['syringe', 'medigun', 'bonesaw'],
  sniper: ['sniper', 'smg', 'kukri'],
  spy: ['revolver', 'sapper', 'knife'],
};

export const ALL_CLASSES = CLASS_ORDER.map((k) => CLASSES[k]);
