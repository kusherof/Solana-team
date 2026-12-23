//! PvP-дуэли по схеме commit-reveal.
//!
//! 1. `create_duel` — вызывающий кладёт ставку FOOD на escrow и публикует
//!    хеш своего плана из 8 ходов: sha256(ходы || соль || кошелёк).
//! 2. `join_duel` — соперник кладёт такую же ставку и свой хеш. В этот момент
//!    снимаются слепки бойцов и запускается таймер на раскрытие.
//! 3. `reveal_moves` — каждый раскрывает ходы и соль. Когда раскрыты оба,
//!    программа проводит бой (battle.rs), отдаёт банк и меняет рейтинг Эло.
//! 4. `claim_timeout` — если кто-то не раскрылся вовремя, банк получает тот,
//!    кто раскрылся (если никто — ставки возвращаются).
//! 5. `cancel_duel` — вызов, который никто не принял, можно отменить.
//!    Через сутки (`OPEN_DUEL_SECONDS`) принять его уже нельзя.
//!
//! Хеш привязан к кошельку, поэтому чужой план нельзя скопировать, а случайность
//! боя берётся из обеих солей, и ни один игрок не может подкрутить её один.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};
use anchor_spl::token_interface::TokenAccount as TokenAccount2022;

use crate::battle::{self, apply_rating, elo_delta, PVP_ROUNDS};
use crate::constants::*;
use crate::errors::GlimmoError;
use crate::events::*;
use crate::state::*;

pub fn commit_hash(moves: &[u8; PVP_ROUNDS], salt: &[u8; 32], player: &Pubkey) -> [u8; 32] {
    hashv(&[moves, salt, player.as_ref()]).to_bytes()
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct CreateDuel<'info> {
    #[account(mut)]
    pub challenger: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [PET_SEED, pet.mint.as_ref()], bump = pet.bump)]
    pub pet: Box<Account<'info, Pet>>,
    #[account(
        constraint = pet_token.mint == pet.mint @ GlimmoError::NotOwner,
        constraint = pet_token.owner == challenger.key() @ GlimmoError::NotOwner,
        constraint = pet_token.amount == 1 @ GlimmoError::NotOwner,
    )]
    pub pet_token: Box<InterfaceAccount<'info, TokenAccount2022>>,
    #[account(
        init_if_needed,
        payer = challenger,
        space = 8 + Fighter::INIT_SPACE,
        seeds = [FIGHTER_SEED, pet.key().as_ref()],
        bump
    )]
    pub fighter: Box<Account<'info, Fighter>>,
    #[account(
        init,
        payer = challenger,
        space = 8 + Duel::INIT_SPACE,
        seeds = [DUEL_SEED, challenger.key().as_ref(), &id.to_le_bytes()],
        bump
    )]
    pub duel: Box<Account<'info, Duel>>,
    #[account(
        init,
        payer = challenger,
        seeds = [ESCROW_SEED, duel.key().as_ref()],
        bump,
        token::mint = food_mint,
        token::authority = duel,
        token::token_program = token_program,
    )]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(address = config.food_mint)]
    pub food_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = food_mint, token::authority = challenger)]
    pub challenger_food: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

fn init_fighter(f: &mut Fighter, pet: Pubkey, bump: u8) {
    if f.pet == Pubkey::default() {
        f.pet = pet;
        f.rating = START_RATING;
        f.bump = bump;
    }
}

pub fn create_duel(
    ctx: Context<CreateDuel>,
    id: u64,
    stake: u64,
    commit: [u8; 32],
    reveal_seconds: i64,
) -> Result<()> {
    require!(
        stake <= MAX_STAKE && (MIN_REVEAL_SECONDS..=MAX_REVEAL_SECONDS).contains(&reveal_seconds),
        GlimmoError::BadDuelParams
    );
    require!(ctx.accounts.pet.hatched, GlimmoError::StillEgg);
    let pet_key = ctx.accounts.pet.key();
    init_fighter(&mut ctx.accounts.fighter, pet_key, ctx.bumps.fighter);

    if stake > 0 {
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.challenger_food.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.challenger.to_account_info(),
                },
            ),
            stake,
        )?;
    }

    let d = &mut ctx.accounts.duel;
    d.id = id;
    d.challenger = ctx.accounts.challenger.key();
    d.pet_a = pet_key;
    d.stake = stake;
    d.state = DUEL_OPEN;
    d.commit_a = commit;
    d.created_at = Clock::get()?.unix_timestamp;
    d.reveal_seconds = reveal_seconds;
    d.winner = NO_WINNER;
    d.bump = ctx.bumps.duel;
    d.escrow_bump = ctx.bumps.escrow;
    emit!(DuelCreated {
        duel: d.key(),
        challenger: d.challenger,
        pet: pet_key,
        stake
    });
    Ok(())
}

#[derive(Accounts)]
pub struct JoinDuel<'info> {
    #[account(mut)]
    pub opponent: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        seeds = [DUEL_SEED, duel.challenger.as_ref(), &duel.id.to_le_bytes()],
        bump = duel.bump,
        constraint = duel.state == DUEL_OPEN @ GlimmoError::DuelNotOpen,
        constraint = duel.challenger != opponent.key() @ GlimmoError::OwnDuel,
    )]
    pub duel: Box<Account<'info, Duel>>,
    /// Питомец вызвавшего: нужен для слепка его силы.
    #[account(address = duel.pet_a)]
    pub pet_a: Box<Account<'info, Pet>>,
    #[account(
        seeds = [PET_SEED, pet.mint.as_ref()],
        bump = pet.bump,
        constraint = pet.key() != duel.pet_a @ GlimmoError::OwnDuel,
    )]
    pub pet: Box<Account<'info, Pet>>,
    #[account(
        constraint = pet_token.mint == pet.mint @ GlimmoError::NotOwner,
        constraint = pet_token.owner == opponent.key() @ GlimmoError::NotOwner,
        constraint = pet_token.amount == 1 @ GlimmoError::NotOwner,
    )]
    pub pet_token: Box<InterfaceAccount<'info, TokenAccount2022>>,
    #[account(
        init_if_needed,
        payer = opponent,
        space = 8 + Fighter::INIT_SPACE,
        seeds = [FIGHTER_SEED, pet.key().as_ref()],
        bump
    )]
    pub fighter: Box<Account<'info, Fighter>>,
    #[account(mut, seeds = [ESCROW_SEED, duel.key().as_ref()], bump = duel.escrow_bump)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = escrow.mint, token::authority = opponent)]
    pub opponent_food: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Истёк ли открытый вызов.
pub fn duel_expired(created_at: i64, now: i64) -> bool {
    now.saturating_sub(created_at) > OPEN_DUEL_SECONDS
}

pub fn join_duel(ctx: Context<JoinDuel>, commit: [u8; 32]) -> Result<()> {
    require!(ctx.accounts.pet.hatched, GlimmoError::StillEgg);
    let now = Clock::get()?.unix_timestamp;
    require!(
        !duel_expired(ctx.accounts.duel.created_at, now),
        GlimmoError::DuelExpired
    );
    let params = ctx.accounts.config.params;
    let pet_key = ctx.accounts.pet.key();
    init_fighter(&mut ctx.accounts.fighter, pet_key, ctx.bumps.fighter);

    let stake = ctx.accounts.duel.stake;
    if stake > 0 {
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.opponent_food.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.opponent.to_account_info(),
                },
            ),
            stake,
        )?;
    }

    // Слепки силы с учётом проголодания на текущий момент (сами питомцы не меняются)
    let mut a: Pet = (**ctx.accounts.pet_a).clone();
    let mut b: Pet = (**ctx.accounts.pet).clone();
    a.apply_decay(now, &params);
    b.apply_decay(now, &params);

    let d = &mut ctx.accounts.duel;
    d.opponent = ctx.accounts.opponent.key();
    d.pet_b = pet_key;
    d.commit_b = commit;
    d.stats = [battle::stats_of(&a), battle::stats_of(&b)];
    d.state = DUEL_JOINED;
    d.deadline = now + d.reveal_seconds;
    emit!(DuelJoined {
        duel: d.key(),
        opponent: d.opponent,
        pet: pet_key,
        deadline: d.deadline
    });
    Ok(())
}

/// Общие счета для раскрытия и для таймаута: оба бойца, escrow и FOOD-счета игроков.
#[derive(Accounts)]
pub struct Settle<'info> {
    pub player: Signer<'info>,
    #[account(
        mut,
        seeds = [DUEL_SEED, duel.challenger.as_ref(), &duel.id.to_le_bytes()],
        bump = duel.bump,
        constraint = duel.state == DUEL_JOINED @ GlimmoError::DuelNotJoined,
    )]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, seeds = [FIGHTER_SEED, duel.pet_a.as_ref()], bump = fighter_a.bump)]
    pub fighter_a: Box<Account<'info, Fighter>>,
    #[account(mut, seeds = [FIGHTER_SEED, duel.pet_b.as_ref()], bump = fighter_b.bump)]
    pub fighter_b: Box<Account<'info, Fighter>>,
    #[account(mut, seeds = [ESCROW_SEED, duel.key().as_ref()], bump = duel.escrow_bump)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = escrow.mint, token::authority = duel.challenger)]
    pub challenger_food: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = escrow.mint, token::authority = duel.opponent)]
    pub opponent_food: Box<Account<'info, TokenAccount>>,
    /// CHECK: получает ренту закрытого escrow, проверяется по адресу из дуэли
    #[account(mut, address = duel.challenger)]
    pub challenger: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

pub fn reveal_moves(ctx: Context<Settle>, moves: [u8; PVP_ROUNDS], salt: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let player = ctx.accounts.player.key();
    let d = &mut ctx.accounts.duel;
    require!(now <= d.deadline, GlimmoError::RevealClosed);
    require!(
        moves.iter().all(|m| *m <= battle::MOVE_SPECIAL),
        GlimmoError::BadMove
    );
    let side = if player == d.challenger {
        0
    } else if player == d.opponent {
        1
    } else {
        return err!(GlimmoError::NotInDuel);
    };
    let (commit, revealed) = if side == 0 {
        (d.commit_a, d.revealed_a)
    } else {
        (d.commit_b, d.revealed_b)
    };
    require!(!revealed, GlimmoError::AlreadyRevealed);
    require!(
        commit_hash(&moves, &salt, &player) == commit,
        GlimmoError::BadReveal
    );
    if side == 0 {
        d.moves_a = moves;
        d.salt_a = salt;
        d.revealed_a = true;
    } else {
        d.moves_b = moves;
        d.salt_b = salt;
        d.revealed_b = true;
    }
    emit!(MovesRevealed {
        duel: d.key(),
        player,
        moves
    });
    if d.revealed_a && d.revealed_b {
        let rnd = hashv(&[&d.salt_a, &d.salt_b, d.key().as_ref()]).to_bytes();
        let o = battle::simulate(&d.stats, &[d.moves_a, d.moves_b], &rnd);
        d.hp_end = o.hp;
        d.rounds = o.rounds;
        settle(ctx.accounts, o.winner, false)?;
    }
    Ok(())
}

pub fn claim_timeout(ctx: Context<Settle>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let d = &ctx.accounts.duel;
    require!(now > d.deadline, GlimmoError::RevealOpen);
    let player = ctx.accounts.player.key();
    require!(
        player == d.challenger || player == d.opponent,
        GlimmoError::NotInDuel
    );
    match (d.revealed_a, d.revealed_b) {
        (true, false) => settle(ctx.accounts, 0, true),
        (false, true) => settle(ctx.accounts, 1, true),
        // никто не раскрылся: ставки назад, рейтинг не меняется
        _ => settle(ctx.accounts, battle::NO_RESULT, true),
    }
}

/// Раздать банк, закрыть escrow и обновить рейтинг.
fn settle<'info>(acc: &mut Settle<'info>, winner: u8, forfeit: bool) -> Result<()> {
    {
        let a = &*acc;
        let stake = a.duel.stake;
        let total = a.escrow.amount;
        let challenger_key = a.duel.challenger;
        let id = a.duel.id.to_le_bytes();
        let bump = [a.duel.bump];
        let seeds: &[&[u8]] = &[DUEL_SEED, challenger_key.as_ref(), &id, &bump];
        let signer = &[seeds];
        let pay = |to: AccountInfo<'info>, amount: u64| -> Result<()> {
            if amount == 0 {
                return Ok(());
            }
            token::transfer(
                CpiContext::new_with_signer(
                    a.token_program.to_account_info(),
                    Transfer {
                        from: a.escrow.to_account_info(),
                        to,
                        authority: a.duel.to_account_info(),
                    },
                    signer,
                ),
                amount,
            )
        };
        match winner {
            0 => pay(a.challenger_food.to_account_info(), total)?,
            1 => pay(a.opponent_food.to_account_info(), total)?,
            _ => {
                pay(a.challenger_food.to_account_info(), stake.min(total))?;
                pay(
                    a.opponent_food.to_account_info(),
                    total.saturating_sub(stake),
                )?;
            }
        }
        token::close_account(CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            CloseAccount {
                account: a.escrow.to_account_info(),
                destination: a.challenger.to_account_info(),
                authority: a.duel.to_account_info(),
            },
            signer,
        ))?;
    }

    let mut delta = [0i16; 2];
    if winner <= 2 {
        let (ra, rb) = (acc.fighter_a.rating, acc.fighter_b.rating);
        let score_a = match winner {
            0 => 2,
            1 => 0,
            _ => 1,
        };
        delta = [elo_delta(ra, rb, score_a), elo_delta(rb, ra, 2 - score_a)];
        let fa = &mut acc.fighter_a;
        fa.rating = apply_rating(ra, delta[0]);
        let fb = &mut acc.fighter_b;
        fb.rating = apply_rating(rb, delta[1]);
        match winner {
            0 => {
                acc.fighter_a.wins += 1;
                acc.fighter_b.losses += 1;
            }
            1 => {
                acc.fighter_b.wins += 1;
                acc.fighter_a.losses += 1;
            }
            _ => {
                acc.fighter_a.draws += 1;
                acc.fighter_b.draws += 1;
            }
        }
    }
    let d = &mut acc.duel;
    d.state = DUEL_DONE;
    d.winner = if winner <= 2 { winner } else { NO_WINNER };
    d.rating_delta = delta;
    emit!(DuelFinished {
        duel: d.key(),
        winner: d.winner,
        hp: d.hp_end,
        rounds: d.rounds,
        rating_delta: delta,
        forfeit
    });
    Ok(())
}

#[derive(Accounts)]
pub struct CancelDuel<'info> {
    #[account(mut)]
    pub challenger: Signer<'info>,
    #[account(
        mut,
        close = challenger,
        seeds = [DUEL_SEED, challenger.key().as_ref(), &duel.id.to_le_bytes()],
        bump = duel.bump,
        constraint = duel.state == DUEL_OPEN @ GlimmoError::DuelNotOpen,
    )]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, seeds = [ESCROW_SEED, duel.key().as_ref()], bump = duel.escrow_bump)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = escrow.mint, token::authority = challenger)]
    pub challenger_food: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn cancel_duel(ctx: Context<CancelDuel>) -> Result<()> {
    let a = &ctx.accounts;
    let key = a.challenger.key();
    let id = a.duel.id.to_le_bytes();
    let bump = [a.duel.bump];
    let seeds: &[&[u8]] = &[DUEL_SEED, key.as_ref(), &id, &bump];
    if a.escrow.amount > 0 {
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                Transfer {
                    from: a.escrow.to_account_info(),
                    to: a.challenger_food.to_account_info(),
                    authority: a.duel.to_account_info(),
                },
                &[seeds],
            ),
            a.escrow.amount,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        a.token_program.to_account_info(),
        CloseAccount {
            account: a.escrow.to_account_info(),
            destination: a.challenger.to_account_info(),
            authority: a.duel.to_account_info(),
        },
        &[seeds],
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_duel_expires_after_a_day() {
        let t = 1_000_000;
        assert!(!duel_expired(t, t));
        assert!(!duel_expired(t, t + OPEN_DUEL_SECONDS));
        assert!(duel_expired(t, t + OPEN_DUEL_SECONDS + 1));
    }
}
