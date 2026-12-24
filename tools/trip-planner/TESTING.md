# My Trip Planner: what to check

Check only what your change touches, once. The whole list is for a new layout or a release.

1. From this folder run `node --test`. It checks the trip files, the samples, their dates and photo credits, and the code.
2. For a change people can see, start the app with `PORT=0 node serve.mjs`. It prints its address. Every start has a new address, so it opens with no saved trips and never touches real ones. Do the rows below that your change reaches, in one script, then stop the server.
3. Look at a phone width (375) and a desktop width (1280) only when the layout changed.

| Part | Do | Expect |
| --- | --- | --- |
| Start | Open with nothing saved | No trip loads by itself; the samples, Create, Import and the agent guide are offered |
| Samples | Open one, then the others from Menu, My trips | Each opens and is saved once; a saved trip is never overwritten |
| Trips | New, open, duplicate, delete, reload | The active trip and its ticks stay after a reload |
| Itinerary | Open a day, add, edit, move and delete a stop | The change shows at once and stays after a reload |
| Bases | Add, collapse, move one up, undo | Days are renumbered, dates stay, undo brings back the order and the ticks |
| Map | Change the style, select a stop, open Directions | The stop is highlighted, the map keeps its size, its credit stays visible |
| Weather | Open a day near today and one far away | Forecast near, typical far; nothing is asked for closed days |
| Photos | Add a well known place | A photo appears only on a clear match, with author, licence and source |
| Import | A good trip file, a GPX, and a file with a text latitude | The first two open; the third names what is wrong and creates nothing |
| Share | Open a share link and `?plan=<https address>` with nothing saved | The trip is checked, then opens |
| Settings | Open it, close it with Escape | It opens on Agent skill; focus goes back to Menu |
| Layout | Both widths | Nothing overflows sideways; buttons are at least 44 px high; focus is visible |
| Offline | Reload with the weather and photo hosts blocked | Saved trips open and can be edited |
