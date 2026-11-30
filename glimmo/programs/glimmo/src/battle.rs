//! Правила дуэли в целых числах. Байт в байт повторяют app/src/game/battle.ts,
//! поэтому бой, который игрок видит в 3D, совпадает с итогом в программе.
//!
//! Приёмы выбираются одновременно: Защита (1) отражает Удар (0),
//! Стихия (2) пробивает Защиту, Удар сбивает Стихию.

use anchor_lang::prelude::*;

use crate::state::{Pet, FORM_RADIANT};

pub const MOVE_STRIKE: u8 = 0;
pub const MOVE_GUARD: u8 = 1;
pub const MOVE_SPECIAL: u8 = 2;
pub const SPECIAL_COST: u8 = 2;
pub const MAX_ENERGY: u8 = 3;
/// Итог «никто не раскрыл ходы»: ставки назад, рейтинг не меняется.
pub const NO_RESULT: u8 = 3;
/// Сколько ходов игрок задаёт заранее в PvP.
pub const PVP_ROUNDS: usize = 8;

/// Слепок бойца на момент начала дуэли.
#[derive(
    AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Default, Debug, PartialEq, Eq,
)]
pub struct FighterStats {
    pub element: u8,
    pub max_hp: u16,
    pub atk: u16,
    pub def: u16,
}

pub fn stats_of(pet: &Pet) -> FighterStats {
    stats_from(pet.level, pet.bond, pet.mood, pet.form, &pet.dna)
}

pub fn stats_from(level: u8, bond: u32, mood: u8, form: u8, dna: &[u8; 32]) -> FighterStats {
    let level = level.min(30) as u32;
    let max_hp = 60 + level * 6 + bond.min(80) / 4;
    let bonus = if form == FORM_RADIANT { 5 } else { 0 };
    let atk = ((10 + level * 2 + (dna[11] % 6) as u32) * (90 + (mood as u32) / 10 + bonus)) / 100;
    let def = 5 + level + (dna[12] % 5) as u32;
    FighterStats {
        element: dna[10] % 3,
        max_hp: max_hp as u16,
        atk: atk as u16,
        def: def as u16,
    }
}

/// Огонь (0) бьёт Лист (2), Лист бьёт Воду (1), Вода бьёт Огонь. В процентах.
pub fn element_mult(a: u8, b: u8) -> u32 {
    if a == b {
        100
    } else if (a == 0 && b == 2) || (a == 2 && b == 1) || (a == 1 && b == 0) {
        130
    } else {
        80
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Outcome {
    /// 0 — победил A, 1 — победил B, 2 — ничья
    pub winner: u8,
    pub hp: [u16; 2],
    pub rounds: u8,
}

/// Один раунд. Меняет hp и энергию, как resolveRound в battle.ts.
pub fn round(
    f: &[FighterStats; 2],
    hp: &mut [u16; 2],
    energy: &mut [u8; 2],
    moves: [u8; 2],
    rnd: u8,
) {
    let mut m = moves;
    for i in 0..2 {
        if m[i] == MOVE_SPECIAL && energy[i] < SPECIAL_COST {
            m[i] = MOVE_STRIKE;
        }
    }
    for i in 0..2 {
        if m[i] == MOVE_SPECIAL {
            energy[i] -= SPECIAL_COST;
        }
    }
    let nib = |i: usize| ((rnd >> (i * 4)) & 15) as u32;
    let base = |x: usize| (f[x].atk as i32 - (f[1 - x].def / 2) as i32).max(3) as u32;
    let special = |i: usize| 150 * element_mult(f[i].element, f[1 - i].element) / 100;
    let mut dmg = [0u32; 2]; // dmg[i] — урон по бойцу i
    let mut deal = |from: usize, pct: u32, counter: bool| {
        let roll = 90 + nib(from) * 20 / 15;
        let mut d = base(from) * pct * roll / 10_000;
        if !counter && nib(from) == 15 {
            d = d * 3 / 2;
        }
        dmg[1 - from] += d.max(1);
    };
    if m[0] == m[1] {
        match m[0] {
            MOVE_STRIKE => {
                deal(0, 100, false);
                deal(1, 100, false);
            }
            MOVE_SPECIAL => {
                deal(0, special(0), false);
                deal(1, special(1), false);
            }
            _ => {}
        }
    } else {
        for i in 0..2 {
            let j = 1 - i;
            if m[i] == MOVE_GUARD && m[j] == MOVE_STRIKE {
                deal(j, 30, false);
                deal(i, 40, true);
            } else if m[i] == MOVE_SPECIAL && m[j] == MOVE_GUARD {
                deal(i, special(i) * 115 / 100, false);
            } else if m[i] == MOVE_STRIKE && m[j] == MOVE_SPECIAL {
                deal(i, 120, false);
            }
        }
    }
    for i in 0..2 {
        hp[i] = (hp[i] as u32).saturating_sub(dmg[i]) as u16;
        energy[i] = (energy[i] + 1).min(MAX_ENERGY);
    }
}

/// Победитель: нокаут, иначе — у кого больше доля здоровья.
pub fn winner(f: &[FighterStats; 2], hp: [u16; 2]) -> u8 {
    match (hp[0] == 0, hp[1] == 0) {
        (true, true) => 2,
        (false, true) => 0,
        (true, false) => 1,
        _ => {
            let ra = hp[0] as u32 * f[1].max_hp as u32;
            let rb = hp[1] as u32 * f[0].max_hp as u32;
            if ra > rb {
                0
            } else if rb > ra {
                1
            } else {
                2
            }
        }
    }
}

/// Вся дуэль по двум планам ходов. Кубик раунда r — байт rnd[r].
pub fn simulate(f: &[FighterStats; 2], moves: &[[u8; PVP_ROUNDS]; 2], rnd: &[u8; 32]) -> Outcome {
    let mut hp = [f[0].max_hp, f[1].max_hp];
    let mut energy = [1u8, 1u8];
    let mut rounds = 0u8;
    for r in 0..PVP_ROUNDS {
        round(f, &mut hp, &mut energy, [moves[0][r], moves[1][r]], rnd[r]);
        rounds += 1;
        if hp[0] == 0 || hp[1] == 0 {
            break;
        }
    }
    Outcome {
        winner: winner(f, hp),
        hp,
        rounds,
    }
}

/// Ожидаемый счёт в промилле при разнице рейтингов 0, 25, 50 … 800
/// (1000 / (1 + 10^(d/400)), округлено).
const ELO_TABLE: [i32; 33] = [
    500, 464, 429, 394, 360, 327, 297, 267, 240, 215, 192, 170, 151, 133, 118, 104, 91, 80, 70, 61,
    53, 46, 40, 35, 31, 27, 23, 20, 17, 15, 13, 11, 10,
];

/// Изменение рейтинга Эло (K = 32). score: 0 — поражение, 1 — ничья, 2 — победа.
pub fn elo_delta(me: u16, foe: u16, score: u8) -> i16 {
    let d = foe as i32 - me as i32;
    let idx = (d.unsigned_abs().min(800) / 25) as usize;
    let expected = if d >= 0 {
        ELO_TABLE[idx]
    } else {
        1000 - ELO_TABLE[idx]
    };
    let x = 32 * (score as i32 * 500 - expected);
    ((x + if x >= 0 { 500 } else { -500 }) / 1000) as i16
}

pub fn apply_rating(r: u16, delta: i16) -> u16 {
    (r as i32 + delta as i32).clamp(100, 4000) as u16
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dna(seed: u32) -> [u8; 32] {
        let mut d = [0u8; 32];
        for (i, x) in d.iter_mut().enumerate() {
            *x = ((seed * 31 + i as u32 * 17) % 256) as u8;
        }
        d
    }

    #[test]
    fn stats_match_typescript() {
        // makeFighter({level: 5, bond: 30, mood: 70, form: 2, dna: dna(1)}) в battle.ts
        let s = stats_from(5, 30, 70, 2, &dna(1));
        assert_eq!(
            s,
            FighterStats {
                element: 0,
                max_hp: 97,
                atk: 21,
                def: 10
            }
        );
    }

    #[test]
    fn rock_paper_scissors() {
        let f = [
            stats_from(5, 30, 70, 2, &dna(1)),
            stats_from(5, 30, 70, 2, &dna(1)),
        ];
        // защита против удара: защитник почти не страдает
        let (mut hp, mut en) = ([97, 97], [1, 1]);
        round(&f, &mut hp, &mut en, [MOVE_GUARD, MOVE_STRIKE], 0);
        assert!(hp[0] > hp[1]);
        // стихия без энергии превращается в удар
        let (mut hp, mut en) = ([97, 97], [1, 1]);
        round(&f, &mut hp, &mut en, [MOVE_SPECIAL, MOVE_STRIKE], 0);
        assert_eq!(hp[0], hp[1]);
        assert_eq!(en, [2, 2]);
        // стихия пробивает защиту
        let (mut hp, mut en) = ([97, 97], [2, 2]);
        round(&f, &mut hp, &mut en, [MOVE_SPECIAL, MOVE_GUARD], 0);
        assert_eq!(hp[0], 97);
        assert!(hp[1] < 97 - 20);
        assert_eq!(en, [1, 3]);
    }

    #[test]
    fn simulate_matches_typescript_vector() {
        // Тот же бой посчитан в battle.ts (simulatePvp в app/src/game/battle.ts)
        let f = [
            stats_from(6, 40, 80, 1, &dna(3)),
            stats_from(5, 10, 50, 2, &dna(8)),
        ];
        let moves = [[0, 1, 2, 0, 2, 1, 0, 2], [1, 0, 0, 2, 1, 2, 0, 0]];
        let mut rnd = [0u8; 32];
        for (i, x) in rnd.iter_mut().enumerate() {
            *x = (i as u8).wrapping_mul(37).wrapping_add(11);
        }
        let o = simulate(&f, &moves, &rnd);
        assert_eq!(
            o,
            Outcome {
                winner: VEC_WINNER,
                hp: VEC_HP,
                rounds: VEC_ROUNDS
            }
        );
    }

    #[test]
    fn elo_is_symmetric() {
        assert_eq!(elo_delta(1000, 1000, 2), 16);
        assert_eq!(elo_delta(1000, 1000, 0), -16);
        assert_eq!(elo_delta(1000, 1000, 1), 0);
        assert_eq!(elo_delta(1200, 1000, 2), 8);
        assert_eq!(elo_delta(1000, 1200, 2), 24);
        assert_eq!(elo_delta(1000, 3000, 0), 0);
        assert_eq!(apply_rating(110, -32), 100);
    }

    const VEC_WINNER: u8 = 0;
    const VEC_HP: [u16; 2] = [77, 0];
    const VEC_ROUNDS: u8 = 5;
}
