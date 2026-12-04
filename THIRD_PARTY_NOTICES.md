# Third-party components and artwork

Original framework code, documentation, island gameplay and the island artwork included here are released by huajia under the root MIT license. The island artwork belongs to the maintainer; this release does not grant rights to unrelated commercial works or real people's likenesses.

Vendored components retain their own notices and are not relicensed by the root license:

| Component | Source / version | License | Included notice |
| --- | --- | --- | --- |
| Rigby2D | [jaisurya-dev-art/rigby2d](https://github.com/jaisurya-dev-art/rigby2d), 0.5.0, revision d3cc4010f41da43ff970154756b4c000110bdcc7 | MIT option of MIT OR Apache-2.0 | vendor/rigby2d-0.5.0/LICENSE-MIT, LICENSE-APACHE, SOURCE.txt |
| Little City | [yaoderek/littlecity.io](https://github.com/yaoderek/littlecity.io), source imported 2026-11-28, with documented island adaptations | MIT | examples/island/vendor/littlecity/LICENSE and PROVENANCE.md |

Installed build dependencies are pinned by package-lock.json. Their license texts remain in the installed packages. Direct dependencies: Three.js (MIT), PixiJS (MIT), Vite (MIT), esbuild (MIT), Terser (BSD-2-Clause), Acorn (MIT), Prettier (MIT). PixiJS is optional for runtime users; the island uses Three.js through Little City. These packages are installed through npm rather than copied as uncredited source.

The optional font tool imports FontTools (MIT) and Brotli support (MIT). No font binary is bundled. A font's own license still applies to any subset; provide its notice and check any reserved-name requirements. Do not assume that possessing a font file grants redistribution rights.

No native host SDK, private API manual, generation-service integration, credential, actor image or commercial music is included. The island's small feedback sounds are synthesized by its code; text uses system fonts.

Vite also installs Lightning CSS and its platform bindings under MPL-2.0. They are unmodified development dependencies obtained through npm; their source package and notices remain available through the package lock. They are not included in this repository under MIT. Additional transitive packages use MIT, ISC, BSD, Apache-2.0 or 0BSD; see docs/dependency-licenses.json for the pinned package inventory.
