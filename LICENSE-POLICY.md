# Dependency and open-source license policy

## Scope

This policy applies to production dependencies and to new or updated dependencies introduced through pull requests. The dependency inventory is generated from the installed production dependency tree.

## Automatically rejected

The production dependency audit fails when it finds a GNU GPL or GNU AGPL license, including the SPDX versioned and -only / -or-later identifiers for GPL-1.0, GPL-2.0, GPL-3.0, AGPL-1.0 and AGPL-3.0.

The pull-request dependency review applies the same deny list to dependency changes. It also fails on newly introduced vulnerabilities rated High or Critical.

## Manual review required

CI publishes the full production license inventory and derives review candidates directly from the JSON data. This avoids relying on the scanner's CLI-onlyunknown/unknown filtering switches. A trailing asterisk marks a license inferred from a LICENSE, LICENCE, COPYING or README file rather than read from the package manifest. UNKNOWN, UNLICENSED and NOASSERTION values are also flagged.

The manual-review queue additionally flags reciprocal or source-available identifiers (LGPL, MPL, EPL, CDDL, SSPL, BUSL and related expressions), Unlicense declarations, and combined license expressions. These entries are not automatically prohibited; review the exact upstream license text, distribution and linking model, modifications, notices and applicable obligations before adoption.

The earlier snapshot at commit `72b2a759dd020d320e135299dbc31631775c82e6` contained 539 production package/version records. That number described the full production inventory, not 539 unknown licenses. The extracted values were MIT (445), ISC (45), Apache-2.0 (31), BSD-3-Clause (9), BSD-2-Clause (2), Unlicense (2), 0BSD (2), one `(MPL-2.0 OR Apache-2.0)`, one `MIT AND ISC`, and one inferred `MIT*`. The updated report keeps the full inventory separate from the smaller review queue.

A package must not be approved solely because the scanner found a recognizable license identifier. The package metadata and underlying license text still require validation, and required copyright and notice files must be preserved.

## Preferred licenses

Prefer well-understood permissive licenses such as MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD and Zlib, subject to preserving required copyright and notice files.

## Exceptions

Any exception must be recorded in the pull request with the package name and version, exact SPDX identifier or expression, reason for use, distribution impact and reviewer approval. Do not silently add an exception to the CI deny list.

## CI controls

- `pnpm audit --prod --audit-level high` checks production dependency advisories.
- The license inventory checks production dependencies and enforces the GPL/AGPL deny list.
- The report artifact contains the full JSON inventory, unknown/inferred records, additional manual-review records, a CSV queue and a Markdown summary.
- GitHub Actions retains the report artifact for 30 days.
- Dependency Review checks newly introduced dependency vulnerabilities and denied licenses.
- The CI workflow runs these compliance checks on Node 24; type-check, tests and build run on Node 22 and 24.
