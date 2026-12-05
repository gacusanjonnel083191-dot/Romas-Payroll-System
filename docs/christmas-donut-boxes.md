# Christmas Donuts catalog rename

The existing seasonal 6-piece and 12-piece boxes are renamed to Christmas Donuts. They remain the same products with the same database IDs, stock, prices, and production measures:

| Box | Retail price | Shells | Rings | Dry premix |
|---|---:|---:|---:|---:|
| 6-piece | ₱160 | 3 | 3 | 162 g |
| 12-piece | ₱315 | 5 | 7 | 324 g |

The premix remains 27 g per donut. Reseller discounts and box quantity rules are unchanged. The recipe drafts remain incomplete until the exact Christmas decorations, packaging, and labor are costed.

Deploy the compatible app before applying `supabase/data-changes/20261205_christmas_donut_boxes.sql`. The app recognizes both Christmas names and older Spooky names so existing unfulfilled orders still expand into their Shells and Rings. The data change renames current master, POS, and recipe records in place. It keeps historical invoice and POS sale snapshots as issued.
