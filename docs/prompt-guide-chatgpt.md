# Ellie.ai-templates schrijven: handleiding voor ChatGPT

Geef dit hele bestand aan ChatGPT (plakken of uploaden) en vraag daarna bijvoorbeeld: *"Schrijf een Ellie-template voor een kerstcarrousel met mijn pre-workout."* ChatGPT levert dan alles wat je in Ellie onder **Templates → New template** invult.

---

## 1. Wat Ellie met een template doet

Een template is de **eigen masterprompt** van de verkoper. Ellie stuurt die prompt naar het beeldmodel (OpenAI GPT Image), samen met de productfoto's, en maakt er één beeld of een carrousel van. Dat gebeurt in de Studio, bij een testrun of automatisch in **Daily Drops** (dagelijkse TikTok-posts).

**De prompt is de baas.** Ellie voegt zelf zo goed als niets toe:

| Ellie voegt WEL toe | Ellie voegt NIET toe |
|---|---|
| De productfoto's als referentie, met de opdracht het product exact na te maken (vorm, kleur, label) | Een eigen stijl, camera, licht, pose of sfeer |
| De naam van het product, als de prompt die niet noemt | Een persoon: of er iemand in beeld is, bepaalt de prompt (of anders het model) |
| De productbeschrijving, als de prompt `{description}` niet gebruikt | Tekst op het beeld (geen kop, prijs of call-to-action) |
| Instellingen die de verkoper zelf koppelt (stijl, licht, camera…) | Variatie tussen beelden: de prompt bepaalt wat er per product verschilt |
| De inhoudsregels: alleen volwassenen, niets seksueels of uitdagends, kinderproducten zonder kinderen | |
| Optioneel: "veilige zone" (niets belangrijks onder de TikTok-knoppen) en standaard-kwaliteitsuitsluitingen | |

**In Daily Drops (en bij een testrun) stuurt Ellie alléén de prompt.** Daar gaat niets van bovenstaande "WEL"-kolom mee behalve de productfoto's (en de foto van het gekoppelde avatar) en de inhoudsregels. Geen productnaam of beschrijving erachter, geen gekoppelde instellingen, geen veilige zone, geen standaard-uitsluitingen en geen "Slide 2 of 3"-kop. De placeholders worden wel ingevuld. De prompt moet dus op zichzelf het hele beeld beschrijven. De testrun in de template-editor werkt precies zo, dus wat je daar ziet, krijg je in Daily Drops.

**Wat je dus zelf in de prompt zet:** wie of wat er in beeld is, waar, wat diegene doet, het licht, de camera, de sfeer, en **elke tekst die op het beeld moet**, letterlijk.

---

## 2. De velden die ChatGPT moet invullen

Lever altijd dit blok op, in deze volgorde:

```
NAAM: (max 60 tekens)
WAT HET MAAKT: One image | Carousel
PROMPT: (One image: de volledige prompt. Carousel: wat ELKE slide deelt; mag leeg)
SLIDE 1 … SLIDE N: (alleen bij Carousel: 2–10 slides)
VERMIJDEN: (negatieve prompt, komma's of regels)
WANNEER (EVENEMENTEN): (geen, of één of meer uit de lijst in §7)
DAGEN VOOR HET EVENEMENT: (leeg = standaard per evenement, of 7–90)
POSTTEKST: Ellie writes it per product | Same text for every product
  RICHTING / BESCHRIJVING: …
  HASHTAGS: (max 5)
FORMAAT: 3:4 (aanrader voor Daily Drops) | 9:16 | 1:1 | …
VEILIGE ZONE: aan/uit
STANDAARD-UITSLUITINGEN: aan/uit
```

De **producten** kiest de verkoper zelf in Ellie (verplicht). ChatGPT hoeft daar alleen te zeggen voor welk soort product het template bedoeld is.

### Limieten

| Veld | Maximum |
|---|---|
| Prompt (One image, of het gedeelde deel van een carrousel) | **10.000 tekens** (One image: minstens één zin, 20 tekens) |
| Prompt per slide | 3.000 tekens (minstens 10) |
| Slides | 2–10 |
| Vermijden | 2.000 tekens |
| Richting voor Ellie (posttekst) | 500 tekens |
| Vaste posttekst | 2.000 tekens |
| Hashtags | 5 (alleen letters, cijfers en _; Ellie zet er # voor en maakt alles klein) |

---

## 3. Placeholders

Ellie vult deze in per product. Gebruik ze in plaats van een vaste productnaam, zodat één template voor al je gekozen producten werkt.

| Placeholder | Wordt | Voorbeeld |
|---|---|---|
| `{product}` | "the" + merk + korte naam | `the Vital Pre-workout` |
| `{name}` | korte productnaam | `Pre-workout` |
| `{brand}` | merk (kan leeg zijn) | `Vital` |
| `{description}` | de productbeschrijving | `Berry flavour, 300 g, …` |
| `{person}` | de beschrijving van het gekozen avatar; zonder avatar: "a friendly, natural-looking adult" | `a woman in her thirties, …` |

Regels:
- **Schrijf de prompt in het Engels.** De placeholders worden Engelse zinsdelen ("the Vital Pre-workout"), dus een Engelse prompt leest het vloeiendst. Tekst die óp het beeld komt, schrijf je in de taal van het publiek (meestal Nederlands), tussen aanhalingstekens.
- **Gebruik `{product}` daar waar het product in beeld komt.** Zonder `{product}` en `{name}` voegt Ellie in de Studio de regel "The product in this image is …" toe; in Daily Drops niet, dan weet het model alleen van de foto's wat het product is. Zet `{product}` er dus altijd in.
- **`{description}`** is optioneel. Gebruik je het niet, dan zet Ellie de beschrijving er los achter ("About the product: …"). Gebruik het alleen als de beschrijving echt iets aan het beeld toevoegt. (In Daily Drops wordt een ongebruikte beschrijving niet meegestuurd.)
- **`{person}` alleen als er iemand in beeld moet.** Dan kan de verkoper een avatar koppelen (steeds dezelfde persoon). Zonder `{person}` wordt er geen avatar meegestuurd. Zet je wel een persoon in de prompt maar geen `{person}`, bijvoorbeeld "a young woman", dan kiest het model zelf hoe die eruitziet.
- Iets anders tussen `{ }` laat Ellie staan zoals je het schreef. Gebruik dus geen eigen placeholders.

---

## 4. Zo schrijf je een goede prompt

Beschrijf één concreet beeld, als een fotograaf die een opdracht krijgt:

1. **Soort beeld**: "A candid smartphone photo", "A clean studio product shot", "A flat lay seen from above".
2. **Onderwerp en handeling**: wie of wat, wat er gebeurt, waar `{product}` precies is ("held in her right hand at chest height", "standing on the kitchen counter, label facing the camera").
3. **Omgeving**: plek, achtergrond, rekwisieten.
4. **Licht en camera**: "soft morning window light", "shot at eye level, slight wide angle", "shallow depth of field".
5. **Sfeer en echtheid**: voor TikTok werkt "echt" het best, bijvoorbeeld "looks like a real phone photo, natural skin texture, slight grain, not a stock photo".
6. **Tekst op het beeld** (als je die wilt): letterlijk, tussen aanhalingstekens, met plaats en stijl. Bijvoorbeeld: `Bold white text with a thin black outline at the top: "Mijn ochtend zonder koffie ☕"`. Houd het kort (max ±8 woorden per regel) en zet nooit tekst over het gezicht of het product.
7. **Compositie voor TikTok**: houd bij 3:4 de bovenste ±3% en de onderste ±10% vrij van belangrijke dingen (daar zitten de TikTok-knoppen en het bijschrift). Bij 9:16: boven ±6%, onder een vijfde.

**Wel doen:**
- Eén duidelijk beeld per prompt (geen "or" en geen keuzes laten).
- Het product groot genoeg: alleen ±de helft van de breedte, in de hand minstens een vijfde.
- Concrete details in plaats van bijvoeglijke naamwoorden ("a half-empty shaker with pink liquid" in plaats van "a nice shaker").

**Niet doen:**
- Prijzen, kortingen of deadlines op het beeld als die niet zeker kloppen. Ellie controleert ze niet.
- Logo's of merknamen van anderen, bestaande personen of beroemdheden.
- Iets dat in strijd is met de inhoudsregels (zie §1): Ellie zet die regels er altijd achter, dus zulke prompts mislukken.
- Productkenmerken die niet in de productinformatie staan (smaken, maten, claims).

### Vermijden (negatieve prompt)
Een kommalijst van wat je NIET wilt zien: `cartoon, 3D render, plastic skin, extra fingers, distorted label, cluttered background, watermark, text other than the quoted words`. Zet "Standaard-uitsluitingen" aan voor Ellie's algemene kwaliteitslijst (wazig, vervormd product, watermerken).

---

## 5. Carrousels (meerdere slides)

- **PROMPT** = wat elke slide deelt: de persoon, de plek, het licht, de stijl. Zo blijven de slides één verhaal.
- **SLIDE 1 … N** = per slide wat er te zien is en welke tekst erop staat. Ellie zet er automatisch "Slide 2 of 4 of a carousel:" voor.
- **Dezelfde persoon:** zonder avatar maakt Ellie eerst slide 1 en gebruikt die persoon als referentie voor de rest. Beschrijf de persoon daarom op slide 1 (of in het gedeelde deel), en verwijs op latere slides met "the same woman" / "the same person".
- Laat het product niet op elke slide hoeven: een goede opbouw is **haak → probleem → oplossing met `{product}` → resultaat → call-to-action**. Zet `{product}` op de slides waar het in beeld moet.
- Elke slide: maximaal één korte tekst (kop) plus eventueel één kleine regel.

---

## 6. Posttekst (alleen Daily Drops)

- **Ellie writes it per product** (aanrader): Ellie's copywriter schrijft per product een bijschrift en 3 hashtags. In **Richting** (max 500) zeg je hoe: toon, doelgroep, wat erin moet ("Kort en grappig, voor mensen die vroeg trainen. Noem de smaak."). Je eigen **hashtags** (max 5) komen vóór die van Ellie.
- **Same text for every product**: je schrijft het bijschrift zelf (max 2.000). Daarin mag `{product}`, `{name}` en `{brand}`. Je hashtags worden precies zo gebruikt.
- Bij **Ellie writes it per product** eindigt het bijschrift altijd met de winkelmandregel ("Nu verkrijgbaar via het winkelmandje"). Bij **Same text for every product** voegt Ellie niets toe: zet die regel dan zelf in de tekst als je hem wilt.
- Hashtags: specifiek over het product (soort product, gebruik/niche, één brede categorie). Geen opvulling zoals #fyp, #viral of #tiktokshop.

---

## 7. Evenementen ("When it's used")

Een template kan voor één of meer evenementen bedoeld zijn. Het werkt dan zo:
- **Daily Drops** gebruikt het template alleen in de dagen vóór het evenement, tot en met de dag zelf. Daarbuiten rust het tot het jaar erna.
- **Voorrang**: zolang het evenement eraan komt, krijgt een product dat zo'n template heeft het evenementtemplate, en niet zijn gewone template.
- **Datum**: Ellie telt vanaf de dag waarop de post online gaat, dus de dag na de run.
- **Zonder evenement** wordt het template elke dag gebruikt.
- **De Studio** kan een evenementtemplate altijd gebruiken.
- **Het evenement komt nergens vanzelf in tekst.** Wil je kerst in het beeld, schrijf dat dan in de prompt (kerstboom, lampjes, "Kerstcadeau-tip 🎄").

| Evenement (naam in Ellie) | Datum | Standaard dagen ervoor |
|---|---|---|
| 🎆 New Year | 1 jan | 30 |
| 💙 Blue Monday | 3e maandag van jan | 14 |
| 🧧 Chinese New Year | maankalender | 21 |
| ❤️ Valentine's Day | 14 feb | 30 |
| 🎭 Carnival | 7 weken vóór Pasen (zondag) | 30 |
| 💐 International Women's Day | 8 mrt | 14 |
| 🌙 Eid al-Fitr (Suikerfeest) | maankalender | 30 |
| 🐣 Easter | Paaszondag | 30 |
| 👑 King's Day | 27 apr (26 apr als de 27e op zondag valt) | 30 |
| 🌷 Mother's Day | 2e zondag van mei | 30 |
| 🌤️ Ascension Day | Pasen + 39 | 14 |
| 🕌 Eid al-Adha (Offerfeest) | maankalender | 21 |
| 🕊️ Pentecost | Pasen + 49 | 14 |
| 🎓 Graduation | 15 jun | 30 |
| 👔 Father's Day | 3e zondag van juni | 30 |
| ☀️ Summer holiday | 15 jul | 45 |
| 🏳️‍🌈 Pride | 1e zaterdag van aug | 21 |
| 🎒 Back to school | 1 sep | 30 |
| 🐾 World Animal Day | 4 okt | 14 |
| 🍎 Teachers' Day | 5 okt | 14 |
| 🎃 Halloween | 31 okt | 21 |
| 🛍️ Singles' Day (11.11) | 11 nov | 14 |
| 🏷️ Black Friday | vrijdag na de 4e donderdag van nov | 21 |
| 💻 Cyber Monday | maandag na Black Friday | 14 |
| 🎁 Sinterklaas | 5 dec | 45 |
| 🛒 12.12 sale | 12 dec | 14 |
| 🎄 Christmas | 25 dec | 60 |
| 🥂 New Year's Eve | 31 dec | 30 |

Kies bij **Dagen voor het evenement** een eigen aantal (7–90) als de standaard niet past. Dat aantal geldt dan voor alle gekozen evenementen van dat template.

---

## 8. Voorbeeld: één beeld

```
NAAM: Pre-workout ochtend in de gym
WAT HET MAAKT: One image
PROMPT:
A candid smartphone photo taken by a friend in a busy home gym at 6 a.m. {person} sits on a
weight bench in a grey hoodie, holding {product} at chest height in their right hand, label
facing the camera, a pink shaker on the floor beside them. Soft blue morning light from a
small window on the left, the rest of the room slightly dark. Shot at eye level, slight wide
angle, shallow depth of field, natural skin texture, light grain: it looks like a real phone
photo, not an advert. Bold white text with a thin black outline in the upper third, centred:
"6:00 en nog steeds geen zin 😴". Keep the top 3% and bottom 10% free of text, face and product.
VERMIJDEN: studio lighting, stock photo look, plastic skin, extra fingers, distorted label,
text other than the quoted words, watermark
WANNEER (EVENEMENTEN): geen
POSTTEKST: Ellie writes it per product
  RICHTING: Herkenbaar en een beetje grappig, voor mensen die vroeg trainen. Noem de smaak.
  HASHTAGS: preworkout, gymmotivatie
FORMAAT: 3:4
VEILIGE ZONE: uit (de prompt regelt de ruimte zelf)
STANDAARD-UITSLUITINGEN: aan
```

## 9. Voorbeeld: kerstcarrousel

```
NAAM: Kerstcadeau-tip carrousel
WAT HET MAAKT: Carousel
PROMPT:
Cosy, candid smartphone photos in a Dutch living room in December: a decorated Christmas
tree with warm fairy lights in the background, soft evening lamp light, light grain, real
skin texture. The same {person} on every slide, in a cream knitted jumper.
SLIDE 1: {person} sits on the sofa looking at their phone with a worried face, surrounded by
crumpled wrapping paper. White text with a thin black outline at the top: "Nog geen cadeau? 😩"
SLIDE 2: Close-up of the same person's hands unwrapping a gift box that reveals {product},
label clearly visible. White text at the top: "Dit doet het altijd goed 🎁"
SLIDE 3: The same person smiling, holding {product} next to the Christmas tree, product large
in frame. White text at the top: "Check de prijs in het winkelmandje 👇"
VERMIJDEN: cartoon, 3D render, snow globe effect, extra fingers, distorted label, children,
text other than the quoted words
WANNEER (EVENEMENTEN): Christmas, Sinterklaas
DAGEN VOOR HET EVENEMENT: (leeg: Sinterklaas 45, Kerst 60)
POSTTEKST: Ellie writes it per product
  RICHTING: Cadeautip-toon, warm en persoonlijk. Noem voor wie het een goed cadeau is.
  HASHTAGS: kerstcadeau, cadeautip
FORMAAT: 3:4
VEILIGE ZONE: aan
STANDAARD-UITSLUITINGEN: aan
```

---

## 10. Controle vóór je het oplevert (voor ChatGPT)

- [ ] Prompt in het Engels; tekst op het beeld in het Nederlands, letterlijk tussen aanhalingstekens.
- [ ] `{product}` staat waar het product in beeld is, en het product is groot genoeg en het label is zichtbaar.
- [ ] `{person}` alleen als er iemand in beeld is; bij een carrousel dezelfde persoon op elke slide.
- [ ] Eén concreet beeld per prompt of slide; licht, camera en plek benoemd.
- [ ] Geen prijzen, kortingen, deadlines of claims die niet zeker kloppen; geen bestaande merken of personen; alleen volwassenen.
- [ ] Binnen de limieten (prompt 10.000, slide 3.000, vermijden 2.000, 2–10 slides, max 5 hashtags).
- [ ] Evenement(en) alleen als het template echt bij die gelegenheid hoort.
