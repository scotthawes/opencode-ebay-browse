#!/bin/sh
# Store eBay Browse API App ID / Cert ID in macOS Keychain.
# Run this yourself in Terminal so security can prompt without echoing secrets:
#   sh scripts/ebay-browse-auth.sh              # Production keyset
#   sh scripts/ebay-browse-auth.sh --sandbox    # Sandbox keyset
set -eu

SERVICE="opencode-ebay-browse"
ENV_NAME="production"
if [ "${1:-}" = "--sandbox" ]; then
  ENV_NAME="sandbox"
fi

if [ "$ENV_NAME" = "sandbox" ]; then
  LABEL="Sandbox"
  ID_ACCOUNT="sandbox-client-id"
  SECRET_ACCOUNT="sandbox-client-secret"
  STATUS_ARGS="--env sandbox"
  KEY_HINT="2. Use the Sandbox keyset (not Production)"
  SANDBOX_NOTE="Note: Sandbox Browse API returns test/synthetic data, not live UK listings."
else
  LABEL="Production"
  ID_ACCOUNT="client-id"
  SECRET_ACCOUNT="client-secret"
  STATUS_ARGS=""
  KEY_HINT="2. Use the Production keyset (not Sandbox)"
  SANDBOX_NOTE=""
fi

if ! command -v security >/dev/null 2>&1; then
  echo "This setup uses macOS Keychain and the 'security' command." >&2
  exit 1
fi

echo "eBay Browse API credential setup ($LABEL)"
echo "1. Sign in at https://developer.ebay.com/my/keys"
echo "$KEY_HINT"
echo "3. Copy the App ID (Client ID) and Cert ID (Client Secret)"
echo "   The Dev ID and any Redirect URL / RuName are not needed for Browse API."
[ -n "$SANDBOX_NOTE" ] && echo "$SANDBOX_NOTE" || true
echo

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

printf '%s App ID (Client ID): ' "$LABEL"
IFS= read -r CLIENT_ID
if [ -z "$CLIENT_ID" ]; then
  echo "Client ID cannot be empty." >&2
  exit 1
fi

# The client ID is not secret; the secret is entered at security's hidden prompt.
/usr/bin/security add-generic-password -U -a "$ID_ACCOUNT" -s "$SERVICE" -w "$CLIENT_ID"
printf '%s\n' "Paste the $LABEL Cert ID (Client Secret) at the hidden Keychain prompt."
/usr/bin/security add-generic-password -U -a "$SECRET_ACCOUNT" -s "$SERVICE" -w

echo
echo "Stored service '$SERVICE' with accounts '$ID_ACCOUNT' and '$SECRET_ACCOUNT'."
echo "Checking OAuth (no token or secret will be printed)..."
"$SCRIPT_DIR/ebay-browse.mjs" status $STATUS_ARGS || {
  echo "Status check failed; check that both $LABEL values were entered correctly." >&2
  exit 1
}
