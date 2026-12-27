#!/usr/bin/env bash
# Read-only Ubuntu/WSL upgrade progress checker. Requires no sudo.
# Usage: bash tools/check-ubuntu-upgrade.sh
set -u

echo "=== Ubuntu upgrade check — $(date) ==="

if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "Distro : ${PRETTY_NAME:-unknown} (${VERSION_CODENAME:-unknown})"
else
  echo "Distro : unknown"
fi
echo "Kernel : $(uname -r)"
echo "glibc  : $(ldd --version 2>/dev/null | head -1)"

echo
echo "--- Upgrade / package processes ---"
procs=$(ps -eo pid,etime,pcpu,pmem,cmd | grep -E \
  '[d]o-release-upgrade|[d]ist-upgrade|[u]buntu-release-upgrader|[a]pt(-get)? |[d]pkg |[u]nattended-upgr|[n]eedrestart' || true)
if [ -n "$procs" ]; then
  echo "$procs"
else
  echo "No upgrade or package process found."
fi

echo
echo "--- Package locks ---"
found_lock=0
for lock in /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock \
  /var/cache/apt/archives/lock /var/lib/apt/lists/lock; do
  if [ -e "$lock" ]; then
    if command -v fuser >/dev/null 2>&1; then
      holders=$(fuser "$lock" 2>/dev/null || true)
      if [ -n "$holders" ]; then
        echo "LOCKED $lock -> holder(s):$holders"
        found_lock=1
      fi
    fi
  fi
done
if [ "$found_lock" -eq 0 ]; then
  echo "No active lock holders detected (or fuser unavailable)."
fi

echo
echo "--- Broken/incomplete packages (dpkg --audit) ---"
audit=$(dpkg --audit 2>&1 || true)
if [ -n "$audit" ]; then
  echo "$audit" | head -20
else
  echo "dpkg audit clean."
fi

echo
echo "--- snapd check (Ubuntu release upgrader TPM/FDE quirk uses snap) ---"
if command -v snap >/dev/null 2>&1; then
  snap_out=$(timeout 5 snap list 2>&1)
  snap_status=$?
  if [ "$snap_status" -eq 0 ]; then
    echo "snap list OK"
  elif [ "$snap_status" -eq 124 ]; then
    echo "snap list TIMED OUT after 5s (snapd is not responding in WSL)."
    echo "This can make do-release-upgrade crash in DistUpgradeQuirks._test_and_fail_on_tpm_fde."
  else
    echo "snap list FAILED (exit $snap_status): $(echo "$snap_out" | head -2 | tr '\n' ' ')"
    echo "This can make do-release-upgrade crash in DistUpgradeQuirks._test_and_fail_on_tpm_fde."
  fi
else
  echo "snap command not installed"
fi

echo
echo "--- dist-upgrade log (/var/log/dist-upgrade/main.log) ---"
for log in /var/log/dist-upgrade/main.log /var/log/dist-upgrade/apt.log; do
  if [ -r "$log" ]; then
    echo "== $log (last 14 lines) =="
    tail -n 14 "$log" | cut -c1-240
    if grep -Eq 'Traceback|CalledProcessError|ERROR' "$log"; then
      echo "-- last error/traceback lines --"
      grep -E 'Traceback|CalledProcessError|ERROR|Error' "$log" | tail -n 6 | cut -c1-240
    fi
  else
    echo "$log not readable/present"
  fi
done

echo
echo "--- Recent APT history (summary only) ---"
if [ -r /var/log/apt/history.log ]; then
  grep -E '^(Start-Date|End-Date|Commandline):' /var/log/apt/history.log | tail -n 12 | cut -c1-200
else
  echo "/var/log/apt/history.log not readable/present"
fi

echo
echo "--- Reboot required? ---"
if [ -e /var/run/reboot-required ]; then
  echo "YES: /var/run/reboot-required exists"
  [ -r /var/run/reboot-required.pkgs ] && sort -u /var/run/reboot-required.pkgs
else
  echo "No /var/run/reboot-required flag."
fi

echo
echo "--- Upgradable packages (quick apt cache check) ---"
if command -v apt >/dev/null 2>&1; then
  apt list --upgradable 2>/dev/null | sed -n '2,$p' | wc -l | awk '{print $1 " upgradable package(s) listed by apt cache"}'
fi

echo
echo "--- WSL distros (if powershell.exe is available) ---"
if command -v powershell.exe >/dev/null 2>&1; then
  powershell.exe -NoProfile -Command "wsl.exe -l -v" 2>/dev/null | tr -d '\0\r' | sed '/^$/d'
else
  echo "powershell.exe not available from this shell."
fi

echo
echo "Tip: a healthy untouched WSL should show no upgrade process, no locks, and clean dpkg audit."
echo "After an upgrade, run 'wsl --shutdown' in Windows PowerShell and reopen Ubuntu."
