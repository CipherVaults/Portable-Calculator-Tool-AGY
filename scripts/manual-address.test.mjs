#!/usr/bin/env node
// The manual speaks to its reader in one way per language: Sie in German, tú in Spanish.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const texts = lang => Object.entries(JSON.parse(readFileSync(
  new URL("../Documentation/manual-source/locales/" + lang + ".json", import.meta.url), "utf8")))
  .flatMap(([chapter, block]) => Object.entries(block).map(([field, text]) => [chapter + "/" + field, text]));
// Leave out placeholders and literal input. They hold app labels and formulas.
const words = text => text.replace(/\{\w+\}|`[^`]*`/g, " ");
const found = (lang, pattern) => texts(lang).filter(([, text]) => pattern.test(words(text))).map(([where]) => where);
// Commands stand at the start of a clause, so nouns such as "Suche" elsewhere are fine.
const command = list => new RegExp("(?:^|[.!?:;,]\\s+|\\b(?:und|oder|dann|danach|y|o|e|luego)\\s+)(?:" + list + ")(?!\\p{L})(?! Sie)", "iu");

test("the German manual says Sie", () => {
  assert.deepEqual(found("de", /(?<!\p{L})(?:du|dich|dir|dein(?:e[mnrs]?)?|euch|euer|eure\p{L}*)(?!\p{L})/iu), []);
  assert.deepEqual(found("de", command("wähle|öffne|gib|drücke|prüfe|setze|tippe|ziehe|zeichne|ändere|vergleiche|verwende|" +
    "füge|probiere|trenne|trage|schalte|speichere|lösche|exportiere|bewahre|behalte|notiere|blende|bewege|lass|lasse|lege|lies|nutze")), []);
});

test("the Spanish manual says tú", () => {
  assert.deepEqual(found("es", /(?<!\p{L})ustedes(?!\p{L})|(?<!\p{L})usted(?!\p{L})/iu), []);
  assert.deepEqual(found("es", command("elija|use|abra|introduzca|añada|pulse|seleccione|toque|escriba|marque|arrastre|" +
    "despliegue|transfiera|busque|amplíe|guarde|restablezca|repita|compruebe|cambie|revise|vuelva|haga|puede (?:invertir|añadir|introducir)")), []);
});
