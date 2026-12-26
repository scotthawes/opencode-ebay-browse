#!/bin/sh
# Store eBay Browse API Production App ID / Cert ID in macOS Keychain.
# Run this yourself in Terminal so security can prompt without echoing secrets:
#   sh scripts/ebay-browse-auth.sh
set -eu

SERVICE="opencode-ebay-browse"

if ! command -v security >/dev/null 2>&1; then
  echo "This setup uses macOS Keychain and the 'security' command." >&2
  exit 1
fi

echo "eBay Browse API credential setup"
echo "1. Sign in at https://developer.ebay.com/my/keys"
echo "2. Use the Production keyset (not Sandbox)"
echo "3. Copy the App ID (Client ID) and Cert ID (Client Secret)"
echo "   The Dev ID and any Redirect URL / RuName are not needed for Browse API."
echo

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

printf 'Production App ID (Client ID): '
IFS= read -r CLIENT_ID
if [ -z "$CLIENT_ID" ]; then
  echo "Client ID cannot be empty." >&2
  exit 1
fi

# The client ID is not secret; the secret is entered at security's hidden prompt.
/usr/bin/security add-generic-password -U -a client-id -s "$SERVICE" -w "$CLIENT_ID"
printf '%s\n' "Paste the Production Cert ID (Client Secret) at the hidden Keychain prompt."
/usr/bin/security add-generic-password -U -a client-secret -s "$SERVICE" -w

echo
echo "Stored service '$SERVICE' with accounts 'client-id' and 'client-secret'."
echo "Checking OAuth (no token or secret will be printed)..."
"$SCRIPT_DIR/ebay-browse.mjs" status || {
  echo "Status check failed; check that both Production values were entered correctly." >&2
  exit 1
}
