#!/usr/bin/env bash
# Интеграционные тесты на чистом локальном валидаторе
# (то же, что `anchor test`, но не зависит от порт-чекера anchor).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# Адрес программы берём из declare_id: он совпадает с devnet, ключ программы для тестов не нужен
PID="$(grep -oP 'declare_id!\("\K[^"]+' programs/glimmo/src/lib.rs)"
SOCIAL="$(grep -oP 'declare_id!\("\K[^"]+' programs/glimmo_social/src/lib.rs)"
MARKET="$(grep -oP 'declare_id!\("\K[^"]+' programs/glimmo_market/src/lib.rs)"
anchor build
LEDGER="$(mktemp -d)"
solana-test-validator --reset --quiet --ledger "$LEDGER" \
  --upgradeable-program "$PID" target/deploy/glimmo.so "$(solana-keygen pubkey ~/.config/solana/id.json)" \
  --bpf-program "$SOCIAL" target/deploy/glimmo_social.so \
  --bpf-program "$MARKET" target/deploy/glimmo_market.so \
  > "$LEDGER/validator.log" 2>&1 &
VPID=$!
trap 'kill $VPID 2>/dev/null || true' EXIT
for i in $(seq 1 30); do
  solana -u http://127.0.0.1:8899 cluster-version >/dev/null 2>&1 && break
  sleep 1
done
anchor test --skip-build --skip-local-validator --skip-deploy
