from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

SUPPORTED_EXTENSIONS = {
    ".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs",
    ".html", ".json", ".yaml", ".yml", ".toml", ".ini", ".conf",
    ".kt", ".kts", ".java", ".c", ".h", ".cc", ".cpp", ".hpp",
    ".cs", ".go", ".rs", ".sql", ".xml", ".gradle", ".properties",
    ".sh", ".bash", ".zsh", ".ps1", ".tf", ".dockerfile",
}
SUPPORTED_NAMES = {"dockerfile", "containerfile"}
EXCLUDED = {
    ".git", ".venv", "venv", "node_modules", "__pycache__", ".next",
    "dist", "build", "coverage", ".pytest_cache", ".gradle",
}
MAX_FILE_BYTES = 1_048_576

@dataclass(frozen=True, slots=True)
class Rule:
    rule_id: str
    title: str
    severity: str
    pattern: re.Pattern[str]
    recommendation: str

RULES = (
    Rule("ST-03", "Hard-coded credential", "critical",
         re.compile(r"""(?i)\b(?:api[_-]?key|client[_-]?secret|secret[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|password)\b\s*[:=]\s*[\"']?([^\"'\s#]{12,})"""),
         "Move credentials to environment variables or a secret manager; rotate exposed credentials."),
    Rule("ST-09", "Potential DOM XSS sink", "high",
         re.compile(r"(?i)(?:\.innerHTML\s*=|dangerouslySetInnerHTML\s*=|document\.write\s*\()"),
         "Avoid HTML string sinks; use textContent or framework-safe rendering and sanitize unavoidable HTML."),
    Rule("ST-09E", "Dynamic code execution", "high",
         re.compile(r"(?i)(?:\beval\s*\(|new\s+Function\s*\()"),
         "Remove dynamic code execution; use explicit parsing or a safe dispatch table."),
    Rule("ST-10", "Potential unsafe upload path", "high",
         re.compile(r"(?i)(?:upload|writeFile|saveFile)[^\n]{0,160}(?:req\.(?:body|query|params)|request\.(?:body|query|params)|filename)"),
         "Generate server-side filenames, canonicalize paths, enforce size/type limits, and store uploads outside the web root."),
    Rule("ST-12", "Potential .env/.git exposure", "high",
         re.compile(r"(?i)(?:\.env|\.git)(?:/|\\\\|\b).{0,80}(?:express\.static|static\(|public/|webroot|root\s*:)"),
         "Deny direct access to dotfiles; keep secrets and repository metadata outside the public document root."),
    Rule("ST-08", "User input near privileged prompt", "medium",
         re.compile(r"(?i)(?:system|developer)\s*(?:prompt|message)[^\n]{0,180}(?:\$\{|req\.|request\.|userInput|user_input)"),
         "Keep privileged instructions fixed; pass user content as untrusted data with explicit boundaries."),
    Rule("ST-02", "Client-controlled administrator role", "critical",
         re.compile(r"(?i)(?:role\s*[:=]\s*(?:req|request)\.(?:body|json)|(?:req|request)\.(?:body|json)\s*(?:\.\s*role|\[\s*['\"]role['\"]\s*\]))"),
         "Never accept roles from client payloads; assign privileges server-side and authorize every privileged action."),
    Rule("ST-04", "Price accepted from client request", "high",
         re.compile(r"(?i)(?:price|unitPrice|total)\s*[:=]\s*(?:Number\()?\s*(?:req|request)\.(?:body|json)"),
         "Recalculate prices and totals server-side from trusted catalog data."),
    Rule("ST-05", "Payment state accepted from client", "critical",
         re.compile(r"(?i)(?:paid|paymentStatus|payment_status|status)\s*[:=]\s*(?:req|request)\.(?:body|json)"),
         "Verify payment through a trusted provider callback or server-side API; never trust a client paid flag."),
    Rule("ST-06", "Discount accepted from client", "medium",
         re.compile(r"(?i)(?:discount|promo(?:Code)?|coupon)\s*[:=]\s*(?:Number\()?\s*(?:req|request)\.(?:body|json)"),
         "Resolve promo codes server-side and enforce eligibility, expiry, usage limits, and atomic redemption."),
    Rule("ST-05Q", "Quantity derived from client request", "medium",
         re.compile(r"(?i)(?:quantity|qty)\s*[:=]\s*(?:Number\()?\s*(?:req|request)\.(?:body|json)"),
         "Validate quantity as an integer with explicit minimum and maximum bounds."),
)

@dataclass(frozen=True, slots=True)
class Finding:
    rule_id: str
    title: str
    severity: str
    path: str
    line: int
    evidence: str
    recommendation: str
    confidence: str = "heuristic"

def _is_supported(path: Path) -> bool:
    name = path.name.lower()
    return path.suffix.lower() in SUPPORTED_EXTENSIONS or name in SUPPORTED_NAMES or name == ".env" or name.startswith(".env.")

def _is_placeholder_secret(value: str) -> bool:
    return bool(re.search(
        r"(?:^|[^a-z0-9])(?:change[-_ ]?me|example|placeholder|xxx|test|dummy|sample)(?:$|[^a-z0-9])"
        r"|your[-_ ]?(?:key|token|secret|password)",
        value.lower(),
    ))

def _safe_evidence(line: str, match: re.Match[str], rule_id: str) -> str:
    if rule_id != "ST-03" or match.lastindex is None:
        return line.strip()[:240]
    secret = match.group(1)
    if not secret:
        return line.strip()[:240]
    return line.replace(secret, "[REDACTED]", 1).strip()[:240]

def scan(root: Path) -> list[Finding]:
    root = root.resolve()
    if not root.is_dir():
        raise ValueError(f"scan target must be an existing directory: {root}")

    findings: list[Finding] = []
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or not path.is_file() or not _is_supported(path):
            continue
        if any(part in EXCLUDED for part in path.relative_to(root).parts):
            continue
        if path.name.lower() in {".env.example", ".env.sample", ".env.template"}:
            continue
        # Avoid matching the scanner's own rule definitions as application findings.
        if path.relative_to(root).as_posix() == "security_core/scanner.py":
            continue
        try:
            # Read at most one byte beyond the limit so a growing file cannot
            # bypass the size check and consume unbounded memory.
            with path.open("rb") as source:
                content = source.read(MAX_FILE_BYTES + 1)
        except OSError:
            continue
        if len(content) > MAX_FILE_BYTES or b"\x00" in content:
            continue
        try:
            lines = content.decode("utf-8").splitlines()
        except UnicodeDecodeError:
            continue

        for number, line in enumerate(lines, 1):
            for rule in RULES:
                match = rule.pattern.search(line)
                if not match:
                    continue
                if rule.rule_id == "ST-03" and _is_placeholder_secret(match.group(1)):
                    continue
                findings.append(Finding(
                    rule.rule_id, rule.title, rule.severity,
                    path.relative_to(root).as_posix(), number,
                    _safe_evidence(line, match, rule.rule_id), rule.recommendation,
                ))
    return findings

def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only heuristic scanner for SkillTrade source code.")
    parser.add_argument("path", nargs="?", type=Path, default=Path("."))
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args()
    try:
        findings = scan(args.path)
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    if args.as_json:
        print(json.dumps([asdict(item) for item in findings], ensure_ascii=False, indent=2))
    else:
        print(f"SkillTrade Security Core: {len(findings)} heuristic finding(s)")
        for item in findings:
            print(f"\n[{item.severity.upper()}] {item.rule_id} {item.title}")
            print(f"  {item.path}:{item.line}")
            print(f"  {item.evidence}")
            print(f"  Fix: {item.recommendation}")
        if not findings:
            print("No matching patterns found; this does not prove the project is secure.")
    return 1 if any(item.severity in {"critical", "high"} for item in findings) else 0

if __name__ == "__main__":
    raise SystemExit(main())
