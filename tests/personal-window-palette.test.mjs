import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const styles = name => readFileSync(new URL(`../styles/${name}.css`, import.meta.url), "utf8");
const main = styles("main");
const ring = styles("spell-storing-ring");
const curse = styles("curse-eater");

test("personal windows share the Rebreya palette and reference defined tokens", () => {
  for (const css of [ring, curse]) {
    assert.match(css, /\.window-content\s*\{[^}]*background:\s*var\(--rm-surface-window\)/);
    assert.match(css, /-meter \.(?:filled|lit)\s*\{[^}]*background:[^;]*var\(--rm-accent/);
    assert.doesNotMatch(css, /#[\da-f]{3,8}\b/i);
    for (const [, token] of css.matchAll(/var\((--rm-[\w-]+)\)/g)) {
      assert.ok(main.includes(token + ":"), token);
    }
  }
});

test("ring keeps the pact distinction, overflow warning and visible keyboard focus", () => {
  assert.match(ring, /\.sr-slot\.sr-pact\s*\{[^}]*--rm-accent-2/);
  assert.match(ring, /\.sr-slot\.sr-over\s*\{[^}]*border-style:\s*dashed;[^}]*--rm-negative/);
  assert.match(ring, /\.sr-search:focus-within[^{]*\{[^}]*--rm-accent/);
  assert.match(ring, /:focus-visible[^{]*\{[^}]*--rm-accent/);
});

test("the transparent clear button contrasts with the search input", () => {
  assert.match(ring, /\.sr-search button\s*\{[^}]*color:\s*var\(--rm-text-secondary\)/);
});

test("an unequipped or unattuned ring has a warning label and icon", () => {
  assert.match(ring, /\.sr-owner \.sr-warn,\s*\.rm-spell-ring \.sr-owner \.sr-warn i\s*\{[^}]*color:\s*var\(--rm-warning\)/);
});

test("curse eater highlights the upcoming tier and the ability chooser", () => {
  assert.match(curse, /\.ce-row\.next\s*\{[^}]*border-color:\s*var\(--rm-accent\)/);
  assert.match(curse, /\.ce-choice button\s*\{[^}]*background:\s*var\(--rm-accent\)/);
  assert.match(curse, /\.ce-choice button[^{]*:focus-visible[^{]*\{[^}]*--rm-accent/);
});
