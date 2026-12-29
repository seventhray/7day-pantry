/**
 * What every phone subscribes to, besides its meals (which it asks for by day). One list for the app, the load test and
 * the server tests.
 */
export const VIEWS = [
  "my_household",
  "my_members",
  "my_status",
  "my_lists",
  "my_items",
  "my_known_items",
  "my_applied_changes",
  "my_stores",
  "my_sections",
  "my_section_icons",
  "my_options",
  "my_prices",
  "my_store_prices",
  "my_recipe_index",
  "my_people",
  "my_account",
  "my_devices",
  "my_household_state",
  "my_code_made",
  "my_last_bought",
  "my_store_sites",
  "my_region",
  "my_calendar_link",
  "my_also_called",
  "my_offer_packs",
  "my_paid",
  "my_item_recipes",
  "my_receipts",
  "my_receipt_names",
  "my_sealed",
  "my_taken_out",
  "my_sealed_tail",
  "my_sealed_key",
  "my_sealed_codes",
  "my_last_days",
  "my_phone_keys",
];
/** The same as the generated tables are called: my_store_sites is myStoreSites. */
export const TABLES = VIEWS.map(v => v.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()));
