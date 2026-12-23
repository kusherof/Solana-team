//! Glimmo Market: рынок питомцев за SOL.
//!
//! Отдельная программа, чтобы не трогать основную игру: питомец — обычный NFT Token-2022,
//! а его хозяина игра узнаёт по токен-счёту.
//! * `Listing` (PDA ["listing", mint]) — объявление: продавец и цена. Пока оно открыто, NFT лежит
//!   на счёте, которым управляет только этот PDA.
//! * Покупка — одна транзакция: SOL уходят продавцу, NFT покупателю. Половина сделки пройти не может.
//! * Место в блокчейне оплачивает продавец, и оно возвращается ему при продаже или отмене. Комиссии нет.
use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{self, CloseAccount, Mint, Token2022, TokenAccount, TransferChecked};
use glimmo::state::Pet;

declare_id!("BsK1UsgdSuRGryk8shFHY5QbconsGHFmgBUyyp1NbVef");

pub const LISTING_SEED: &[u8] = b"listing";
/// Цена от 0,001 до 1000 SOL: ноль чаще всего опечатка, а для подарков есть обычный перевод.
pub const MIN_PRICE: u64 = 1_000_000;
pub const MAX_PRICE: u64 = 1_000 * 1_000_000_000;

#[program]
pub mod glimmo_market {
    use super::*;

    /// Выставить питомца: NFT переходит на хранение к программе.
    pub fn list(ctx: Context<List>, price: u64) -> Result<()> {
        check_price(price)?;
        // Хеш, из которого выпадет ДНК яйца, виден до вылупления: продавец знал бы, что внутри, а покупатель нет
        require!(ctx.accounts.pet.hatched, MarketError::Egg);
        let a = &ctx.accounts;
        token_interface::transfer_checked(
            CpiContext::new(
                a.token_program.to_account_info(),
                TransferChecked {
                    from: a.seller_token.to_account_info(),
                    mint: a.mint.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.seller.to_account_info(),
                },
            ),
            1,
            0,
        )?;
        // пустой счёт продавца больше не нужен, его аренда возвращается
        token_interface::close_account(CpiContext::new(
            a.token_program.to_account_info(),
            CloseAccount {
                account: a.seller_token.to_account_info(),
                destination: a.seller.to_account_info(),
                authority: a.seller.to_account_info(),
            },
        ))?;
        let l = &mut ctx.accounts.listing;
        l.mint = ctx.accounts.mint.key();
        l.seller = ctx.accounts.seller.key();
        l.price = price;
        l.created_at = Clock::get()?.unix_timestamp;
        l.bump = ctx.bumps.listing;
        emit!(Listed { mint: l.mint, seller: l.seller, price });
        Ok(())
    }

    /// Изменить цену своего объявления.
    pub fn set_price(ctx: Context<SetPrice>, price: u64) -> Result<()> {
        check_price(price)?;
        let l = &mut ctx.accounts.listing;
        l.price = price;
        emit!(PriceChanged { mint: l.mint, price });
        Ok(())
    }

    /// Купить питомца. `price` — цена, которую видел покупатель: если продавец успел её поменять,
    /// сделка не пройдёт.
    pub fn buy(ctx: Context<Buy>, price: u64) -> Result<()> {
        let a = &ctx.accounts;
        require!(a.listing.price == price, MarketError::PriceChanged);
        require_keys_neq!(a.buyer.key(), a.listing.seller, MarketError::OwnListing);
        system_program::transfer(
            CpiContext::new(
                a.system_program.to_account_info(),
                system_program::Transfer { from: a.buyer.to_account_info(), to: a.seller.to_account_info() },
            ),
            price,
        )?;
        release(&a.listing, &a.mint, &a.vault, &a.buyer_token, &a.seller.to_account_info(), &a.token_program)?;
        emit!(Sold { mint: a.mint.key(), seller: a.seller.key(), buyer: a.buyer.key(), price });
        Ok(())
    }

    /// Снять с продажи: питомец возвращается продавцу.
    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        let a = &ctx.accounts;
        release(&a.listing, &a.mint, &a.vault, &a.seller_token, &a.seller.to_account_info(), &a.token_program)?;
        emit!(Cancelled { mint: a.mint.key(), seller: a.seller.key() });
        Ok(())
    }
}

fn check_price(price: u64) -> Result<()> {
    require!((MIN_PRICE..=MAX_PRICE).contains(&price), MarketError::BadPrice);
    Ok(())
}

/// Отдать NFT с хранения и закрыть пустой счёт. Подписывает PDA объявления.
fn release<'info>(
    listing: &Account<'info, Listing>,
    mint: &InterfaceAccount<'info, Mint>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    to: &InterfaceAccount<'info, TokenAccount>,
    seller: &AccountInfo<'info>,
    token_program: &Program<'info, Token2022>,
) -> Result<()> {
    let key = mint.key();
    let seeds: &[&[u8]] = &[LISTING_SEED, key.as_ref(), &[listing.bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: listing.to_account_info(),
            },
            &[seeds],
        ),
        1,
        0,
    )?;
    token_interface::close_account(CpiContext::new_with_signer(
        token_program.to_account_info(),
        CloseAccount {
            account: vault.to_account_info(),
            destination: seller.clone(),
            authority: listing.to_account_info(),
        },
        &[seeds],
    ))
}

#[account]
#[derive(InitSpace)]
pub struct Listing {
    pub mint: Pubkey,
    pub seller: Pubkey,
    /// Цена в лампортах.
    pub price: u64,
    pub created_at: i64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct List<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// Питомец основной игры: так на рынок не попадёт посторонний NFT.
    #[account(seeds = [glimmo::constants::PET_SEED, mint.key().as_ref()], bump = pet.bump, seeds::program = glimmo::ID)]
    pub pet: Box<Account<'info, Pet>>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = seller,
        token::token_program = token_program,
        constraint = seller_token.amount == 1 @ MarketError::NotOwner,
    )]
    pub seller_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init, payer = seller, space = 8 + Listing::INIT_SPACE, seeds = [LISTING_SEED, mint.key().as_ref()], bump)]
    pub listing: Box<Account<'info, Listing>>,
    /// Хранилище. Создать его заранее может кто угодно, поэтому init_if_needed: иначе чужой мешал бы продаже.
    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetPrice<'info> {
    pub seller: Signer<'info>,
    #[account(mut, has_one = seller @ MarketError::NotSeller, seeds = [LISTING_SEED, listing.mint.as_ref()], bump = listing.bump)]
    pub listing: Account<'info, Listing>,
}

#[derive(Accounts)]
pub struct Buy<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    /// CHECK: получает SOL, адрес сверяется с объявлением
    #[account(mut, address = listing.seller @ MarketError::NotSeller)]
    pub seller: UncheckedAccount<'info>,
    #[account(address = listing.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, close = seller, seeds = [LISTING_SEED, mint.key().as_ref()], bump = listing.bump)]
    pub listing: Box<Account<'info, Listing>>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = mint,
        associated_token::authority = buyer,
        associated_token::token_program = token_program,
    )]
    pub buyer_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Cancel<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(address = listing.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, close = seller, has_one = seller @ MarketError::NotSeller, seeds = [LISTING_SEED, mint.key().as_ref()], bump = listing.bump)]
    pub listing: Box<Account<'info, Listing>>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = mint,
        associated_token::authority = seller,
        associated_token::token_program = token_program,
    )]
    pub seller_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[event]
pub struct Listed {
    pub mint: Pubkey,
    pub seller: Pubkey,
    pub price: u64,
}

#[event]
pub struct PriceChanged {
    pub mint: Pubkey,
    pub price: u64,
}

#[event]
pub struct Sold {
    pub mint: Pubkey,
    pub seller: Pubkey,
    pub buyer: Pubkey,
    pub price: u64,
}

#[event]
pub struct Cancelled {
    pub mint: Pubkey,
    pub seller: Pubkey,
}

#[error_code]
pub enum MarketError {
    #[msg("Цена: от 0,001 до 1000 SOL")]
    BadPrice,
    #[msg("Яйцо продать нельзя, сначала вылупите питомца")]
    Egg,
    #[msg("Этот питомец не ваш")]
    NotOwner,
    #[msg("Это объявление другого игрока")]
    NotSeller,
    #[msg("Продавец изменил цену, посмотрите новую")]
    PriceChanged,
    #[msg("Это ваше объявление: его можно снять с продажи")]
    OwnListing,
}
