#!/usr/bin/env bash
# 実際の PreToolUse 入力に対し、Issue の個別投稿の順序と到達点を確かめる。
set -uo pipefail

# PR の閉鎖先を検査する判定表でも同じ応答を使う。
if [ "${1:-}" = --rest-fixture ]; then
  cat <<'PY'
import io
import json
import os
import re
import urllib.request
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

session = "セッション: URL未発行（Codex）"
verify = """
| 完了条件 | 初期状態・入力・操作 | 期待結果 | 対象版・実測 | 証拠 | 判定・残り |
| --- | --- | --- | --- | --- | --- |
| 着手 | なし | 拒否 | v1 拒否 | 実測ログ | 確認済み |
| 計画 | 更新 | 拒否 | v1 拒否 | 実測ログ | 確認済み |"""
posts = {
    "combined": "計画 v1\n検査を追加する。\n## 報告（フェーズ 5）\n実装済み",
    "no-count": "検証の採否（フェーズ 4）\n指摘なし",
    "no-evidence": "報告（フェーズ 6）\n" + verify.replace("実測ログ", "", 1),
    "no-rows": "報告（フェーズ 6）\n" + verify.rsplit("\n", 2)[0],
    "no-table": "報告（フェーズ 6）\n全件確認済み",
    "hidden-start": "着手\n<!-- 下書き -->",
    "hidden-plan": "計画 v1\n<!-- 下書き\n    -->",
    "code-plan": "計画 v1\n```sh\nbash check.sh\n```",
    "short-row": "報告（フェーズ 6）\n" + verify + "\n| 計画 |",
    "extra-cell": "報告（フェーズ 6）\n" + verify + "|",
    "start": "着手\nIssue の経過を検査する。",
    "plan": "計画 v1\n実装前に着手と計画の有無を調べる。",
    "empty": "計画 v1",
    "replan": "計画 v2\n再計画時には検証の順序も調べる。",
    "four": "検証の採否（フェーズ 4）\n採用: 0 件",
    "six": "検証の採否（フェーズ 6）\n採用: 0 件",
    "fix4": "検証の採否（フェーズ 4）\n採用: 1 件",
    "fix6": "検証の採否（フェーズ 6）\n採用: 1 件",
    "verify": "報告（フェーズ 6）\n" + verify,
    "pending": "報告（フェーズ 6）\n" + verify.replace("確認済み", "未確認", 1),
}
complete = "start plan four six verify"

def comment(key):
    if key.startswith("spaced-"):
        return comment(key.removeprefix("spaced-")).replace("\n", "  \n", 1)
    if key == "invalid-session":
        return comment("plan").replace(session, "セッション: 不明")
    heading, _, text = posts[key].partition("\n")
    return f"## {heading}\n{session}\n\n{text}"

def comments(number):
    sequence = os.environ["PROGRESS_CASE"]
    if sequence in {"mixed-body", "short-count", "other-repo"}:
        sequence = complete
    if sequence in {"pages", "late-plan", "second-missing"}:
        if number == 2:
            return [] if sequence == "second-missing" else list(map(comment, complete.split()))
        last = comment("replan") if sequence == "late-plan" else "補足"
        return list(map(comment, complete.split())) + ["補足"] * 95 + [last]
    return list(map(comment, sequence.split()))

def urlopen(target, *args, **kwargs):
    url = target.full_url if isinstance(target, urllib.request.Request) else target
    parsed = urlsplit(url)
    repo = os.environ.get("GITHUB_REPOSITORY", "acme/widgets").lower()
    scenario = os.environ["PROGRESS_CASE"]
    other = scenario == "other-repo" and url.startswith("https://api.github.com/repos/acme/other/")
    if other:
        repo = "acme/other"
    base = f"https://api.github.com/repos/{repo}/issues/"
    match = re.fullmatch(re.escape(base) + r"([12])(/comments)?", url.split("?")[0].lower())
    if not match or os.environ["PROGRESS_CASE"] == "error":
        raise HTTPError(url, 503, "fixture", {}, None)
    number = int(match[1])
    bodies = comments(number)
    if other:
        bodies = []
    issue_url = base + str(number)
    result = {"number": number, "url": issue_url, "body": "目的", "comments": len(bodies)}
    if scenario == "mixed-body":
        result["body"] += "\n\n## 計画 v1"
    if scenario == "short-count":
        result["comments"] += 1
    page = int(parse_qs(parsed.query).get("page", ["1"])[0])
    if match[2]:
        result = [{"id": i, "body": body, "issue_url": issue_url} for i, body in enumerate(bodies, 1)]
        result = result[(page - 1) * 100:page * 100]
    response = io.BytesIO(json.dumps(result).encode())
    response.headers = {}
    if match[2] and len(bodies) > page * 100:
        response.headers["Link"] = f'<{issue_url}/comments?per_page=100&page={page+1}>; rel="next"'
    return response

urllib.request.urlopen = urlopen
PY
  exit $?
fi

lib_dir="$(cd "$(dirname "$0")" && pwd)"
. "$lib_dir/cases-report.sh"
. "$lib_dir/cases-fixtures.sh"
fixture_dir="$(mktemp -d)" || exit 1
trap 'rm -rf -- "$fixture_dir"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_CONFIG GIT_CONFIG_PARAMETERS GH_HOST GH_REPO
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_COUNT=0
git init -q "$fixture_dir" &&
  git -C "$fixture_dir" remote add origin https://github.com/acme/widgets.git &&
  bash "$0" --rest-fixture >"$fixture_dir/sitecustomize.py" || exit 1
copy_repo_files "$fixture_dir" .claude/hooks/block-issue-progress.sh \
  .claude/hooks/lib/issue_progress.py .claude/hooks/lib/issue-comment-format-violations.py \
  .claude/hooks/lib/issue-flow-kind-violations.py .claude/hooks/lib/pre-tool-use-deny.sh \
  .github/scripts/lib/detector-precondition.sh .github/scripts/lib/detector-report.sh || exit 1
export PYTHONPATH="$fixture_dir" PYTHONDONTWRITEBYTECODE=1 GH_TOKEN=fixture GITHUB_REPOSITORY=acme/widgets

cases_before=$cases_reported
while IFS='|' read -r expected sequence tool label input; do
  payload="$(jq -nc --arg tool "$tool" --arg cwd "$fixture_dir" --arg input "$input" '
    {tool_name: $tool, cwd: $cwd, tool_input:
      (if $tool == "Bash" then {command: $input} else ($input | fromjson) end)}')" || exit 1
  decision="$(PROGRESS_CASE="$sequence" hook_verdict_by_permission "$fixture_dir/.claude/hooks/block-issue-progress.sh" <<<"$payload")"
  report "$expected" "$decision" "$label"
done <<'PROGRESS'
deny|plan four|Agent|着手の欠落を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start four|Task|計画の欠落を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start empty four|Agent|計画本文の欠落を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan|Agent|計画検証の欠落を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|plan start four|Task|逆順を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four replan|Agent|再計画後の古い検証を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four fix4|Agent|計画検証で採用ありを止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|error|Task|取得失敗を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
pass|start plan four|Task|実装前の正順を通す|{"subagent_type":"implementer","prompt":"Issue: #1"}
pass|start plan fix4 replan four|Agent|再計画後の再検証を通す|{"subagent_type":"implementer","prompt":"Issue: #1"}
pass|error|Agent|検証担当は対象外|{"subagent_type":"plan-reviewer","prompt":"Issue: #1"}
deny|start plan four verify|Bash|実装検証の欠落を止める|gh pr create -b 'Closes #1'
deny|start plan four six|mcp__github__create_pull_request|Verify の欠落を止める|{"owner":"acme","repo":"widgets","body":"Closes #1"}
deny|start plan four six fix6 verify|Bash|実装検証で採用ありを止める|gh pr create -b 'Closes #1'
deny|start plan four six pending|Bash|未確認行ありを止める|gh pr create -b 'Closes #1'
deny|start plan four six verify six|Bash|再検証前の古い Verify を止める|gh pr create -b 'Closes #1'
deny|second-missing|Bash|複数先の一部不備を止める|gh pr create -b 'Closes #1, Closes #2'
pass|start plan four six verify|Bash|PR 前の正順を通す|gh pr create -b 'Closes #1'
pass|start plan four six verify|mcp__github__create_pull_request|MCP の正順を通す|{"owner":"acme","repo":"widgets","body":"Closes #1"}
pass|error|Bash|別 repo の PR は対象外|gh pr create -R someone/elsewhere -b 'Closes #1'
deny|hidden-start plan four|Task|HTML コメントだけの着手を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start hidden-plan four|Agent|HTML コメントだけの計画を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
pass|start code-plan four|Task|コード例を計画の本文として扱う|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four six short-row|Bash|確認済みの後の欠損行を止める|gh pr create -b 'Closes #1'
deny|start plan four six extra-cell|Bash|確認済みの後の余分な空欄を止める|gh pr create -b 'Closes #1'
pass|start plan four six verify|Bash|インラインコードの閉鎖例を無視する|gh pr create -b '例 `Closes #999` と Closes #1'
deny|start plan|Bash|前置 -R でも PR 作成を検査する|gh -R acme/widgets pr create -b 'Closes #1'
pass|error|Bash|前置 --repo で別 repo の PR 作成を通す|gh --repo=someone/elsewhere pr create -b 'Closes #1'
deny|mixed-body|Agent|履歴が正常でも Issue 本文への経過混入を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan no-count|Task|採用件数の記載漏れを止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four six no-evidence|Bash|証拠欄が空の確認済み行を止める|gh pr create -b 'Closes #1'
deny|start plan four six no-rows|Bash|データ行のない確認表を止める|gh pr create -b 'Closes #1'
deny|start plan four six no-table|Bash|確認表のない報告を止める|gh pr create -b 'Closes #1'
deny|start combined four|Agent|複数工程をまとめた計画を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start invalid-session four|Task|セッション行が不正な計画を止める|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four six four verify|Bash|計画の再検証より前の実装検証を止める|gh pr create -b 'Closes #1'
deny|start plan four|Agent|Issue 番号のない実装依頼を止める|{"subagent_type":"implementer","prompt":"実装してください"}
deny|start plan four six verify|Bash|閉鎖先のない通常 PR 作成を止める|gh pr create -b '変更点のみ'
deny|start plan four spaced-replan|Agent|見出し末尾に空白のある再計画でも古い合格を失効させる|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four spaced-replan four|Task|末尾空白の再計画を正しい書式として扱わない|{"subagent_type":"implementer","prompt":"Issue: #1"}
deny|start plan four six verify spaced-fix6|Bash|末尾空白の実装検証でも古い合格を失効させる|gh pr create -b 'Closes #1'
deny|start plan four six verify|Bash|インラインコードを挟んだ指定を閉鎖先にしない|gh pr create -b 'Closes `example` #1'
PROGRESS
report_cases_ran PROGRESS "$cases_before"

exit "$cases_failed"
