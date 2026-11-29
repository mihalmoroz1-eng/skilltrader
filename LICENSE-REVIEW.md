# Production dependency license review

**Snapshot date:** 2026-11-29  
**Scope:** installed production dependency inventory on `feature/market-data-intelligence`  
**Inventory:** 539 package/version records  
**Flagged for manual review:** 5 package/version records  
**Automatically blocked by the current GPL/AGPL deny list:** none of these five

This is a technical source-and-packaging review, not legal advice or final legal clearance. The report flags items for notice handling and human confirmation; a flag does not mean that a package is prohibited.

## Findings

| Package | Locked version | Declared / observed license | Technical finding | Status |
| --- | --- | --- | --- | --- |
| `dompurify` | `3.4.17` | `MPL-2.0 OR Apache-2.0` | The exact tag's package manifest declares an **OR** choice and the source tree contains both the Apache `LICENSE` and `LICENSE-MPL`. This is not a requirement to comply with both licenses simultaneously. If the project elects the Apache-2.0 option, preserve the Apache license and relevant copyright/attribution notices and record that choice. | Source verified; project license choice to record |
| `khroma` | `2.1.0` | `MIT*` in scanner | The exact tag's package manifest has no `license` field, while the repository contains a lowercase `license` file with the MIT text. The asterisk is the scanner's indication that it inferred the license from a file. Preserve the MIT text in third-party notices. | MIT text verified; package metadata omission documented |
| `robust-predicates` | `3.0.2` | `Unlicense` | The exact tag's manifest declares Unlicense and the repository contains the corresponding public-domain dedication and disclaimer. Include the notice text in the project's third-party notices as a conservative attribution practice. | Source verified |
| `victory-vendor` | `36.9.2` | `MIT AND ISC` | The exact tag's manifest declares both MIT and ISC. Its README says the package is MIT and its vendored D3-related modules carry their own licenses; the build script copies each vendored module's `LICENSE` into `lib-vendor/<module>/LICENSE`. The package subdirectory in the source tag has no root `LICENSE.txt`, although its `.npmignore` whitelists that filename and the monorepo has a root MIT `LICENSE.txt`. A separate exact-version archive review also reports no package-root LICENSE in the published 36.9.2 archive. The MIT text therefore needs to be included as a supplementary notice when distributing this package, while retaining every bundled `lib-vendor` license file. | **Packaging action implemented in CI; pending artifact verification:** the upstream Formidable MIT text is stored in `third-party-licenses/victory-vendor-MIT-LICENSE.txt`; CI copies it into `dist/THIRD-PARTY-NOTICES/victory-vendor/` and separately copies every `lib-vendor/**/LICENSE` file. |
| `wouter` | `3.7.1` | `Unlicense` | The exact tag's package manifest declares Unlicense and the repository contains the corresponding public-domain dedication and disclaimer. Include the notice text in the project's third-party notices as a conservative attribution practice. | Source verified |

## Required release-notice handling

1. Preserve the selected DOMPurify license text and upstream attribution. If Apache-2.0 is selected from its `OR` expression, record that selection.
2. Include the MIT license text for `khroma@2.1.0`; the package metadata omission must not cause the source license text to be omitted.
3. Include the Unlicense texts for `robust-predicates@3.0.2` and `wouter@3.7.1`.
4. For `victory-vendor@36.9.2`, CI now copies the package-level Formidable MIT text from `third-party-licenses/victory-vendor-MIT-LICENSE.txt` and preserves the separate license files found under `lib-vendor`.
5. CI now assembles the notice directory under `dist/THIRD-PARTY-NOTICES` and uploads the production build as `skilltrader-production-build-with-notices`. This implementation remains pending a successful run and inspection of the resulting artifact.

## Exact upstream evidence

- DOMPurify 3.4.17: [package.json](https://github.com/cure53/DOMPurify/blob/3.4.17/package.json), [Apache LICENSE](https://github.com/cure53/DOMPurify/blob/3.4.17/LICENSE), [MPL LICENSE-MPL](https://github.com/cure53/DOMPurify/blob/3.4.17/LICENSE-MPL).
- khroma 2.1.0: [package.json](https://github.com/fabiospampinato/khroma/blob/v2.1.0/package.json), [lowercase license file](https://github.com/fabiospampinato/khroma/blob/v2.1.0/license).
- robust-predicates 3.0.2: [package.json](https://github.com/mourner/robust-predicates/blob/v3.0.2/package.json), [LICENSE](https://github.com/mourner/robust-predicates/blob/v3.0.2/LICENSE).
- victory-vendor 36.9.2: [package.json](https://github.com/FormidableLabs/victory/blob/v36.9.2/packages/victory-vendor/package.json), [README](https://github.com/FormidableLabs/victory/blob/v36.9.2/packages/victory-vendor/README.md), [build script](https://github.com/FormidableLabs/victory/blob/v36.9.2/packages/victory-vendor/scripts/build.js), [monorepo MIT LICENSE.txt](https://github.com/FormidableLabs/victory/blob/v36.9.2/LICENSE.txt), [exact-version archive review](https://moonshotai.github.io/TCSExam/docs/environments/lean-base/proofwidgets-npm/).
- wouter 3.7.1: [package.json](https://github.com/molefrog/wouter/blob/v3.7.1/packages/wouter/package.json), [LICENSE](https://github.com/molefrog/wouter/blob/v3.7.1/LICENSE).

## Scope limitations

- The counts represent package/version occurrences in the installed production dependency tree, not unique product features or direct dependencies only.
- The GPL/AGPL CI deny-list check passed on this snapshot. That result does not replace review of other licenses or distribution obligations.
- The manual queue must be refreshed when the production dependency tree changes.
