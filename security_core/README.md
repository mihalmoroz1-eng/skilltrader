# SkillTrade Security Core

Dependency-free, read-only heuristic source scanner based on the 12 security scenarios shown in the supplied reference video.

Run from the repository root:

    python -m security_core .
    python -m security_core . --json
    python -m unittest discover -s tests -v

Exit codes: 0 = no critical/high matches, 1 = critical/high heuristic matches, 2 = invalid scan target.

| Video scenario | Rule / review area | Initial automation |
|---|---|---|
| /admin login | Admin authentication and authorization | Manual review |
| ID in URL | IDOR / object ownership | Manual review |
| API keys in code | ST-03 hard-coded credentials | Pattern scan |
| Price in code | ST-04 client-authoritative price | Pattern scan |
| Order −1 item | ST-05Q quantity bounds | Pattern scan |
| Fake payment | ST-05 client-authoritative payment state | Pattern scan |
| Promo ×100 | ST-06 client-authoritative discount | Pattern scan |
| Admin at registration | ST-02 client-controlled role | Pattern scan |
| Ignore instructions | ST-08 prompt boundary | Pattern scan |
| Script in name | ST-09 XSS / dynamic code | Pattern scan |
| Injection instead of photo | ST-10 upload path handling | Pattern scan |
| .env and .git | ST-12 dotfile exposure | Pattern scan |

The scanner only reads files. It does not send HTTP requests, execute project code, modify files, or attempt exploitation. Findings are heuristic leads, not confirmed vulnerabilities. No finding does not mean the repository is secure. Authentication, authorization, IDOR, payment verification, upload validation, and deployment routing require deeper review. Active tests must only run against systems for which explicit authorization exists.
