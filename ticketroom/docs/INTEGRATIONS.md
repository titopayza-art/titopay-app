# Integrations status

| Integration | Status | Notes |
|---|---|---|
| Payment provider | **SIMULATED** (`simulated` adapter) | Hosted checkout, signed webhooks, status query, idempotent refunds, settlement report. To be replaced by a real adapter when the provider, docs and sandbox credentials are supplied. TitoPay's existing provider integration lives in the TitoPay API (not visible here). |
| TitoPay wallet as a payment method | Not built | Needs a TitoPay-side API contract (debit with idempotency key, webhook or callback, refund). Would be added as provider adapter `titopay`. |
| Email delivery | **SIMULATED** (`log` adapter: records and marks "sent", sends nothing) | Add an SMTP or transactional-email adapter in `modules/messaging/outbox.js`. SPF, DKIM and DMARC for `ticketroom.co.za`. |
| SMS delivery | **SIMULATED** (`log`) | Add a local SMS gateway adapter. Sender ID registration needed. The cost estimate uses `SMS_COST_PER_SEGMENT_CENTS`. |
| NFC hardware | Untested | Web NFC (Android Chrome) and HID readers via manual input. See `HARDWARE.md`. |
| Bank payouts | Manual by design | Finance makes the EFT outside the system and records the reference. No bank API. |

The UI states clearly where delivery or payment is simulated: the simulator page banner, and the marketing page callout.

## Maps: own maps or Google Maps

Admin portal, Maps. Everything is off until an admin turns it on. Two kinds of map:

**Own maps (no Google, no key, no cost per use).**
- The map is drawn in the browser by MapLibre (`assets/vendor/maplibre`, BSD-3) from a map file on this server, `public_html/maps/za.pmtiles` (OpenStreetMap data, ODbL; every map shows the credit).
- The map file is not in the zip because of its size. Make it with the free `pmtiles` tool (github.com/protomaps/go-pmtiles):
  `pmtiles extract https://build.protomaps.com/YYYYMMDD.pmtiles za.pmtiles --bbox=16.3,-35.0,33.0,-22.0 --maxzoom=14`
  Sizes measured for South Africa: about 250 MB at zoom 13, 495 MB at zoom 14, 1.1 GB at zoom 15. Upload it to `public_html/maps/`. Apache and nginx send it in parts (range requests) with no extra settings.
- Venue search uses the place list in `api/data/places-za.sqlite` (18,127 towns, suburbs and known venues from GeoNames, CC BY 4.0; rebuilt with `dev/maps/make-places.php`). It is read only and never served to browsers. It has no street addresses: a pick fills the venue name (for a known venue), town, province and pin, and organisers drag the pin to the entrance. A tap on a named place on the map fills an empty venue name.
- The security policy stays as strict as before: own maps load only from this site.
- Tested locally with a 4 MB Johannesburg extract (`dev/tests/ownmaps.js`, `TR_TEST_PMTILES=<file>`). A full South Africa file has not been loaded on the live server yet.

**Google Maps (keys, paid per use).** As before: two keys under Integrations, prices, daily and monthly caps, emergency stop. Settings saved before own maps existed stay on Google.

Directions links (Google Maps, Apple Maps, Waze) work with either kind and need no key.
