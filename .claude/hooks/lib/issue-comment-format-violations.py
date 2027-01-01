#!/usr/bin/env python3
"""自リポジトリの Issue 本文と経過コメントの書式を検査する。

対象と限界は issue-comment-format.md を参照する。Bash の字句分割・本文の読み出しは
issue-flow-kind-violations.py と共有する。REST の issues 経路は PR の会話にも使われるため、
書式が合わない候補に限り GitHub REST の読み取りで行き先を確かめる。
"""

import http.client
import importlib.util
import json
import os
import re
import signal
import subprocess
import sys
import time
import urllib.request
from enum import Enum, auto
from pathlib import Path
from typing import Literal, NamedTuple
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
_spec = importlib.util.spec_from_file_location(
    "issue_flow_kind_violations", Path(__file__).with_name("issue-flow-kind-violations.py")
)
lexer = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(lexer)

HEADINGS = {
    "## 着手": None,
    "## 報告（フェーズ <N>）": r"[1-8]",
    "## 計画 v<N>": r"[1-9][0-9]*",
    "## 判断待ち（フェーズ <N>）": r"[1-8]",
    "## 判断の結果": None,
    "## 検証の採否（フェーズ <4|6>）": r"[46]",
    "## 中断": None,
    "## 申し送り": None,
}
SESSION_PREFIX = "セッション: "
NO_SESSION = SESSION_PREFIX + "URL未発行（Codex）"
REPOSITORY = re.compile(r"([A-Za-z0-9-]+)/([A-Za-z0-9_.-]+)")
NUMBER = r"[1-9][0-9]{0,19}"
API_BASE = "https://api.github.com/repos/"
LOOKUP_TIMEOUT = 8
LOOKUP_BUDGET = 16
LOOKUP_BYTES = 1024 * 1024
MCP_WRITE = "mcp__github__issue_write"
MCP_ADD = "mcp__github__add_issue_comment"
MCP_UPDATE = "mcp__github__update_issue_comment"
ISSUE_COMMENT_FLAGS = lexer.FlagSpec(
    names={
        **lexer.ISSUE_CREATE_FLAGS.names,
        "--delete-last": "delete-last",
        **{f"--{action}-{item}": "change" for action in ("add", "remove")
           for item in ("assignee", "label", "project")},
    },
    valued=lexer.ISSUE_CREATE_FLAGS.valued | {"change"},
)


class Target(NamedTuple):
    """新規作成、本文編集、コメント投稿・編集の対象。"""

    kind: Literal["issue", "comment", "create", "edit"]
    number: str


class Comment(NamedTuple):
    """検査対象と確定した呼び出しから取り出した宛先と本文。"""

    target: Target
    body: str | lexer.Unreadable | None


class PullRequest(NamedTuple):
    """自リポジトリに作成する PR の本文と比較元・比較先。"""

    body: str | lexer.Unreadable | None
    base: str = "main"
    head: str = "HEAD"


class Remote(NamedTuple):
    """ローカルの Git remote が指すホストとリポジトリ。"""

    host: str
    repo: str


class RepositoryContext(NamedTuple):
    """明示指定なしで使える remote と、公開 API だと推定できるかの材料。"""

    default: Remote | None = None
    has_other_host: bool = False


class Destination(Enum):
    ISSUE = auto()
    PR = auto()
    UNKNOWN = auto()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """固定した API の宛先以外へ照会を転送しない。"""

    def redirect_request(self, *_args, **_kwargs):
        return None


def repository_name(value: str) -> str | None:
    """GitHub の owner/repo を照会に使える形にする。"""
    match = REPOSITORY.fullmatch(value)
    if not match or match[2] in {".", ".."}:
        return None
    return value.lower()


def remote_location(origin_url: str) -> Remote | None:
    """Git remote の HTTPS/SSH URL または SCP 形式からホストと repo を取る。"""
    scp = re.fullmatch(r"(?:[^@:/]+@)?([A-Za-z0-9.-]+):([^/].*)", origin_url)
    if scp is not None:
        repo = repository_name(scp[2].rstrip("/").removesuffix(".git"))
        return Remote(scp[1].lower(), repo) if repo else None
    try:
        origin = urlsplit(origin_url)
    except ValueError:
        return None
    if origin.scheme not in {"https", "http", "ssh", "git"} or origin.hostname is None:
        return None
    repo = repository_name(origin.path.strip("/").removesuffix(".git"))
    return Remote(origin.hostname, repo) if repo else None


def repository_context(cwd: str) -> RepositoryContext:
    """通信せず、raw URL と gh-resolved で作業ディレクトリのリポジトリを解決する。"""
    try:
        result = subprocess.run(
            ["git", "config", "--null", "--get-regexp", r"^remote\..*\.(url|gh-resolved)$"],
            cwd=cwd,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=1,
            check=False,
        )
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return RepositoryContext()
    if result.returncode != 0:
        return RepositoryContext()
    urls: dict[str, str] = {}
    resolutions: dict[str, str] = {}
    for entry in result.stdout.split("\0"):
        key, _, value = entry.partition("\n")
        name, _, setting = key.removeprefix("remote.").rpartition(".")
        if setting == "url":
            urls.setdefault(name, value)  # fetch URL の最初の値を使う。
        elif setting == "gh-resolved" and value:
            resolutions[name] = value
    remotes = {name: remote for name, url in urls.items() if (remote := remote_location(url))}
    resolved = []
    for name, value in resolutions.items():
        remote = remotes.get(name)
        if remote is None:
            continue
        resolved_repo = remote.repo if value == "base" else repository_name(value)
        if resolved_repo:
            resolved.append(Remote(remote.host, resolved_repo))
    # 複数の候補から gh が非対話時に使う順序・対話時に照会するリポジトリは推測しない。
    candidates = set(resolved) if resolutions else set(remotes.values())
    default = next(iter(candidates)) if len(candidates) == 1 else None
    return RepositoryContext(default, any(remote.host != "github.com" for remote in remotes.values()))


def numeric_github_id(value: object) -> str | None:
    """正の数字の Issue 番号またはコメント ID だけを使う。"""
    if not isinstance(value, (str, int)):
        return None
    number = str(value)
    return number if re.fullmatch(NUMBER, number) else None


def valid_heading(line: str) -> bool:
    """8 種類の見出しのいずれかと完全一致するか。"""
    for heading, pattern in HEADINGS.items():
        if pattern is None and line == heading:
            return True
        if pattern is not None:
            prefix, _, placeholder = heading.partition("<")
            suffix = placeholder.partition(">")[2]
            if re.fullmatch(re.escape(prefix) + pattern + re.escape(suffix), line):
                return True
    return False


def valid_session_line(line: str) -> bool:
    """ホスト付きの HTTP(S) URL か、未発行の定型か。"""
    if line == NO_SESSION:
        return True
    if not line.startswith(SESSION_PREFIX):
        return False
    url = line[len(SESSION_PREFIX):]
    if any(char.isspace() or ord(char) < 32 or char in '<>\\' for char in url):
        return False
    try:
        parsed = urlsplit(url)
        _ = parsed.port  # 数値でないポートなど、urlsplit が保留する検査を行う。
        return parsed.scheme in {"http", "https"} and bool(parsed.hostname)
    except ValueError:
        return False


def valid_header(body: str | lexer.Unreadable | None) -> bool:
    """最初の 2 行だけを見る。LF と CRLF の両方を同じ書式として扱う。"""
    if not isinstance(body, str):
        return False
    lines = body.split("\n", maxsplit=2)
    if len(lines) < 2 or any(lexer.UNSETTLED in line for line in lines[:2]):
        return False
    return valid_heading(lines[0].removesuffix("\r")) and valid_session_line(lines[1].removesuffix("\r"))


def interrupt_lookup(_signum: int, _frame: object) -> None:
    """応答を少しずつ受信し続ける場合も、照会の時間予算を超えない。"""
    raise TimeoutError


def api_response(url: str, deadline: float, token: str = "") -> tuple[object, bool] | None:
    """公開 GitHub の REST を照会し、JSON と次ページの有無を返す。"""
    if not url.startswith(API_BASE):
        return None
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return None
    timeout = min(LOOKUP_TIMEOUT, remaining)
    request = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json"}, method="GET")
    if token:
        request.add_unredirected_header("Authorization", f"Bearer {token}")
    limit = 32 * LOOKUP_BYTES if "/comments?" in url else LOOKUP_BYTES
    has_timer = hasattr(signal, "setitimer")
    previous_handler = signal.signal(signal.SIGALRM, interrupt_lookup) if has_timer else None
    try:
        if has_timer:
            signal.setitimer(signal.ITIMER_REAL, timeout)
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read(limit + 1)
            link = getattr(response, "headers", {}).get("Link", "")
        if time.monotonic() > deadline:
            return None
        payload = json.loads(raw) if len(raw) <= limit else None
    except (OSError, ValueError, http.client.HTTPException):
        return None
    finally:
        if has_timer:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, previous_handler)
    return payload, 'rel="next"' in link


def api_object(url: str, deadline: float) -> dict | None:
    """共有経路の宛先を認証情報なしで照会する。"""
    response = api_response(url, deadline)
    object_response = response and isinstance(response[0], dict)
    return response[0] if object_response else None


def lookup_comment_destination(repo: str, target: Target, deadline: float) -> Destination:
    """共有経路の実体を確認する。コメントの応答からは同一 repo の Issue 番号だけを取る。"""
    base = API_BASE + repo + "/issues"
    number = target.number
    if target.kind == "comment":
        comment = api_object(f"{base}/comments/{number}", deadline)
        issue_url = (comment or {}).get("issue_url")
        match = re.fullmatch(re.escape(base) + rf"/({NUMBER})", issue_url, re.IGNORECASE) if isinstance(issue_url, str) else None
        if match is None:
            return Destination.UNKNOWN
        number = match[1]
    issue = api_object(f"{base}/{number}", deadline)
    if issue is None or str(issue.get("number")) != number:
        return Destination.UNKNOWN
    return Destination.PR if "pull_request" in issue else Destination.ISSUE


def prose_lines(body: str, *, keep_examples: bool = False):
    """HTML コメントを除き、例示を含めない場合は引用・コードブロックも除く。"""
    fence = ""
    hidden = False
    for line in body.splitlines():
        if fence:
            match = lexer.CODE_FENCE.fullmatch(line)
            closes_fence = match and match[1].startswith(fence) and not match[2].strip()
            if closes_fence:
                fence = ""
            elif keep_examples:
                yield line.strip()
            continue
        if not hidden:
            fence = lexer.opening_fence_marker(line)
            example = lexer.BLOCK_QUOTE_PREFIX.match(line) or re.match(r"^(?: {4}| *\t)", line)
            outside_prose = fence or example
            if outside_prose:
                visible_example = keep_examples and not fence
                yield line.strip() if visible_example else ""
                continue
        visible, hidden = lexer.without_html_comments(line, hidden, allow_unclosed_comment=True)
        yield visible.strip()


def progress_headings(body: str):
    """Markdown 上の経過見出しを工程の識別用に正規化する。"""
    for line in prose_lines(body):
        prefix = lexer.ATX_HEADING_PREFIX.match(line)
        level_two_heading = prefix and prefix[1] == "##"
        if level_two_heading:
            title = re.sub(r"[ \t]+#+$", "", line[prefix.end():]).strip()
            heading = f"## {title}"
            if valid_heading(heading):
                yield heading


def has_progress_heading(body: str) -> bool:
    """Issue 本文へ混入した経過の見出しがあるか。"""
    return any(progress_headings(body))


def violation(repo: str, comment: Comment | PullRequest, deadline: float) -> str | None:
    """正しい書式と確認済みの PR は通し、Issue と確認不能は理由を分けて止める。"""
    if isinstance(comment, PullRequest):
        return None
    issue_body = comment.target.kind in {"create", "edit"}
    mixed = "経過は Issue 本文に含めず、各工程を個別コメントで残してください。"
    if issue_body:
        contains_progress = isinstance(comment.body, str) and has_progress_heading(comment.body)
        if not contains_progress:
            return None
        if comment.target.kind == "create":
            return mixed
    elif valid_header(comment.body):
        return None
    kind = lookup_comment_destination(repo, comment.target, deadline)
    if kind is Destination.PR:
        return None
    if kind is Destination.UNKNOWN:
        return "共有経路の宛先が Issue か PR か公開 API で確認できませんでした。PR 宛なら gh pr comment など、PR 専用の経路を使ってください。"
    return mixed if issue_body else "Issue コメントの先頭 2 行が指定の書式になっていません。"


def mcp_comment(tool_name: str, payload: dict, repo: str) -> Comment | None:
    """MCP の投稿・本文編集を取り出す。リアクションは対象にしない。"""
    owner, name = payload.get("owner"), payload.get("repo")
    if not isinstance(owner, str) or not isinstance(name, str) or repository_name(f"{owner}/{name}") != repo:
        return None
    body = payload.get("body")
    is_reaction = tool_name == MCP_ADD and bool(payload.get("reaction"))
    if not isinstance(body, str) or is_reaction:
        return None
    if tool_name == MCP_WRITE:
        if payload.get("method") == "create":
            return Comment(Target("create", ""), body)
        number = numeric_github_id(payload.get("issue_number"))
        return Comment(Target("edit", number), body) if number else None
    kind, key = ("issue", "issue_number") if tool_name == MCP_ADD else ("comment", "comment_id")
    number = numeric_github_id(payload.get(key))
    if number is None:
        return None
    return Comment(Target(kind, number), body)


def last_flag(flags: list[tuple[str, str]], name: str) -> str | None:
    """gh の同じフラグは最後に渡した値を使う。"""
    return next((value for flag, value in reversed(flags) if flag == name), None)


def gh_setting(env: dict[str, str], name: str) -> str:
    """このコマンドに付いた代入が無ければ、継承された設定を読む。"""
    return env.get(name, os.environ.get(name, ""))


def selected_repository(value: str, host: str, remote: Remote | None) -> tuple[str, str | None]:
    """[HOST/]OWNER/REPO の指定を、既定のホスト・リポジトリより優先する。"""
    host = (host or (remote.host if remote else "github.com")).lower()
    if not value:
        return host, (remote.repo if remote is not None and host == remote.host else None)
    if value.count("/") == 2:
        host, _, value = value.partition("/")
    return host.lower(), repository_name(value)


def issue_comment_target(
    argument: str, selected: tuple[str, str | None], repo: str | None
) -> Target | None:
    """明示の URL、無ければ -R や GH_REPO の宛先が自リポジトリの Issue 形式かを確かめる。"""
    number = numeric_github_id(argument)
    if number is not None:
        return Target("issue", number) if selected == ("github.com", repo) else None
    try:
        url = urlsplit(argument)
    except ValueError:
        return None
    if url.scheme not in {"http", "https"} or url.hostname != "github.com":
        return None
    # /pull/<番号> を明示していれば共有経路でも PR と分かるので照会しない。
    match = re.fullmatch(rf"/([^/]+/[^/]+)/issues/({NUMBER})/?", url.path)
    if match is None or repository_name(match[1]) != repo:
        return None
    return Target("issue", match[2])


def cli_repository(command: lexer.GhCommand, flags: list, repositories: RepositoryContext):
    """gh のリポジトリ指定を解決する。"""
    selector = last_flag(flags, "repo") or gh_setting(command.env, "GH_REPO")
    return selected_repository(selector, gh_setting(command.env, "GH_HOST"), repositories.default)


def cli_pr_create(command: lexer.GhCommand, context: lexer.Context, repositories: RepositoryContext):
    """gh pr create で自リポジトリへ送る本文を取り出す。"""
    spec = lexer.ISSUE_CREATE_FLAGS
    flags = lexer.parse_flags(command.args, lexer.FlagSpec(
        names={**spec.names, "-B": "base", "--base": "base", "-H": "head", "--head": "head"},
        valued=spec.valued | {"base", "head"},
    ))
    if next((value for key, value in flags if not key), "") != "create":
        return None
    if cli_repository(command, flags, repositories) != ("github.com", context.self_repo):
        return None
    bodies = lexer.sent_issue_body(flags, command.segment, context)
    return PullRequest(bodies[0] if bodies else None, last_flag(flags, "base") or "main", last_flag(flags, "head") or "HEAD")


def cli_issue_comment(
    command: lexer.GhCommand, context: lexer.Context, repositories: RepositoryContext,
) -> Comment | None:
    """gh issue の作成・編集・コメントを取り出す。画面で書く経路と削除は対象外。"""
    flags = lexer.parse_flags(command.args, ISSUE_COMMENT_FLAGS)
    positionals = [value for name, value in flags if name == ""]
    writes_issue = positionals and positionals[0] in {"create", "edit", "comment"}
    if not writes_issue:
        return None
    if any(last_flag(flags, name) in lexer.PFLAG_TRUE_VALUES for name in ("web", "editor", "delete-last")):
        return None
    if not any(name in {"body", "body-file"} for name, _ in flags):
        return None  # 本文を後から入力する呼び出しは、その入力を検査できない。
    selected = cli_repository(command, flags, repositories)
    if positionals[0] == "create":
        target = Target("create", "") if selected == ("github.com", context.self_repo) else None
    elif len(positionals) >= 2:
        target = issue_comment_target(positionals[1], selected, context.self_repo)
        edits_body = target and positionals[0] == "edit"
        if edits_body:
            target = Target("edit", target.number)
    else:
        return None
    if target is None:
        return None
    bodies = lexer.sent_issue_body(flags, command.segment, context)
    return Comment(target, bodies[0] if bodies else None)


def api_comment_target(request: tuple[str, str], base_repo: str | None, repo: str | None) -> Target | None:
    """gh api の Issue 本文・コメントの書き込み経路を、自リポジトリ分だけ取り出す。"""
    method, endpoint = request
    path = endpoint.partition("?")[0]
    match = re.fullmatch(r"/?repos/([^/]+/[^/]+)/issues(?:/(.*?))?/?", path)
    if match is None:
        return None
    repository = match[1]
    if base_repo:
        owner, name = base_repo.split("/")
        for placeholder, value in (("{owner}", owner), (":owner", owner), ("{repo}", name), (":repo", name)):
            repository = repository.replace(placeholder, value)
    if repository_name(repository) != repo:
        return None
    suffix = match[2] or ""
    if method == "POST":
        if not suffix:
            return Target("create", "")
        number, _, action = suffix.partition("/")
        posts_comment = action == "comments" and numeric_github_id(number)
        return Target("issue", number) if posts_comment else None
    if numeric_github_id(suffix):
        return Target("edit", suffix)
    comment = re.fullmatch(rf"comments/({NUMBER})", suffix)
    return Target("comment", comment[1]) if comment else None


def api_body(
    flags: list[tuple[str, str]], segment: lexer.Segment, context: lexer.Context
) -> str | lexer.Unreadable | None:
    """--input があればそこから本文を取り、無ければフィールドを読む。"""
    path = last_flag(flags, "input")
    if not path:
        _, bodies = lexer.api_fields(flags, segment, context)
        return bodies[0] if bodies else None
    raw = lexer.stdin_body(segment, "--input -") if path == "-" else lexer.read_body_file(path, context)
    if not isinstance(raw, str):
        return None
    try:
        payload = json.loads(raw)
    except ValueError:
        return None
    body = payload.get("body") if isinstance(payload, dict) else None
    return body if isinstance(body, str) else None


def cli_api_comment(
    command: lexer.GhCommand, context: lexer.Context, repositories: RepositoryContext,
) -> Comment | None:
    """自リポジトリ宛の共有 REST 経路から宛先と送信される本文を取り出す。"""
    flags = lexer.parse_flags(command.args, lexer.API_FLAGS)
    endpoint = next((value for name, value in flags if name == ""), "")
    sends_body = any(name in lexer.API_BODY_FLAGS for name, _ in flags)
    method = (last_flag(flags, "method") or ("POST" if sends_body else "GET")).upper()
    if method not in {"POST", "PATCH"}:
        return None
    # API のホストは認証側で決まり、Git の origin や GH_REPO のホストとは独立する。
    host = last_flag(flags, "hostname") or gh_setting(command.env, "GH_HOST")
    base_host, base_repo = selected_repository(gh_setting(command.env, "GH_REPO"), "", repositories.default)
    has_non_public_context = base_host != "github.com" or repositories.has_other_host
    if not host and has_non_public_context:
        return None  # 複数のホストがありうる環境の認証設定までは調べない。
    if (host or "github.com").lower() != "github.com":
        return None
    target = api_comment_target((method, endpoint), base_repo, context.self_repo)
    return Comment(target, api_body(flags, command.segment, context)) if target else None


def normalize_repo_flag(words: tuple[str, ...]) -> tuple[str, ...]:
    """gh の前置 -R / --repo をサブコマンドの引数に揃える。"""
    is_gh_command = len(words) >= 3 and words[0] == "gh"
    if not is_gh_command:
        return words
    flag, inline = lexer.split_flag(words[1], ISSUE_COMMENT_FLAGS)
    index = 3 if inline is None else 2
    has_repo_prefix = flag == "repo" and words[index:index + 1] in {("issue",), ("pr",)}
    if not has_repo_prefix:
        return words
    return ("gh", words[index], *words[1:index], *words[index + 1:])


def bash_comments(command: str, context: lexer.Context, repositories: RepositoryContext) -> list[Comment | PullRequest]:
    """既存の字句分割を使い、引用の中ではなく実際に走るコマンドを読む。"""
    scanned = lexer.scan(command)
    if isinstance(scanned, lexer.Unreadable):
        return []
    tokens = lexer.split_tokens(scanned.text)
    if isinstance(tokens, lexer.Unreadable):
        return []
    comments = []
    written: set[str] = set()
    initial = context
    for segment in lexer.split_segments(tokens, scanned.bodies):
        env, words = lexer.split_command_prefixes(segment.words)
        if words[:1] == ("cd",) or words[:2] == ("builtin", "cd"):
            # 移動先の origin や相対本文ファイルを、移動前の cwd から読まない。
            # コマンド置換も前後の位置を確定できないので、ここでは読まない。
            return comments
        words = normalize_repo_flag(words)
        read_comment = {
            ("gh", "issue"): cli_issue_comment, ("gh", "api"): cli_api_comment, ("gh", "pr"): cli_pr_create,
        }.get(words[:2])
        if read_comment is not None:
            comment = read_comment(lexer.GhCommand(env, words[2:], segment), context, repositories)
            if comment is not None:
                comments.append(comment)
        context = lexer.remember_written(segment, context)
        if scanned.nested:
            written.update(os.path.realpath(os.path.join(context.base_dir, path)) for path in segment.written_to)
    # 走査結果にコマンド置換の位置はないので、親で書くファイルを後の内容で検査しない。
    nested_context = initial._replace(uncertain_files=initial.uncertain_files | written)
    for nested in scanned.nested:
        comments.extend(bash_comments(nested, nested_context, repositories))
    return comments


def bash_writes(hook_input: dict, repo: str) -> list[Comment | PullRequest]:
    """Bash で送る Issue と PR の本文を取得する。"""
    command = hook_input.get("tool_input", {}).get("command")
    bash_invocation = hook_input.get("tool_name") == "Bash" and isinstance(command, str)
    if not bash_invocation:
        return []
    context = lexer.context_for(hook_input, "")._replace(self_repo=repo)
    return bash_comments(command, context, repository_context(context.base_dir))


def first_violation(hook_input: dict, repo: str) -> str | None:
    """実際の投稿候補だけを検査する。"""
    tool, payload = hook_input.get("tool_name"), hook_input.get("tool_input")
    if not isinstance(payload, dict):
        return None
    deadline = time.monotonic() + LOOKUP_BUDGET
    if tool in (MCP_ADD, MCP_UPDATE, MCP_WRITE):
        comment = mcp_comment(tool, payload, repo)
        return violation(repo, comment, deadline) if comment is not None else None
    for comment in bash_writes(hook_input, repo):
        if message := violation(repo, comment, deadline):
            return message
    return None


def main() -> int:
    """標準入力の PreToolUse JSON を検査する。違反なし 0、違反 1、入力不正 2。"""
    args = sys.argv[1:]
    if len(args) != 2 or args[0] != "--origin-url":
        return 2
    try:
        hook_input = json.load(sys.stdin)
    except (ValueError, UnicodeError):
        return 2
    if not isinstance(hook_input, dict):
        return 2
    origin = remote_location(args[1])
    if origin is None or origin.host != "github.com":
        return 0
    urllib.request.install_opener(urllib.request.build_opener(NoRedirect()))
    message = first_violation(hook_input, origin.repo)
    if message is None:
        return 0
    print(f"[issue-comment-format] {message}")
    guidance = "\n".join(f"- {heading}" for heading in HEADINGS)
    print(f"\n次の書式は Issue 本文には使わず、経過を記す個別コメントだけに使います。\n1 行目を次の見出しのいずれか、2 行目を {SESSION_PREFIX}<URL> または {NO_SESSION} にしてください。\n{guidance}")
    print("\n書式と本文の説明: implementation-flow の issue-comment-format.md")
    return 1


if __name__ == "__main__":
    sys.exit(main())
