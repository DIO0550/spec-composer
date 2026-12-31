#!/usr/bin/env python3
"""実装前・PR 作成前と CI で、Issue 本文と個別の経過コメントを照合する。"""

import importlib.util
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    "issue_comment_format", Path(__file__).with_name("issue-comment-format-violations.py")
)
fmt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fmt)


def rest(url: str, deadline: float):
    """取得失敗と空の配列を区別する。"""
    result = fmt.api_response(url, deadline, os.environ.get("GH_TOKEN", ""))
    if result is None:
        raise ValueError("GitHub REST の取得に失敗しました。")
    return result


def comments_of(url: str, deadline: float) -> list[str]:
    """同じ Issue の全コメントを投稿順に読み、取得件数を本文側の件数と照合する。"""
    issue, _ = rest(url, deadline)
    if not isinstance(issue, dict) or "pull_request" in issue or str(issue.get("url")).lower() != url:
        raise ValueError("Issue の宛先を確認できません。")
    if str(issue.get("number")) != url.rsplit("/", 1)[1]:
        raise ValueError("Issue 番号が一致しません。")
    body, count = issue.get("body"), issue.get("comments")
    if type(count) is not int or count < 0 or not isinstance(body, str):
        raise ValueError("Issue 本文かコメント件数を確認できません。")
    if fmt.has_progress_heading(body):
        raise ValueError("経過を Issue 本文から個別コメントへ移してください。")
    comments = {}
    page = 1
    while True:
        items, more = rest(f"{url}/comments?per_page=100&page={page}", deadline)
        if not isinstance(items, list) or len(comments) + len(items) > count:
            raise ValueError("コメントの取得件数が一致しません。")
        for item in items:
            if not isinstance(item, dict) or str(item.get("issue_url")).lower() != url:
                raise ValueError("コメントの宛先を確認できません。")
            key = fmt.numeric_github_id(item.get("id"))
            if not key or key in comments or not isinstance(item.get("body"), str):
                raise ValueError("コメントが重複または欠落しています。")
            comments[key] = item["body"]
        if not more:
            break
        if not items or len(comments) >= count:
            raise ValueError("コメントのページ情報が不正です。")
        page += 1
    if len(comments) != count:
        raise ValueError("コメントを全件取得できません。")
    return list(comments.values())


def accepted_none(text: str) -> bool:
    """最新の採否が採用 0 件を明示しているか。"""
    counts = [line for line in fmt.prose_lines(text) if line.startswith("採用:")]
    return counts == ["採用: 0 件"]


def confirmed_table(text: str) -> bool:
    """verify-spec-composer の表にデータ行があり、すべて確認済みか。"""
    header = ["完了条件", "初期状態・入力・操作", "期待結果", "対象版・実測", "証拠", "判定・残り"]
    rows = 0
    state = "outside"
    for line in fmt.prose_lines(text):
        cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line.strip("|"))]
        if cells == header:
            if state == "separator" or state == "first":
                return False
            state = "separator"
        elif state == "separator":
            if len(cells) != len(header) or not all(re.fullmatch(r":?-+:?", cell) for cell in cells):
                return False
            state = "first"
        elif state != "outside" and len(cells) > 1:
            if len(cells) != len(header) or not all(cells) or cells[-1] != "確認済み":
                return False
            rows += 1
            state = "rows"
        elif state == "first":
            return False
        else:
            state = "outside"
    return rows > 0 and state not in {"first", "separator"}


def check_progress(comments: list[str], before_pr: bool) -> None:
    """経過見出しが一つだけの個別コメントを投稿順に検査する。"""
    started = False
    started_before_plan = False
    plan = None
    four = six = verify = None
    for body in comments:
        heading, _, rest = body.partition("\n")
        text = rest.partition("\n")[2]
        heading = heading.removesuffix("\r")
        if not fmt.valid_heading(heading):
            continue
        if not fmt.valid_header(body) or fmt.has_progress_heading(text):
            text = ""  # 書式が壊れた最新の計画・採否を無視して古い合格へ戻さない。
        if heading == "## 着手" and text.strip():
            started = True
        if heading.startswith("## 計画 v"):
            started_before_plan = started
            plan = text
            four = None
        if heading == "## 検証の採否（フェーズ 4）":
            four, six = text, None
        if heading == "## 検証の採否（フェーズ 6）":
            six, verify = text, None
        if heading == "## 報告（フェーズ 6）":
            verify = text
    if not plan or not plan.strip():
        raise ValueError("計画コメントが必要です。")
    if not four or not accepted_none(four):
        raise ValueError("最新計画の後に検証の採否（フェーズ 4、採用: 0 件）が必要です。")
    if not started_before_plan:
        raise ValueError("計画の前に着手コメントが必要です。")
    if not before_pr:
        return
    if not six or not accepted_none(six):
        raise ValueError("検証の採否（フェーズ 6、採用: 0 件）が必要です。")
    if not verify or not confirmed_table(verify):
        raise ValueError("最新の採否の後に報告（フェーズ 6）で全行確認済みの表を残してください。")


def record_only(pr: fmt.PullRequest, cwd: str, repo: str) -> bool:
    """手元で比較できるブランチの差分を、CI と同じ記録 PR の定義で調べる。"""
    if fmt.repository_context(cwd).default != ("github.com", repo):
        return False
    if not all(re.fullmatch(r"[\w./-]+", ref) and ".." not in ref for ref in (pr.base, pr.head)):
        return False
    diff = subprocess.run(
        ["git", "diff", "--name-status", "-z", "--no-renames", "--end-of-options",
         f"refs/remotes/origin/{pr.base}...{pr.head}", "--"],
        cwd=cwd, capture_output=True, timeout=3,
    )
    fields = diff.stdout.split(b"\0")
    if diff.returncode or len(fields) != 3 or fields[0] != b"A":
        return False
    files = {"totalCount": 1, "nodes": [{"path": fields[1].decode(), "changeType": "ADDED"}]}
    definition = Path(__file__).resolve().parents[3] / ".github/scripts/lib/record-pull-request.sh"
    verdict = subprocess.run(
        ["bash", "-c", 'source "$1" && is_record_pull_request "$(cat)"', "record", str(definition)],
        input=json.dumps({"data": {"repository": {"pullRequest": {"files": files}}}}), text=True, timeout=3,
    )
    return verdict.returncode == 0


def hook_numbers(hook: dict, repo: str) -> list[str]:
    """実装依頼または自リポジトリに作る各 PR から対象を特定する。"""
    tool, payload = hook.get("tool_name"), hook.get("tool_input", {})
    if tool in {"Task", "Agent"} and payload.get("subagent_type") == "implementer":
        numbers = re.findall(rf"(?m)^Issue: *#({fmt.NUMBER})[ \t]*\r?$", payload.get("prompt", ""))
        if not numbers:
            raise ValueError("implementer の依頼に Issue: #<番号> の行を入れてください。")
        return numbers
    if tool == "mcp__github__create_pull_request":
        if fmt.repository_name(f"{payload.get('owner')}/{payload.get('repo')}") != repo:
            return []
        requests = [fmt.PullRequest(payload.get("body"), payload.get("base", "main"), payload.get("head", "HEAD"))]
    else:
        requests = [write for write in fmt.bash_writes(hook, repo) if isinstance(write, fmt.PullRequest)]
    numbers = []
    for request in requests:
        targets = closing_numbers(request.body, repo) if isinstance(request.body, str) else []
        if not targets and not record_only(request, hook.get("cwd", "."), repo):
            raise ValueError("PR 本文に Closes #<番号> を明記し、本文を読み取れる形で渡してください。")
        numbers.extend(targets)
    return numbers


def closing_numbers(body: str, repo: str) -> list[str]:
    """PR 作成前に読める閉鎖指定だけを拾う。CI の閉鎖先は GitHub が決める。"""
    pattern = re.compile(
        rf"\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?\s+"
        rf"(?:{re.escape(repo)}#|#|https://github\.com/{re.escape(repo)}/issues/)({fmt.NUMBER})\b",
        re.IGNORECASE,
    )
    return pattern.findall("\n".join(fmt.prose_lines(body)))


def closing_issues():
    """GraphQL が返した全閉鎖先の owner/repo と番号を検査する。"""
    for line in sys.stdin:
        for node in json.loads(line)["nodes"]:
            repo = fmt.repository_name(node["repository"]["nameWithOwner"])
            number = fmt.numeric_github_id(node["number"])
            if not repo or not number:
                raise ValueError("閉鎖先が不明です。")
            yield repo, number


def main() -> int:
    """対象ごとに、最初に満たしていない条件を報告する。"""
    if sys.argv[1:] == ["--progress"]:
        before_pr = True
        targets = list(closing_issues())
        if not targets:
            raise ValueError("閉鎖先を取得できません。")
    else:
        origin = fmt.remote_location(sys.argv[2])
        if not origin or origin.host != "github.com":
            return 0
        hook = json.load(sys.stdin)
        before_pr = hook.get("tool_name") not in {"Task", "Agent"}
        targets = [(origin.repo, number) for number in hook_numbers(hook, origin.repo)]
    urllib.request.install_opener(urllib.request.build_opener(fmt.NoRedirect()))
    deadline = time.monotonic() + (90 if sys.argv[1] == "--progress" else fmt.LOOKUP_BUDGET)
    for repo, number in dict.fromkeys(targets):
        try:
            check_progress(comments_of(f"{fmt.API_BASE}{repo}/issues/{number}", deadline), before_pr)
        except ValueError as error:
            print(f"{repo}#{number}: {error}")
            return 1
        print(f"{repo}#{number} の経過を確認しました。")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, KeyError, TypeError) as error:
        print(f"Issue の経過を確認できません。{error}")
        sys.exit(1)
