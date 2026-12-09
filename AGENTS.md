# Working on this repository

Read README.md and the relevant guide. Keep project-specific artwork, gameplay and platform rules outside the shared modules. Use one FrameHost and renderer per dynamic main canvas; adapters do not start their own animation loop.

Run `npm test` and `npm run build` after code changes. Run `npm run docs:index` after changing indexed documentation; ordinary development is not blocked by stale indexes, but `npm run docs:check` and release checks are strict. Do not edit vendor files without recording the upstream version and local changes.

Never commit credentials, account state, generation-service tools, caches or personal paths. Run `npm run source:check` before publishing. Native platform tests and desktop browser tests are different evidence; do not substitute one for the other. No automatic release or version bump for ordinary fixes.

In the maintainer's local workspace, new files, caches, previews and downloads belong on D:. This local storage preference is not a restriction on people using the open-source library.

For iqiyi preview QA, use the actual upstream preview component, validator and Service Worker cached by tools/official-preview-runtime.mjs. Do not substitute the old geometry shells or require creator login/upload for local QA. Preserve pinned source provenance; upstream code stays in ignored work/ and outside the uploaded app. See docs/official-preview.md.
