//! Glimmo Social: профили игроков, заявки в друзья и чат между друзьями.
//!
//! Отдельная маленькая программа, чтобы не трогать основную игру.
//! * `Profile` (PDA ["profile", владелец]) — имя игрока.
//! * `Friendship` (PDA ["friend", меньший адрес, больший адрес]) — заявка или дружба
//!   и последние 16 сообщений чата (кольцевой буфер). Место оплачивает тот, кто отправил заявку,
//!   и он же получает SOL обратно, когда дружба удаляется.
use anchor_lang::prelude::*;

declare_id!("22C1mety4RHXprQdQ9Va68kU1W5U9PEUYKeTS1MwrAYz");

pub const MAX_NAME: usize = 24;
pub const MAX_TEXT: usize = 140;
pub const CHAT_LEN: usize = 16;

pub const PENDING: u8 = 0;
pub const FRIENDS: u8 = 1;

#[program]
pub mod glimmo_social {
    use super::*;

    /// Создать или переименовать профиль.
    pub fn set_profile(ctx: Context<SetProfile>, name: String) -> Result<()> {
        let name = name.trim().to_string();
        require!(!name.is_empty() && name.len() <= MAX_NAME, SocialError::BadName);
        let p = &mut ctx.accounts.profile;
        if p.owner == Pubkey::default() {
            p.owner = ctx.accounts.owner.key();
            p.created = Clock::get()?.unix_timestamp;
            p.bump = ctx.bumps.profile;
        }
        p.name = name;
        Ok(())
    }

    /// Отправить заявку в друзья. Аккаунт дружбы создаётся сразу, чтобы второму игроку нечего было платить.
    /// `lo` и `hi` — два игрока в порядке возрастания адресов (один из них — отправитель).
    pub fn send_request(ctx: Context<SendRequest>) -> Result<()> {
        let me = ctx.accounts.me.key();
        let (a, b) = (ctx.accounts.lo.key(), ctx.accounts.hi.key());
        require!(a.to_bytes() < b.to_bytes(), SocialError::BadOrder);
        require!(me == a || me == b, SocialError::NotMember);
        let f = &mut ctx.accounts.friendship.load_init()?;
        f.a = a;
        f.b = b;
        f.requester = me;
        f.status = PENDING;
        f.created = Clock::get()?.unix_timestamp;
        f.bump = ctx.bumps.friendship;
        Ok(())
    }

    /// Принять заявку: может только тот, кому её отправили.
    pub fn accept_request(ctx: Context<Member>) -> Result<()> {
        let me = ctx.accounts.me.key();
        let f = &mut ctx.accounts.friendship.load_mut()?;
        require!(f.status == PENDING, SocialError::NotPending);
        require_keys_neq!(f.requester, me, SocialError::OwnRequest);
        f.status = FRIENDS;
        f.since = Clock::get()?.unix_timestamp;
        Ok(())
    }

    /// Отклонить заявку, отменить свою или удалить друга. SOL за место возвращаются тому, кто отправил заявку.
    pub fn remove_friend(_ctx: Context<Remove>) -> Result<()> {
        Ok(())
    }

    /// Сообщение в чат друга. Хранятся последние 16.
    pub fn send_message(ctx: Context<Member>, text: String) -> Result<()> {
        let text = text.trim();
        require!(!text.is_empty() && text.len() <= MAX_TEXT, SocialError::BadText);
        let me = ctx.accounts.me.key();
        let now = Clock::get()?.unix_timestamp;
        let f = &mut ctx.accounts.friendship.load_mut()?;
        require!(f.status == FRIENDS, SocialError::NotFriends);
        let slot = (f.count as usize) % CHAT_LEN;
        let from = if me == f.a { 0 } else { 1 };
        let m = &mut f.messages[slot];
        m.from = from;
        m.len = text.len() as u8;
        m.ts = now;
        m.text = [0; MAX_TEXT];
        m.text[..text.len()].copy_from_slice(text.as_bytes());
        f.count = f.count.checked_add(1).ok_or(SocialError::BadText)?;
        f.last = now;
        Ok(())
    }
}

/// Пара адресов в одном порядке, чтобы у дружбы был один адрес, кто бы ни отправил заявку.
pub fn ordered(x: Pubkey, y: Pubkey) -> (Pubkey, Pubkey) {
    if x.to_bytes() < y.to_bytes() {
        (x, y)
    } else {
        (y, x)
    }
}

#[account]
#[derive(InitSpace)]
pub struct Profile {
    pub owner: Pubkey,
    #[max_len(24)]
    pub name: String,
    pub created: i64,
    pub bump: u8,
}

#[zero_copy]
pub struct Message {
    pub ts: i64,
    /// 0 — написал `a`, 1 — написал `b`
    pub from: u8,
    pub len: u8,
    pub text: [u8; 140],
    pub _pad: [u8; 10],
}

#[account(zero_copy)]
pub struct Friendship {
    pub a: Pubkey,
    pub b: Pubkey,
    pub requester: Pubkey,
    pub created: i64,
    pub since: i64,
    pub last: i64,
    pub count: u32,
    pub status: u8,
    pub bump: u8,
    pub _pad: [u8; 2],
    pub messages: [Message; 16],
}

impl Friendship {
    pub const SIZE: usize = 8 + std::mem::size_of::<Friendship>();
    pub fn has(&self, k: &Pubkey) -> bool {
        &self.a == k || &self.b == k
    }
}

#[derive(Accounts)]
pub struct SetProfile<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + Profile::INIT_SPACE, seeds = [b"profile", owner.key().as_ref()], bump)]
    pub profile: Account<'info, Profile>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SendRequest<'info> {
    #[account(mut)]
    pub me: Signer<'info>,
    /// CHECK: игрок с меньшим адресом, ничего из него не читаем
    pub lo: UncheckedAccount<'info>,
    /// CHECK: игрок с большим адресом
    pub hi: UncheckedAccount<'info>,
    #[account(init, payer = me, space = Friendship::SIZE, seeds = [b"friend", lo.key().as_ref(), hi.key().as_ref()], bump)]
    pub friendship: AccountLoader<'info, Friendship>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Member<'info> {
    pub me: Signer<'info>,
    #[account(mut, constraint = friendship.load()?.has(&me.key()) @ SocialError::NotMember)]
    pub friendship: AccountLoader<'info, Friendship>,
}

#[derive(Accounts)]
pub struct Remove<'info> {
    pub me: Signer<'info>,
    /// CHECK: тот, кто платил за место; сверяется с полем requester
    #[account(mut, address = friendship.load()?.requester @ SocialError::NotMember)]
    pub requester: UncheckedAccount<'info>,
    #[account(mut, close = requester, constraint = friendship.load()?.has(&me.key()) @ SocialError::NotMember)]
    pub friendship: AccountLoader<'info, Friendship>,
}

#[error_code]
pub enum SocialError {
    #[msg("Имя: от 1 до 24 байт")]
    BadName,
    #[msg("Адреса игроков должны идти по возрастанию, и это разные игроки")]
    BadOrder,
    #[msg("Заявка уже принята")]
    NotPending,
    #[msg("Свою заявку принимает другой игрок")]
    OwnRequest,
    #[msg("Сообщение: от 1 до 140 байт")]
    BadText,
    #[msg("Писать можно только друзьям")]
    NotFriends,
    #[msg("Вы не участник этой дружбы")]
    NotMember,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_is_symmetric() {
        let x = Pubkey::new_unique();
        let y = Pubkey::new_unique();
        assert_eq!(ordered(x, y), ordered(y, x));
    }

    #[test]
    fn layout_has_no_padding_surprises() {
        assert_eq!(std::mem::size_of::<Message>(), 8 + 1 + 1 + 140 + 10);
        assert_eq!(std::mem::size_of::<Friendship>() % 8, 0);
    }
}
