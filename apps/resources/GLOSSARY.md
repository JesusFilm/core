# Resources

The public-facing `jesusfilm.org/resources` section (ministry assets authored in WordPress) and the `jesusfilm.org/journeys` template gallery. Owns no entities: Resource content comes from WordPress and Journey vocabulary belongs to the journeys context. Watch (`/watch`) is not part of this app; it lives in the `forge` repo.

## Language

### Resources surface

**Resource**:
A ministry asset authored in WordPress and surfaced on `/resources` via search indexes — not a Video and not owned by any API context. Grouped into Resource Sections (equipment, training strategies, outreach, digital strategies, prayer).
_Avoid_: Post, article, asset

### Journeys surface

**Journeys section**:
The `/journeys` pages render the journeys context's Template Gallery and template detail views — Journey, Template, and Tag vocabulary is entirely upstream (shared with `journeys-admin` via `libs/journeys/ui`). Nothing journey-shaped is owned here.
