#!/usr/bin/env bash
# Start a local validator with the *mainnet* pm-AMM binary and Metaplex Token Metadata.
# Programs are dumped (read-only RPC call) into fixtures/ on first run; nothing is sent to mainnet.
#   bash scripts/local-validator.sh            # foreground
#   bash scripts/local-validator.sh --bg       # background, logs to .validator/validator.out; stop with: kill $(cat .validator/validator.pid)
set -euo pipefail
cd "$(dirname "$0")/.."
PM_AMM=GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
METAPLEX=metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s
DUMP_URL=${DUMP_URL:-mainnet-beta}
RPC_PORT=${RPC_PORT:-8999}  # not 8899, so it never collides with another local validator
mkdir -p fixtures
[ -s fixtures/pm_amm.so ] || solana program dump -u "$DUMP_URL" "$PM_AMM" fixtures/pm_amm.so
[ -s fixtures/mpl_token_metadata.so ] || solana program dump -u "$DUMP_URL" "$METAPLEX" fixtures/mpl_token_metadata.so
sha256sum fixtures/pm_amm.so

ARGS=(--reset --ledger test-ledger --quiet
  --bpf-program "$PM_AMM" fixtures/pm_amm.so
  --bpf-program "$METAPLEX" fixtures/mpl_token_metadata.so
  --rpc-port "$RPC_PORT" --faucet-port "$((RPC_PORT+1010))" --dynamic-port-range "$((RPC_PORT+2001))-$((RPC_PORT+2030))" --limit-ledger-size 50000000)

if [ "${1:-}" = "--bg" ]; then
  mkdir -p .validator
  nohup solana-test-validator "${ARGS[@]}" > .validator/validator.out 2>&1 &
  echo $! > .validator/validator.pid
  for i in $(seq 1 60); do
    if solana -u http://127.0.0.1:$RPC_PORT cluster-version >/dev/null 2>&1; then echo "validator up (pid $(cat .validator/validator.pid))"; exit 0; fi
    sleep 1
  done
  echo "validator did not start; see .validator/validator.out" >&2; exit 1
else
  exec solana-test-validator "${ARGS[@]}"
fi
