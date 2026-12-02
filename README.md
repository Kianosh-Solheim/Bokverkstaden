# Bokverkstaden

Ein Mac-app for å skrive og setje bøker: til trykk hos Amazon KDP, som e-bok (EPUB) og som PDF til skjerm.
Laga for å vere enkel å bruke, med store knappar og nynorsk grensesnitt.

## Kva appen gjer

- **Skriv**: Word-liknande skrivefelt med overskrift, feit, kursiv, sitat, fotnote, bilete og skilje (* * *). Stavekontroll (macOS sin, på nynorsk, bokmål eller britisk engelsk).
- **Rett i sidevisinga og e-boka**: under Utforming kan ein klikke på ei side for å rette avsnittet der (Typst-merka har posisjonen til kvart avsnitt), eller skrive rett i ei lesebrettvising. Alt blir lagra i dei same Markdown-filene.
- **Hent inn**: EPUB (kapittel, bilete, fotnotar, metadata), Word-filer (`.docx`, med fotnotar og bilete) og Markdown-filer. Boka blir delt i kapittel ved overskriftene og ved linjer som «Kapittel 3 – Tittel». Tittelsider før første kapittel blir lesne: tittel, undertittel, forfattar, ISBN, rettar/kontakt, «Av same forfattar» og forord.
- **Kapitteltitlar**: «Kapittel 2 – Morgonen» blir sett som «kapittel 2» over «Morgonen». Kapittel kan merkast som forord eller etterord (frontmatter i Markdown-fila: `slag: forord`).
- **Utforming**: tre bokmalar (roman, minnebok med bilete, dikt), bokstorleik, tekststorleik, kapittel på høgre side, innhaldsliste, stor forbokstav over to linjer. Førehandsvising av oppslag med margane for trykk.
- **Om boka**: tittel, undertittel, forfattar, forlag, ISBN, år og sida bak tittelsida (kolofon). Liste over andre bøker forfattaren har gitt ut (felles for alle bøkene, lagra i `Bokverkstaden/forfattar.json`), fremst eller bakarst i boka.
- **Omslag**: baksidetekst, bilete og farge. Ryggen blir rekna ut frå sidetalet.
- **Lag bok**:
  - KDP-innmat (PDF) med innermarg etter sidetalet, slik Amazon krev, og omslag (PDF) med 3,2 mm utfallande kant.
  - EPUB 3 med `page-list` (og NCX `pageList`), så lesebrett kan vise sidetala frå papirboka.
  - PDF til skjerm, med framsida fyrst.

Typesetjinga skjer med [Typst](https://typst.app) og skrifta EB Garamond (begge følgjer med appen).

## Kvar bøkene ligg

```
Dokument/Bokverkstaden/<Tittel>/
  bok.json          tittel, forfattar, utforming, omslag
  kapittel/*.md     eitt Markdown-dokument per kapittel (kan opnast i Obsidian)
  bilete/
  Ferdige bøker/    PDF og EPUB
  .versjonar/       automatiske tryggleikskopiar (zip), og sletta kapittel
```

- Alt blir lagra av seg sjølv medan han skriv (atomisk skriving, så filene ikkje blir øydelagde).
- Ein tryggleikskopi (zip) blir laga minst kvart 10. minutt, før sletting/innhenting/gjenoppretting og ved avslutting. Alle frå dei siste to døgna blir tekne vare på, deretter éin per dag i eitt år.
- Er iCloud Drive slått på, blir heile bokmappa kopiert til `iCloud Drive/Bokverkstaden (tryggleikskopi)/` kvart minutt medan han skriv.
- «Vis eldre utgåver» på startsida hentar fram ein tidlegare kopi (og tek vare på den noverande først).

## Installere første gong

Appen er ikkje signert med ein Apple Developer-konto, så macOS åtvarar ved første opning dersom ho er lasta ned med ein nettlesar. Den enklaste måten er å installere med Terminal (då blir ho ikkje merkt som nedlasta):

```bash
curl -L https://github.com/Kianosh-Solheim/bokverkstaden/releases/latest/download/Bokverkstaden-arm64-mac.zip -o /tmp/Bokverkstaden.zip \
  && ditto -x -k /tmp/Bokverkstaden.zip /Applications \
  && open /Applications/Bokverkstaden.app
```

Alternativt: last ned `Bokverkstaden.dmg`, dra appen til Programmer, prøv å opne ho, og gå så til **Systeminnstillingar › Personvern og tryggleik › Opne likevel**.

Etter det oppdaterer appen seg sjølv.

## Oppdateringar

1. Appen spør `https://api.github.com/repos/Kianosh-Solheim/bokverkstaden/releases/latest` ved oppstart og kvar sjette time. **Repoet må vere offentleg** (eller i alle fall releasane), elles får appen ikkje sjå dei.
2. Finst det ein nyare versjon, ser han «Ein ny versjon er klar» på startsida.
3. «Oppdater no» lagrar alt, lastar ned `Bokverkstaden-arm64-mac.zip`, pakkar ut, og eit lite skript byter ut appen når ho er lukka og opnar ho att.

### Slik legg du ut ein ny versjon

```bash
# 1. Endre koden, og skriv kva som er nytt (på nynorsk, det er dette faren ser):
$EDITOR RELEASE_NOTES.md
# 2. Auk versjonen og push til main:
npm version patch --no-git-tag-version   # 1.0.0 → 1.0.1
git commit -am "Versjon 1.0.1" && git push
```

Når versjonen i `package.json` endrar seg på `main`, lagar GitHub Actions (`.github/workflows/release.yml`) taggen og versjonen sjølv. Workflowen testar motoren, byggjer appen på ein Mac, signerer han lokalt (ad hoc), og legg ut zip og dmg som ein ny versjon.

## Utvikling

```bash
npm install
npm run fetch-typst     # hentar Typst for maskina du er på, til vendor/typst
npm start               # byggjer grensesnittet og opnar appen
npm test                # lagar ei prøvebok og alle filtypane
```

Mappestruktur:

- `electron/` hovudprosess, preload og oppdatering
- `src/core/` motoren: Markdown-lesing, Typst-kjelde, EPUB, KDP-mål, bibliotek og tryggleikskopiar, innhenting
- `renderer/` grensesnittet (TipTap-skrivefelt, bunta med esbuild)
- `assets/fonts/` EB Garamond og Atkinson Hyperlegible (SIL Open Font License)

## Kjende avgrensingar

- Stavekontrollen er macOS sin eigen. macOS vel språk ut frå teksten; vel nynorsk/bokmål/engelsk under «Korrektur» for orddeling og typografi i boka.
- Innmaten har ikkje utfallande bilete (bilete går til margen). Omslaget har utfallande kant.
- Berre Mac med Apple-brikke (M1 og nyare) blir bygd.
