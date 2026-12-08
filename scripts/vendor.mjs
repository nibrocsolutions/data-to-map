import * as esbuild from "esbuild";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

await esbuild.build({
  entryPoints: ["scripts/vendor-entry.js"],
  bundle: true,
  format: "esm",
  minify: true,
  outfile: "js/vendor/d3-geo.js",
  legalComments: "none",
  banner: {
    js: "/* d3-geo — ISC license. Copyright 2010-2026 Mike Bostock. */",
  },
});

const muxer = readFileSync("node_modules/mp4-muxer/build/mp4-muxer.mjs", "utf8");
writeFileSync(
  "js/vendor/mp4-muxer.js",
  `/* mp4-muxer — MIT license. Copyright (c) 2023 Vanilagy. */\n${muxer}`,
);
copyFileSync("node_modules/mp4-muxer/LICENSE", "js/vendor/LICENSE-mp4-muxer.txt");
writeFileSync(
  "js/vendor/LICENSE-d3-geo.txt",
  `Copyright 2010-2026 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
`,
);
console.log("vendored d3-geo and mp4-muxer");
