#!/usr/bin/env bash
# Ключи деплоера (право обновлять программы в devnet) лежат в репозитории только зашифрованными:
# deployments/deployer-keys.gpg, AES-256, пароль — секрет репозитория GLIMMO_KEY_PASS.
#   KEY_PASS=… bash scripts/deploy-keys.sh open   — расшифровать в ~/.config/solana
#   KEY_PASS=… bash scripts/deploy-keys.sh seal   — зашифровать обратно, если ключи изменились
# Для mainnet этого мало: там право обновления должно быть у аппаратного кошелька или мультиподписи.
set -euo pipefail
cd "$(dirname "$0")/.."
KEYS="${KEYS_DIR:-$HOME/.config/solana}"
FILE="${KEYS_FILE:-deployments/deployer-keys.gpg}"
if [ "${#KEY_PASS}" -lt 24 ]; then
  echo "::error::Пароль GLIMMO_KEY_PASS короче 24 символов: зашифрованный файл виден всем, короткий пароль можно подобрать"
  exit 1
fi
umask 077
mkdir -p "$KEYS"
gpgq() { gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 "$@" 3<<<"$KEY_PASS"; }
sum() { (cd "$1" && find . -name '*.json' -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum); }

case "${1:-}" in
  open)
    [ -f "$FILE" ] || { echo "Зашифрованных ключей ещё нет"; exit 0; }
    # неверный пароль или испорченный файл остановят деплой, файл останется как был
    gpgq --decrypt "$FILE" | tar -xz -C "$KEYS"
    echo "Ключи расшифрованы"
    ;;
  seal)
    TMP="$(mktemp -d)"
    trap 'rm -rf "$TMP"' EXIT
    [ -f "$KEYS/id.json" ] || { echo "Ключей нет, шифровать нечего"; exit 0; }
    if [ -f "$FILE" ]; then
      mkdir "$TMP/old"
      gpgq --decrypt "$FILE" | tar -xz -C "$TMP/old"
      [ "$(sum "$TMP/old")" = "$(sum "$KEYS")" ] && { echo "Ключи не менялись"; exit 0; }
    fi
    (cd "$KEYS" && find . -name '*.json' -type f -print0 | sort -z | tar -cz --null -T -) > "$TMP/keys.tgz"
    gpgq --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 -o "$TMP/keys.gpg" "$TMP/keys.tgz"
    # сначала убеждаемся, что файл открывается, и только потом заменяем старый
    mkdir "$TMP/new"
    gpgq --decrypt "$TMP/keys.gpg" | tar -xz -C "$TMP/new"
    [ "$(sum "$TMP/new")" = "$(sum "$KEYS")" ] || { echo "::error::Проверка шифрования не прошла"; exit 1; }
    mkdir -p "$(dirname "$FILE")"
    install -m 644 "$TMP/keys.gpg" "$FILE"
    echo "Ключи зашифрованы в $FILE"
    ;;
  *) echo "Использование: deploy-keys.sh open|seal"; exit 2 ;;
esac
