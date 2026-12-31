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
    is_issue = isinstance(issue, dict) and "pull_request" not in issue and str(issue.get("url")).lower() == url
    if not is_issue:
        raise ValueError("Issue の宛先を確認できません。")
    if str(issue.get("number")) != url.rsplit("/", 1)[1]:
        raise ValueError("Issue 番号が一致しません。")
    body, count = issue.get("body"), issue.get("comments")
    complete = type(count) is int and count >= 0 and isinstance(body, str)
    if not complete:
        raise ValueError("Issue 本文かコメント件数を確認できません。")
    if fmt.has_progress_heading(body):
        raise ValueError("経過を Issue 本文から個別コメントへ移してください。")
    comments = {}
    page = 1
    while True:
        items, more = rest(f"{url}/comments?per_page=100&page={page}", deadline)
        valid_page = isinstance(items, list) and len(comments) + len(items) <= count
        if not valid_page:
            raise ValueError("コメントの取得件数が一致しません。")
        for item in items:
            belongs_to_issue = isinstance(item, dict) and str(item.get("issue_url")).lower() == url
            if not belongs_to_issue:
                raise ValueError("コメントの宛先を確認できません。")
            key = fmt.numeric_github_id(item.get("id"))
            new_comment = key and key not in comments and isinstance(item.get("body"), str)
            if not new_comment:
                raise ValueError("コメントが重複または欠落しています。")
            comments[key] = item["body"]
        if not more:
            break
        can_continue = items and len(comments) < count
        if not can_continue:
            raise ValueError("コメントのページ情報が不正です。")
        page += 1
    if len(comments) != count:
        raise ValueError("コメントを全件取得できません。")
    return list(comments.values())


def accepted_none(text: str) -> bool:
    """最新の採否が採用 0 件を明示しているか。"""
    counts = [line for line in fmt.prose_lines(text) if line.startswith("採用:")]
    return counts == ["採用: 0 件"]


def is_table_row(state: str, line: str) -> bool:
    """確認表に続く欄のある行か。"""
    return state != "outside" and "|" in line


def confirmed_table(text: str) -> bool:
    """verify-spec-composer の表にデータ行があり、すべて確認済みか。"""
    header = ["完了条件", "初期状態・入力・操作", "期待結果", "対象版・実測", "証拠", "判定・残り"]
    rows = 0
    state = "outside"
    for line in fmt.prose_lines(text):
        cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line.removeprefix("|").removesuffix("|"))]
        if cells == header:
            if state in {"separator", "first"}:
                return False
            state = "separator"
        elif state == "separator":
            separator = len(cells) == len(header) and all(re.fullmatch(r":?-+:?", cell) for cell in cells)
            if not separator:
                return False
            state = "first"
        elif is_table_row(state, line):
            confirmed_row = len(cells) == len(header) and all(cells) and cells[-1] == "確認済み"
            if not confirmed_row:
                return False
            rows += 1
            state = "rows"
        elif state == "first":
            return False
        else:
            state = "outside"
    return rows > 0 and state not in {"first", "separator"}


def has_content(text: str | None) -> bool:
    """例示を含む表示対象の内容があるか。"""
    return bool(text) and any(fmt.prose_lines(text, keep_examples=True))


def check_progress(comments: list[str], before_pr: bool) -> None:
    """経過見出しが一つだけの個別コメントを投稿順に検査する。"""
    started = False
    started_before_plan = False
    plan = None
    four = six = verify = None
    for body in comments:
        first_line, _, rest = body.partition("\n")
        text = rest.partition("\n")[2]
        heading = next(fmt.progress_headings(first_line), None)
        if heading is None:
            continue
        individual_post = fmt.valid_header(body) and not fmt.has_progress_heading(text)
        if not individual_post:
            text = ""  # 書式が壊れた最新の計画・採否を無視して古い合格へ戻さない。
        is_kickoff = heading == "## 着手" and has_content(text)
        if is_kickoff:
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
    if not has_content(plan):
        raise ValueError("計画コメントが必要です。")
    plan_approved = four and accepted_none(four)
    if not plan_approved:
        raise ValueError("最新計画の後に検証の採否（フェーズ 4、採用: 0 件）が必要です。")
    if not started_before_plan:
        raise ValueError("計画の前に着手コメントが必要です。")
    if not before_pr:
        return
    implementation_approved = six and accepted_none(six)
    if not implementation_approved:
        raise ValueError("検証の採否（フェーズ 6、採用: 0 件）が必要です。")
    verified = verify and confirmed_table(verify)
    if not verified:
        raise ValueError("最新の採否の後に報告（フェーズ 6）で全行確認済みの表を残してください。")


def record_only(pr: fmt.PullRequest, cwd: str, repo: str) -> bool:
    """手元で比較できるブランチの差分を、CI と同じ記録 PR の定義で調べる。"""
    if fmt.repository_context(cwd).default != ("github.com", repo):
        return False
    comparable_refs = all(re.fullmatch(r"[\w./-]+", ref) and ".." not in ref for ref in (pr.base, pr.head))
    if not comparable_refs:
        return False
    diff = subprocess.run(
        ["git", "diff", "--name-status", "-z", "--no-renames", "--end-of-options",
         f"refs/remotes/origin/{pr.base}...{pr.head}", "--"],
        cwd=cwd, capture_output=True, timeout=3,
    )
    fields = diff.stdout.split(b"\0")
    single_addition = not diff.returncode and len(fields) == 3 and fields[0] == b"A"
    if not single_addition:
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
    implementation_request = tool in {"Task", "Agent"} and payload.get("subagent_type") == "implementer"
    if implementation_request:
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
        missing_closing_issue = not targets and not record_only(request, hook.get("cwd", "."), repo)
        if missing_closing_issue:
            raise ValueError("PR 本文に Closes #<番号> を明記し、本文を読み取れる形で渡してください。")
        numbers.extend(targets)
    return numbers


def without_inline_code(block: str) -> str:
    """閉鎖例を含むインラインコードを、同じ長さのバッククォート列で区切って除く。"""
    markers = list(fmt.lexer.MARKDOWN_INLINE_MARKER.finditer(block))
    ends = fmt.lexer.code_span_ends(markers)
    start = 0
    parts = []
    for marker in markers:
        starts_code_span = marker.start() >= start and marker.start() in ends
        if not starts_code_span:
            continue
        parts.append(block[start:marker.start()])
        start = ends[marker.start()]
    # コードの前後が空白だけでつながると、離れたキーワードと番号が閉鎖指定になる。
    return "`".join([*parts, block[start:]])


def closing_numbers(body: str, repo: str) -> list[str]:
    """PR 作成前に読める閉鎖指定だけを拾う。CI の閉鎖先は GitHub が決める。"""
    pattern = re.compile(
        rf"\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?\s+"
        rf"(?:{re.escape(repo)}#|#|https://github\.com/{re.escape(repo)}/issues/)({fmt.NUMBER})\b",
        re.IGNORECASE,
    )
    prose = "\n".join(fmt.prose_lines(body))
    return [n for block in fmt.lexer.section_inline_blocks(prose) for n in pattern.findall(without_inline_code(block))]


def closing_issues():
    """GraphQL が返した全閉鎖先の owner/repo と番号を検査する。"""
    for line in sys.stdin:
        for node in json.loads(line)["nodes"]:
            repo = fmt.repository_name(node["repository"]["nameWithOwner"])
            number = fmt.numeric_github_id(node["number"])
            resolved_target = repo and number
            if not resolved_target:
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
        public_github = origin and origin.host == "github.com"
        if not public_github:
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
