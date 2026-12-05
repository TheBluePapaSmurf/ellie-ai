# TikTok Shop-link → product automatisch invullen (onderzoek, 5 dec 2026)

## Vraag
Een verkoper plakt een TikTok Shop-productlink; Ellie vult naam, beschrijving, prijs en foto's vooraf in.
Veel producten staan alleen op TikTok Shop en niet op een eigen website.

## Wat ik getest heb
Gewone server-fetch (curl, browser-User-Agent) op 5 dec 2026:

| URL | Resultaat |
|---|---|
| `https://www.tiktok.com/shop` | 200, `<title>Security Check` (captcha-pagina, geen productdata) |
| `https://shop.tiktok.com/view/product/<id>` | idem: Security Check |
| `https://www.tiktok.com/shop/pdp/<id>` | redirect naar `shop.tiktok.com/nl/pdp/<id>` (NL-storefront bestaat), lege body |

Conclusie: zonder de captcha te omzeilen levert een directe fetch niets op, ook geen `og:`-tags.
Captcha's omzeilen (headless browsers met stealth, captcha-solvers, residentiële proxies) is uitgesloten:
het is in strijd met de TikTok-voorwaarden, breekt regelmatig en is juridisch een risico voor een betaalde SaaS.

## Opties

### 1. Officiële TikTok Shop Open API (aanbevolen)
Onze gebruikers zijn de verkopers zelf — precies het scenario waarvoor de API bestaat.
- Ellie registreert als **App developer / ISV** in TikTok Shop Partner Center (niet als seller developer).
- Verkoper klikt "Koppel TikTok Shop" → OAuth via `https://services.tiktokshop.com/open/authorize?service_id=…&state=…`
  → callback met `code` (30 min geldig, eenmalig) → `GET https://auth.tiktok-shops.com/api/v2/token/get`
  (app_key, app_secret, auth_code, `grant_type=authorized_code`). Access token ±7 dagen, refresh token zolang de koppeling geldt.
- `Get Authorized Shops` geeft de `shop_cipher` (verplicht bij shop-endpoints).
- Daarna Products API (Get Product List / Get Product Detail): titel, beschrijving, afbeeldingen, SKU's met prijs.
- Calls: `https://open-api.tiktokglobalshop.com`, query `app_key`, `timestamp` (±5 min), `sign` (HMAC-SHA256 met app_secret), header `x-tts-access-token`.
- Webhooks: `SELLER_DEAUTHORIZATION`, `UPCOMING_AUTHORIZATION_EXPIRATION`.

UX: de verkoper plakt een link óf kiest uit "Mijn TikTok Shop-producten". De link wordt alleen gebruikt om het
`product_id` te bepalen (korte deellinks zoals `vt.tiktok.com/…` volgen we via de redirect-`Location` zonder de pagina te laden);
de data komt uit de API van de gekoppelde shop. Bonus: een lijst + bulk-import van alle producten zonder te plakken.

Beperkingen / open punten (verifiëren in Partner Center — de officiële docs-pagina's laden niet zonder JavaScript):
- Werkt alleen voor producten uit de **eigen, gekoppelde shop** (geen willekeurige concurrentproducten). Voor ons doel prima.
- Doorlooptijd: registratie ±5 werkdagen, app-review 3–5, testbare build 7–10; Custom app kan zonder publieke listing
  maar is beperkt tot ±25 koppelingen voordat review nodig is. Publieke app in de App & Service Store voor schaal.
- NL is sinds 15 juni 2026 een TikTok Shop-markt; nog te bevestigen dat de EU-markten (NL/BE/DE) in de Partner Center-regio-lijst
  staan voor ISV-apps, en welke scope precies nodig is (vermoedelijk "Product Basic", alleen lezen).

### 2. Betaalde scraping-API's (Apify-actors, Datapika e.d.)
Werken door de bot-detectie heen voor publieke listings. Niet aanbevolen: schending van TikTok-voorwaarden
(via een derde partij blijft het ons product), onvoorspelbare uitval, en datalevering via een ongecontroleerde partij.

### 3. Fallback zonder API (direct bouwbaar)
Voor verkopers die (nog) niet koppelen: plak tekst of upload screenshots → bestaande text-model (vision, `TEXT_MODELS`)
haalt naam, beschrijving en prijs eruit en vult het productformulier; foto's gaan via de normale uploadflow.
Valt binnen de huidige architectuur (zoals BrandStyleAnalyst) en is ook bruikbaar voor Bol/Amazon/eigen webshops.

## Voorstel architectuur (bij optie 1)
- Nieuwe module `modules/shop-connections/` (contracts/domain/api/server/prisma): OAuth-koppeling, versleutelde tokens,
  refresh, webhooks; port `ShopCatalog` (`listProducts`, `getProduct`, `resolveLink`).
- `products` gebruikt alleen `shop-connections/contracts` → "Importeer uit TikTok Shop" maakt een product + importeert foto's
  via `ingestUploadedImage` (server haalt de CDN-afbeeldingen op en schrijft naar `StoragePort`).
- Fake adapter (zoals `AI_FAKE_PROVIDERS`) zodat de flow offline en in tests werkt.

## Benodigd van de ondernemer (Ellie)
1. Partner Center-account als App developer (zakelijk e-mailadres dat nooit aan een shop gekoppeld was).
2. Een test-shop (eigen NL TikTok Shop-selleraccount) om de koppeling te testen.

Bronnen: TikTok Shop Partner Center docs (products-api-overview, partner-authorization-guide, access-scope),
deltologic.com "TikTok Shop API Integration Guide (2026)", dev.to/pikacho over officiële toegang vs. scraping,
TikTok Newsroom "TikTok introduceert TikTok Shop in Nederland" (28 mei 2026).

## Status
- Optie 3 (fallback) is gebouwd: paneel "Fill in from a shop page" in de producteditor (zie CLAUDE.md).
  Getest met echte Gemini: geplakte TikTok Shop-tekst met korting → reguliere prijs €24,95, hashtags/reviews weggelaten;
  screenshot → naam, merk, beschrijving en reguliere prijs €39,99.
- Update 5 dec: een **deellink** (`vm.tiktok.com/…`, via Delen → Link kopiëren) geeft zonder captcha TikToks eigen
  link-preview: de redirect bevat `og_info` (titel + productfoto) en de productpagina heeft og-tags. De foto is via de
  TikTok-CDN in 1200px op te vragen. Prijs en volledige beschrijving zitten er niet in. Gebouwd als `TikTokLinkReader`
  (alleen TikTok-hosts, eerlijke user-agent, stopt bij een bot-check). Werkt zolang TikTok die preview blijft geven.
- Optie 1 (officiële API) blijft nodig voor prijs en alle foto's; wacht op een Partner Center-account.
- Update 5 dec (later): optie 1 is **voorbereid** als module `modules/shop-connections/` (OAuth, versleutelde tokens,
  refresh, `ShopCatalog`-port) met een `DemoShopGateway` voor ontwikkeling. De echte `TikTokShopGateway` volgt
  TikToks eigen voorbeeldserver (signing, token-endpoints, `GET /product/202309/products/{id}`; `sale_price` = de
  reguliere prijs vóór promoties). Nog te verifiëren met een test-shop: dat het product-id uit de deellink gelijk is
  aan het API-`product_id`, en de foutcodes. Aanzetten: docs/DEPLOY.md → "TikTok Shop".
