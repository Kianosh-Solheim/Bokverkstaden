# Bokverkstaden – merknader for Claude

- Brukaren av appen er 80 år. Grensesnittet er på **nynorsk**, med store knappar (minst 52 px), klare ord og ingen faguttrykk. Ikkje legg til val som ikkje trengst.
- Bøkene er Markdown-filer i `Dokument/Bokverkstaden/<Tittel>/kapittel/`. Endringar må aldri kunne øydeleggje eller miste tekst: bruk `writeAtomic`, ta tryggleikskopi (`lib.snapshot`) før alt som slettar eller erstattar.
- Motoren (`src/core/`) skal fungere utan Electron, og `npm test` skal gå grønt før ein ny versjon.
- Blokkrekkjefølgja i `typst.js` (`buildInterior`) og `epub.js` må vere lik: sidetala i e-boka kjem frå `<blokk>`-merka i Typst. Begge brukar `plan.js` for kapittelrekkjefølgje, nummer og titlar.

## Ny versjon (det appen hos far hentar)

1. Skriv kva som er nytt i `RELEASE_NOTES.md` (nynorsk, kort, for ein vanleg lesar).
2. `npm version patch --no-git-tag-version` (eller `minor`), commit og `git push` til `main`. Workflowen lagar taggen sjølv når versjonen er ny.
3. Workflowen `release.yml` byggjer og legg ut `Bokverkstaden-arm64-mac.zip` og `Bokverkstaden.dmg`. Namnet på zip-fila må ikkje endrast; oppdateraren ser etter akkurat det.
