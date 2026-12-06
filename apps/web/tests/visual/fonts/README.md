# Fonts for the visual regression tests

Screenshots are compared with baselines made on another machine, so every text is drawn with these fonts (not the
machine's own), subset to Latin and saved as WOFF2:

- `Inter-*.woff2` — Inter by The Inter Project Authors, SIL Open Font License 1.1 (`OFL-Inter.txt`).
- `DejaVuSansMono.woff2` — DejaVu Sans Mono (Bitstream Vera license with DejaVu changes in the public domain,
  `LICENSE-DejaVu.txt`).

They are used only by `../run.mjs`; the site and the admin never load them.
