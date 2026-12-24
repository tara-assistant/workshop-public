# Trip Planner: working rules

How the app works is in `README.md`, the trip file in `PLAN-CONTRACT.md`, what to check in `TESTING.md`. This file holds only what must stay true.

## Files

- `.agents/skills/trip-planner/` is the one skill package. Its folder name matches the `name` in `SKILL.md`.
- `samples/` holds three approved trips: Sardegna (the preset), Portugal and Amsterdam (illustrative). Add no other without approval.
- Unit tests sit beside the code and run on GitHub. Everything else made while working (scripts, screenshots, trials, notes) goes in `tests/local/`, which is never published. Leave nothing at this folder's root.
- Preview with `PORT=0 node serve.mjs` from this folder: it prints its address, and a new address has no saved trips. One server is enough for a piece of work. Check what your change touches, once (`TESTING.md`).

## What the app is

- No API keys, no Mapbox, no agent connector or MCP server. An agent follows the skill and hands over a trip file; never suggest it controls the app.
- A new visitor starts with an empty library. No sample loads by itself.
- Real trips need dates the traveller confirmed, on the trip and on every day. Ask when one is missing; never use a research date.
- An illustrative trip has all its dates, and its title and note both say exactly "Illustrative demo; not a confirmed travel plan".
- A change to the skill or the app never rewrites saved trips or the Sardegna sample.

## Layout

- One centred width for the overview, itinerary and map. Desktop: itinerary left, map right, equal height, the itinerary scrolls in its panel. Phone: the page scrolls, the map has one fixed size.
- No outer panels behind the itinerary or the map, no footer, no nested cards. Day cards stay neutral. Each base has its own soft colour, on its header row only.
- `Add stop` is in the day's header, `Add day` beside the base's name, `Add a base` in the menu.
- One Menu button in the header, with This trip and App. Everything for a trip opens as a page inside the Menu. Settings is its own dialog with Agent skill, Services and About, and opens on Agent skill.
- Editing is always on, with no edit mode. Edit, Move up, Move down and Delete sit in one Actions control. No drag handle.
- In an open day: a thin timeline with visited ticks on the left, links under each stop, then tips, booking and food, then the packing list last, one row an item, no lines between.
- Icons sit to the left of their labels. Motion is light and respects reduced motion.

## Map, weather and photos

- Standard and Satellite only. Map credit (© OpenMapTiles, © OpenStreetMap) stays beside the map; other providers are listed in Settings, Services. "© 2026 MetaEngineers Hub." is in About, linked to this repository.
- Imported tracks are kept, drawn and exported. There is no control to add or replace one. Show hiking or height details only from a track or checked data.
- Weather loads only for open days, under each stop: an icon and low to high. Say whether it is a forecast or typical for the season; never call it live.
- Photos look themselves up only for a newly added stop. Each shows its author, licence and source. Sample photos use `thumb.wikimedia.org` links; the redirect links are blocked by browsers.

## Words in the skill and the trips

- Speak to the traveller warmly and naturally. Where a fact came from goes in the source fields, never in the text. Say briefly what is uncertain and what to do about it.
- The skill describes the trip file and how to import it, never how the app is built or laid out.
