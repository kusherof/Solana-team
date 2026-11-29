#!/usr/bin/env bash
# Деплой Glimmo в devnet без ручных шагов (его запускает GitHub Actions, см. .github/workflows/glimmo-devnet.yml).
#  1. Берёт ключ деплоера из кэша или создаёт новый и набирает devnet SOL через airdrop.
#  2. Если программы по адресу из declare_id в devnet нет, создаёт новый адрес и прописывает его
#     в программу, Anchor.toml и IDL сайта. Если есть и наш ключ — её upgrade authority, обновляет код.
#  3. Собирает программу, деплоит, создаёт игру (devnet-init.ts) и пишет deployments/devnet.json.
# Можно запустить и у себя: RPC=<devnet RPC> bash scripts/devnet-deploy.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

RPC="${RPC:-https://api.devnet.solana.com}"
KEYS="${KEYS_DIR:-$HOME/.config/solana}"
DEPLOYER="$KEYS/id.json"
PROGRAM_KEY="$KEYS/glimmo-program.json"
mkdir -p "$KEYS"
solana config set --url "$RPC" --keypair "$DEPLOYER" >/dev/null
[ -f "$DEPLOYER" ] || solana-keygen new --no-bip39-passphrase --silent -o "$DEPLOYER"
ME="$(solana-keygen pubkey "$DEPLOYER")"
echo "Деплоер: $ME"

note() { echo "$1"; [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$1" >> "$GITHUB_STEP_SUMMARY" || true; }

OLD="$(grep -oP 'declare_id!\("\K[^"]+' programs/glimmo/src/lib.rs)"
authority_of() { solana program show "$1" --output json 2>/dev/null | grep -oP '"authority":\s*"\K[^"]+' || true; }

AUTH="$(authority_of "$OLD")"
if [ -z "$AUTH" ]; then
  # Программы по старому адресу в devnet нет: создаём (или берём из кэша) ключ нового адреса
  [ -f "$PROGRAM_KEY" ] || solana-keygen new --no-bip39-passphrase --silent -o "$PROGRAM_KEY"
  PID="$(solana-keygen pubkey "$PROGRAM_KEY")"
  AUTH="$(authority_of "$PID")"
  if [ -n "$AUTH" ] && [ "$AUTH" != "$ME" ]; then
    echo "::error::Адрес $PID уже занят чужой программой"; exit 1
  fi
  MODE=$([ -n "$AUTH" ] && echo upgrade || echo new)
  if [ "$PID" != "$OLD" ]; then
    sed -i "s/$OLD/$PID/g" programs/glimmo/src/lib.rs Anchor.toml app/src/idl/glimmo.json app/src/idl/glimmo.ts
  fi
elif [ "$AUTH" = "$ME" ]; then
  PID="$OLD"; MODE=upgrade
else
  note "Программа $OLD уже в devnet (upgrade authority $AUTH), обновлять её этим ключом нельзя. Пропускаю деплой."
  exit 0
fi
echo "Программа: $PID, режим: $MODE"

cargo build-sbf --manifest-path programs/glimmo/Cargo.toml --sbf-out-dir target/deploy
SO=target/deploy/glimmo.so
if [ "$MODE" = upgrade ]; then
  # Код не менялся — обновлять нечего
  solana program dump "$PID" /tmp/glimmo-onchain.so >/dev/null
  if cmp -s <(head -c "$(stat -c %s "$SO")" /tmp/glimmo-onchain.so) "$SO"; then
    note "Код программы в devnet уже актуален."
    MODE=same
  fi
fi

if [ "$MODE" != same ]; then
  # Нужно: аренда буфера + аренда данных программы (при обновлении только буфер) и запас на комиссии
  LEN="$(stat -c %s "$SO")"
  RENT="$(solana rent "$((LEN + 45))" --lamports | grep -oP '\d+')"
  [ "$MODE" = new ] && NEED=$(( 2 * RENT + 300000000 )) || NEED=$(( RENT + 300000000 ))
  bal() { solana balance "$ME" --lamports | grep -oP '^\d+'; }
  note "Деплоеру нужно $((NEED / 1000000)) mSOL devnet. Адрес для пополнения: $ME"
  # Кран devnet часто не даёт SOL серверам GitHub, поэтому ещё и ждём перевода (faucet.solana.com или Phantom) до 50 минут
  for i in $(seq 1 100); do
    B="$(bal)"
    [ "$B" -ge "$NEED" ] && break
    if [ "$i" -le 6 ]; then for amt in 5 2 1; do solana airdrop "$amt" "$ME" >/dev/null 2>&1 && break; done || true; fi
    [ $((i % 10)) -eq 1 ] && echo "Жду devnet SOL на $ME: есть $((B / 1000000)) из $((NEED / 1000000)) mSOL"
    sleep 30
  done
  B="$(bal)"
  if [ "$B" -lt "$NEED" ]; then
    note "Не хватило devnet SOL: на $ME сейчас $((B / 1000000)) mSOL, нужно $((NEED / 1000000)) mSOL. Кран devnet ограничивает выдачу, пополните адрес на faucet.solana.com и перезапустите workflow (ключ сохраняется в кэше)."
    exit 1
  fi
  if [ "$MODE" = new ]; then
    solana program deploy "$SO" --program-id "$PROGRAM_KEY" --upgrade-authority "$DEPLOYER" --use-rpc --max-sign-attempts 60 --with-compute-unit-price 10000
  else
    solana program deploy "$SO" --program-id "$PID" --upgrade-authority "$DEPLOYER" --use-rpc --max-sign-attempts 60 --with-compute-unit-price 10000
  fi
fi

# Создать игру (или обновить параметры)
mkdir -p target/idl target/types
cp app/src/idl/glimmo.json target/idl/glimmo.json
cp app/src/idl/glimmo.ts target/types/glimmo.ts
ANCHOR_PROVIDER_URL="$RPC" ANCHOR_WALLET="$DEPLOYER" npx ts-node scripts/devnet-init.ts
note "Glimmo в devnet: https://explorer.solana.com/address/$PID?cluster=devnet"
echo "PID=$PID" >> "${GITHUB_OUTPUT:-/dev/null}"
