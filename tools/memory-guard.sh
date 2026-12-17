# Shared crash guard for queued builds, releases and the read-only sweep. Bash and zsh.
read_memory_guard() {
  memory_free_percent=$(memory_pressure | awk -F': ' '/free percentage/{print int($2)}')
  swap_used_mb=$(sysctl -n vm.swapusage | awk '{print int($6)}')
  memory_free_percent=${memory_free_percent:-100}
  swap_used_mb=${swap_used_mb:-0}
}
is_memory_low() { [ "$memory_free_percent" -lt 10 ]; }
is_swap_high() { [ "$swap_used_mb" -gt 20000 ]; }
is_memory_blocked() { is_memory_low || is_swap_high; }

# Read-only preflight for new simulator boots. Never block shutdown or inspection.
if [ "${BASH_SOURCE[0]:-}" = "$0" ] && [ "${1:-}" = "--simulator" ]; then
  read_memory_guard
  if is_memory_blocked; then
    echo "Simulator boot deferred. Memory ${memory_free_percent}% free, swap ${swap_used_mb} MB. Retry at 10% free or more and at most 20000 MB swap." >&2
    exit 1
  fi
fi
