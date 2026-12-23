#!/usr/bin/env bash
# Деплой программ Glimmo в devnet без ручных шагов (его запускает GitHub Actions, см. .github/workflows/glimmo-devnet.yml).
# PROGRAM=glimmo (игра, по умолчанию), PROGRAM=glimmo_social (друзья и чат) или PROGRAM=glimmo_market (рынок).
#  1. Берёт ключ деплоера (scripts/deploy-keys.sh) или создаёт новый и набирает devnet SOL через airdrop.
#  2. Если программы по адресу из declare_id в devnet нет, создаёт новый адрес и прописывает его
#     в программу, Anchor.toml и IDL сайта. Если есть и наш ключ — её upgrade authority, обновляет код.
#  3. Собирает программу, деплоит, создаёт игру (devnet-init.ts) и пишет deployments/devnet.json.
# Можно запустить и у себя: RPC=<devnet RPC> PROGRAM=glimmo bash scripts/devnet-deploy.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

RPC="${RPC:-https://api.devnet.solana.com}"
KEYS="${KEYS_DIR:-$HOME/.config/solana}"
DEPLOYER="$KEYS/id.json"
PROGRAM="${PROGRAM:-glimmo}"
PROGRAM_KEY="$KEYS/$PROGRAM-program.json"
LIB="programs/$PROGRAM/src/lib.rs"
mkdir -p "$KEYS"
solana config set --url "$RPC" --keypair "$DEPLOYER" >/dev/null
[ -f "$DEPLOYER" ] || solana-keygen new --no-bip39-passphrase --silent -o "$DEPLOYER"
ME="$(solana-keygen pubkey "$DEPLOYER")"
echo "Деплоер: $ME"

note() { echo "$1"; [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$1" >> "$GITHUB_STEP_SUMMARY" || true; }

OLD="$(grep -oP 'declare_id!\("\K[^"]+' "$LIB")"
# Пусто — программы нет. Сбой сети за это не принимаем, иначе вместо обновления появился бы новый адрес
authority_of() {
  local out
  for _ in 1 2 3 4 5; do
    if out="$(solana program show "$1" --output json 2>&1)"; then
      grep -oP '"authority":\s*"\K[^"]+' <<<"$out" || echo none
      return 0
    fi
    grep -q "Unable to find the account" <<<"$out" && return 0
    sleep "${RETRY_SLEEP:-10}"
  done
  echo "::error::Devnet не ответил, есть ли программа $1: $out" >&2
  return 1
}

AUTH="$(authority_of "$OLD")"
if [ -z "$AUTH" ]; then
  # Программы по старому адресу в devnet нет: создаём (или берём сохранённый) ключ нового адреса
  [ -f "$PROGRAM_KEY" ] || solana-keygen new --no-bip39-passphrase --silent -o "$PROGRAM_KEY"
  PID="$(solana-keygen pubkey "$PROGRAM_KEY")"
  AUTH="$(authority_of "$PID")"
  if [ -n "$AUTH" ] && [ "$AUTH" != "$ME" ]; then
    echo "::error::Адрес $PID уже занят чужой программой"; exit 1
  fi
  MODE=$([ -n "$AUTH" ] && echo upgrade || echo new)
  if [ "$PID" != "$OLD" ]; then
    sed -i "s/$OLD/$PID/g" "$LIB" Anchor.toml "app/src/idl/$PROGRAM.json" "app/src/idl/$PROGRAM.ts"
  fi
elif [ "$AUTH" = "$ME" ]; then
  PID="$OLD"; MODE=upgrade
else
  note "Программа $OLD уже в devnet (upgrade authority $AUTH), обновлять её этим ключом нельзя. Пропускаю деплой."
  exit 0
fi
echo "Программа $PROGRAM: $PID, режим: $MODE"

cargo build-sbf --manifest-path "programs/$PROGRAM/Cargo.toml" --sbf-out-dir target/deploy
SO="target/deploy/$PROGRAM.so"
if [ "$MODE" = upgrade ]; then
  # Код не менялся — обновлять нечего
  solana program dump "$PID" "/tmp/$PROGRAM-onchain.so" >/dev/null
  if cmp -s <(head -c "$(stat -c %s "$SO")" "/tmp/$PROGRAM-onchain.so") "$SO"; then
    note "Код программы $PROGRAM в devnet уже актуален."
    MODE=same
  fi
fi

if [ "$MODE" != same ]; then
  # Буфер с постоянным ключом: при сбое запись продолжается с того же места, SOL в буфере не теряются
  BUFFER="$KEYS/$PROGRAM-buffer.json"
  [ -f "$BUFFER" ] || solana-keygen new --no-bip39-passphrase --silent -o "$BUFFER"
  BUF_ADDR="$(solana-keygen pubkey "$BUFFER")"
  # Старые буферы от прерванных попыток закрываем, их SOL возвращаются деплоеру
  for b in $(solana program show --buffers --output json 2>/dev/null | grep -oP '"address":\s*"\K[^"]+' || true); do
    [ "$b" = "$BUF_ADDR" ] || solana program close "$b" --bypass-warning >/dev/null 2>&1 || true
  done
  # Нужно: аренда буфера + аренда данных программы (при обновлении только буфер) и запас на комиссии
  LEN="$(stat -c %s "$SO")"
  RENT="$(solana rent "$((LEN + 45))" --lamports | grep -oP '\d+')"
  [ "$MODE" = new ] && NEED=$(( 2 * RENT + 300000000 )) || NEED=$(( RENT + 300000000 ))
  # Если буфер уже частично записан, его SOL уже лежат в нём
  BB="$(solana balance "$BUF_ADDR" --lamports 2>/dev/null | grep -oP '^\d+' || echo 0)"
  NEED=$(( NEED - BB ))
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
    note "Не хватило devnet SOL: на $ME сейчас $((B / 1000000)) mSOL, нужно $((NEED / 1000000)) mSOL. Кран devnet ограничивает выдачу, пополните адрес на faucet.solana.com и перезапустите workflow (ключ сохраняется зашифрованным)."
    exit 1
  fi
  TARGET=$([ "$MODE" = new ] && echo "$PROGRAM_KEY" || echo "$PID")
  ok=""
  for attempt in 1 2 3 4 5 6; do
    # Чередуем отправку через TPU и через RPC: публичный RPC ограничивает частоту запросов
    EXTRA=$([ $((attempt % 2)) -eq 0 ] && echo "--use-rpc" || echo "")
    if solana program deploy "$SO" --program-id "$TARGET" --buffer "$BUFFER" --upgrade-authority "$DEPLOYER" \
      $EXTRA --max-sign-attempts 100 --with-compute-unit-price 20000; then ok=1; break; fi
    echo "Попытка $attempt не удалась, продолжаю запись буфера"
    sleep 20
  done
  [ -n "$ok" ] || { note "Деплой не прошёл за 6 попыток (сеть devnet перегружена). Перезапустите workflow: запись продолжится с того же места."; exit 1; }
  rm -f "$BUFFER"
fi

if [ "$PROGRAM" = glimmo ]; then
  # Создать игру (или обновить параметры)
  mkdir -p target/idl target/types
  cp app/src/idl/glimmo.json target/idl/glimmo.json
  cp app/src/idl/glimmo.ts target/types/glimmo.ts
  ANCHOR_PROVIDER_URL="$RPC" ANCHOR_WALLET="$DEPLOYER" npx ts-node scripts/devnet-init.ts
else
  # Записать адрес программы в deployments/devnet.json
  node -e 'const f="deployments/devnet.json";const fs=require("fs");const d=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):{};d.programs=d.programs||{};d.programs[process.argv[1]]=process.argv[2];fs.writeFileSync(f,JSON.stringify(d,null,2)+"\n")' "$PROGRAM" "$PID"
fi
note "$PROGRAM в devnet: https://explorer.solana.com/address/$PID?cluster=devnet"
echo "PID_$PROGRAM=$PID" >> "${GITHUB_OUTPUT:-/dev/null}"
