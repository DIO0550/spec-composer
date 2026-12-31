#!/usr/bin/env bash
# 実装と PR 作成に進む前に、対象の Issue に経過が残っているかを検査する。
set -uo pipefail
input="$(cat)"
[[ "$input" == *implementer* || "$input" == *pr* || "$input" == *pull* ]] || exit 0
hook_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$hook_dir/lib/pre-tool-use-deny.sh"
IFS= read -r -d '' origin_url < <(git -C "$hook_dir/../.." config --null --get-all remote.origin.url 2>/dev/null) || true
if ! report="$(python3 "$hook_dir/lib/issue_progress.py" --origin-url "$origin_url" <<<"$input")"; then
  print_deny "${report:-Issue の経過を確認できませんでした。}"
fi
