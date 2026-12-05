# Philippine places index

`ph-places.json` lists every province / NCR district, city / municipality and
barangay in the Philippines (PSA PSGC, 42,022 barangays) with a centre point,
used by KARGADA's address search (`lib/phplaces.js`).

Source: [faeldon/philippines-json-maps](https://github.com/faeldon/philippines-json-maps)
(PSA administrative boundaries, MIT licence). Rebuild after a PSGC update with:

    git clone --depth 1 --filter=blob:none --sparse https://github.com/faeldon/philippines-json-maps
    cd philippines-json-maps && git sparse-checkout set --no-cone 'latest/topojson/municities/lowres/*' \
      'latest/topojson/provdists/lowres/*' 'latest/topojson/regions/lowres/*'
    python3 ../kargada/scripts/build-ph-places.py latest/topojson

Licence: MIT — Copyright (c) James Faeldon. Boundaries © Philippine Statistics Authority (PSGC).
