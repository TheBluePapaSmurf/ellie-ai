# Event-templates: plan

Datum: 2026-12-19. Vervolg op "My templates" en "Daily Drops met eigen templates" (PR #43).

## 1. Wat we willen

1. **Langere prompt**: de prompt van een template gaat van 6.000 naar **10.000 tekens**. Het beeldmodel kan dat aan (OpenAI accepteert ruim 30.000 tekens). Een dia van een carrousel blijft 3.000 tekens en "Vermijden" blijft 2.000.
2. **Evenementen per template**: bij een template kies je voor welke commerciële evenementen hij bedoeld is, bijvoorbeeld Kerst, Valentijnsdag of Koningsdag. Je kunt er meerdere kiezen.
3. **Automatisch in Daily Drops**: een template met evenementen doet alleen mee in de **periode vóór** het eerstvolgende evenement (standaard per evenement, bij Kerst 60 dagen; zie 4), tot en met de dag zelf. Is het evenement al geweest, of duurt het nog langer dan 60 dagen, dan doet het template niet mee.
   - Een template **zonder** evenement doet altijd mee, zoals nu.
   - Voorbeeld: je schrijft een kersttemplate voor product A, B en C en zet het aan bij Daily Drops. Vanaf 26 oktober maakt Ellie er vanzelf posts mee, tot en met kerst. Daarna rust het template tot 26 oktober het jaar erna.

## 2. Commerciële evenementen (Nederland)

Een rekenregel per evenement, zodat elk jaar vanzelf klopt. Er komen geen datums in de database.

### Vaste datum

| Evenement | Datum | Opmerking |
|---|---|---|
| Nieuwjaar / goede voornemens | 1 januari | sport, dieet, opruimen |
| Valentijnsdag | 14 februari | grootste cadeaumoment van het voorjaar |
| Internationale Vrouwendag | 8 maart | |
| Koningsdag | 27 april (26 april als de 27e een zondag is) | oranje, buiten, feest |
| Dierendag | 4 oktober | huisdierproducten |
| Dag van de Leraar | 5 oktober | kleine cadeaus |
| Halloween | 31 oktober | verkleden, snoep, decoratie |
| Singles' Day (11.11) | 11 november | grote online kortingsdag, ook bij TikTok Shop |
| 12.12-sale | 12 december | TikTok Shop-kortingsdag |
| Sinterklaas | 5 december | cadeaus (intocht medio november) |
| Kerst | 25 december | grootste cadeauseizoen |
| Oud en nieuw | 31 december | feest, outfits, glitter |

### Rekenregel (verschuift per jaar)

| Evenement | Regel | 2027 |
|---|---|---|
| Blue Monday | 3e maandag van januari | 18 jan |
| Carnaval | zondag t/m dinsdag vóór Aswoensdag (Pasen − 49 t/m − 47) | 7–9 feb |
| Pasen | Paaszondag (rekenregel van Gauss) | 28 mrt |
| Moederdag | 2e zondag van mei | 9 mei |
| Hemelvaart | Pasen + 39 | 6 mei |
| Pinksteren | Pasen + 49 | 16 mei |
| Vaderdag | 3e zondag van juni | 20 jun |
| Black Friday | vrijdag na de 4e donderdag van november | 26 nov |
| Cyber Monday | maandag na Black Friday | 29 nov |

### Maankalender (per jaar uit een tabel)

| Evenement | 2027 | 2028 | Opmerking |
|---|---|---|---|
| Chinees Nieuwjaar | 6 feb | 26 jan | |
| Suikerfeest (einde ramadan) | ± 9 mrt | ± 26 feb | datum hangt af van de maan; controleren bij de bouw |
| Offerfeest | ± 16 mei | ± 5 mei | idem |

De tabel loopt tot en met 2030. Een evenement zonder datum in de tabel doet niet mee, en de beheerder ziet daarover een waarschuwing.

### Seizoenen (een periode, geen dag)

Deze zijn ook commercieel, maar hebben geen vaste dag. Ze doen mee met een vaste einddatum (zie 4).

| Seizoen | Periode | Einddatum |
|---|---|---|
| Zomervakantie / festivals | juli – augustus | einddatum 15 juli (begin vakantie Midden) |
| Terug naar school | eind augustus | einddatum 1 september |
| Geslaagd / examens | juni | einddatum 15 juni |
| Pride Amsterdam | begin augustus | 1e zaterdag van augustus |

## 3. Hoe het werkt

### Template
- Nieuw veld `events` (lijst van evenementsleutels; leeg = altijd). Kolom `custom_templates.events text[]`, standaardwaarde leeg, zodat bestaande templates blijven zoals ze zijn.
- Eén lijst `COMMERCIAL_EVENTS` in templates `contracts/events.ts`, met per evenement een sleutel, een naam (nl/en) en een regel (`fixed`, `nthWeekday`, `easterOffset` of `table`). Een pure functie `nextOccurrence(event, today)` geeft de eerstvolgende datum, en `activeEvent(template, postDay)` geeft het eerstvolgende evenement waarvoor het template nu meedoet (of null). Elk evenement heeft een standaardperiode `leadDays`, en het template kan die overschrijven met `custom_templates.event_lead_days` (null = standaard).
- Editor: in stap 1 ("Wat het maakt") komt een keuzelijst "Voor welk evenement?" (meerdere mogelijk, optioneel), met per keuze de eerstvolgende datum en "actief vanaf …".
- Bibliotheek: een label per evenement op de kaart, bijvoorbeeld "🎄 Kerst · actief vanaf 26 okt" of "rust tot 26 okt".

### Daily Drops
- Op de dag van een run neemt `DailyRunner` alleen de templates die **nu meedoen**. Daarna gaat alles zoals nu: `productsForTemplates`, de gewone keuze (vastgezet, favorieten, rotatie) en `assignOwnTemplates`.
- Producten waarvan álle templates rusten, komen die dag dus niet in de drop. Zo wil je het: een kerstproduct verschijnt alleen rond kerst.
- Rusten al je gekozen templates, dan wordt de run overgeslagen met een nieuwe reden `out_of_season` ("Je templates rusten tot …"), naast de bestaande `no_templates`.
- **Datum**: posts gaan de dag ná de run online. Daarom telt de **postdag** (rundatum + 1, in de tijdzone van het schema). Een run op 25 december post op tweede kerstdag en doet niet meer mee.
- Instellingenpagina van Daily Drops: bij elk gekozen template staat of het nu meedoet, en zo niet, tot wanneer het rust.

### Studio
- De Studio verandert niet: daar kies je een template zelf, dus ook een kersttemplate in juni.

## 4. Besluiten (2026-12-19)

1. **Evenement gaat voor.** Zolang een evenement binnen zijn periode is, krijgt een product dat een template voor dat evenement heeft altijd dát template (`assignOwnTemplates`: eerst de evenementtemplates die meedoen, daarna pas de gewone). Hebben twee evenementen tegelijk een template voor hetzelfde product (bijvoorbeeld Sinterklaas en Kerst), dan gaat het **eerstvolgende** evenement voor. Daarbuiten geldt de gewone afwisseling.
2. **Een periode per evenement**, per template aan te passen (7–90 dagen). Dit zijn de standaarden:

   | Dagen | Evenementen |
   |---|---|
   | 60 | Kerst |
   | 45 | Sinterklaas, zomervakantie |
   | 30 | Nieuwjaar, Valentijnsdag, Carnaval, Pasen, Koningsdag, Moederdag, Vaderdag, Suikerfeest, geslaagd, terug naar school, oud en nieuw |
   | 21 | Chinees Nieuwjaar, Offerfeest, Halloween, Black Friday, Pride |
   | 14 | Blue Monday, Vrouwendag, Hemelvaart, Pinksteren, Dierendag, Dag van de Leraar, Singles' Day, Cyber Monday, 12.12 |

   Met meerdere evenementen op één template heeft elk evenement zijn eigen periode. Een eigen aantal dagen op het template geldt voor alle gekozen evenementen.
3. **Geen tekst.** Het evenement bepaalt alleen wanneer een template meedoet. Er komt geen `{event}` en niets in de prompt of de posttekst: wat het template over kerst zegt, schrijf je zelf.
4. **Seizoenen doen mee**, met een vaste einddatum: geslaagd tot 15 juni, zomervakantie tot 15 juli, Pride op de 1e zaterdag van augustus, terug naar school tot 1 september.

## 5. Bouwen (na akkoord)

1. Prompt 6.000 → 10.000 tekens (contracts, editor-teller, test).
2. `contracts/events.ts` met de regels en `nextOccurrence`/`inSeason`, en tests per regel voor 2027–2030 (Pasen, Moederdag, Black Friday, Koningsdag op zondag).
3. Migratie `custom_templates.events`, plus opslaan, de DTO en `CustomTemplateRules.events`.
4. Editor: de evenementenkeuze; bibliotheek: de labels.
5. Daily: templates filteren op de postdag, de reden `out_of_season`, de status in de instellingen en tests in `selection.test.ts`.
6. CLAUDE.md bijwerken, `pnpm check`, browsercheck, en een nieuwe branch van main (PR #43 is al samengevoegd).
