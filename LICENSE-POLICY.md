# Dependency and open-source license policy

## Scope

This policy applies to production dependencies and to new or updated dependencies introduced through pull requests. The dependency inventory is generated from the installed production dependency tree.

## Automatically rejected

The production dependency audit fails when it finds a GNU GPL or GNU AGPL license, including the SPDX versioned and -only / -or-later identifiers for GPL-1.0, GPL-2.0, GPL-3.0, AGPL-1.0 and AGPL-3.0.

The pull-request dependency review applies the same deny list to dependency changes. It also fails on newly introduced vulnerabilities rated High or Critical.

## Manual review required

Unknown, guessed, missing or non-SPDX license declarations are printed by the CI inventory step and must be reviewed before approving a dependency change. The report uses the scanner's `--unknown` mode so a license inferred from a README or license file is visibly marked as UNKNOWN for review; this label means the value was inferred, not that the source license text is necessarily absent. A package must not be approved solely because the scanner could not identify its declared license.

The audit snapshot at commit `72b2a759dd020d320e135299dbc31631775c82e6` returned 539 production packages from the scanner's unknown-or-inferred filter. The extracted license values in that snapshot were predominantly MIT (445), ISC (45) and Apache-2.0 (31), with smaller counts of BSD, 0BSD, Unlicense and combined expressions. These are scanner findings, not legal clearance: the package metadata and underlying license text still require validation.

LGPL, MPL, EPL, CDDL, SSPL, BUSL and other source-available or reciprocal licenses are not treated as automatically safe or automatically prohibited by the current deny list. Review the exact SPDX expression, linking/distribution model, modifications, notices and applicable obligations before adoption.

## Preferred licenses

Prefer well-understood permissive licenses such as MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD and Zlib, subject to preserving required copyright and notice files.

## Exceptions

Any exception must be recorded in the pull request with the package name and version, exact SPDX identifier or expression, reason for use, distribution impact and reviewer approval. Do not silently add an exception to the CI deny list.

## CI controls

- pnpm audit --prod --audit-level high checks production dependency advisories.
- The license inventory checks production dependencies and enforces the GPL/AGPL deny list.
- Unknown or guessed production licenses are emitted for explicit review.
- Dependency Review checks newly introduced dependency vulnerabilities and denied licenses.
- The CI workflow runs these compliance checks on Node 24; type-check, tests and build run on Node 22 and 24.
