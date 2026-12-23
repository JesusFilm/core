# Journeys UI (shared kernel)

The shared vocabulary of journey rendering and editing: the block tree model, the components that render it, playback navigation state, action handling, editor selection/undo state, and the template-gallery and search surfaces. Consumed by the Journeys Viewer, Journeys Admin, and Resources contexts; owns no entities — Journey/Block/Action are the Journeys context's — but it _is_ the owner of the client-side terms below.

## Language

### Block model & rendering

**Tree Block**:
A block in its nested, renderable form — the block plus its `children`, recursively. The Transformer builds Tree Blocks from the flat block list the API returns; everything downstream (rendering, playback, editing) speaks Tree Blocks.
_Avoid_: node, nested block

**Transformer**:
The function that turns the flat block list (keyed by parent id and order) into the tree of Step Blocks. Its output contains only top-level Steps; orphaned or unordered blocks (`parentOrder: null`) are never rendered.

**Block Renderer**:
The single dispatch point that renders any Tree Block by its typename, applying the caller's Wrappers. There is one renderer for all surfaces; the surfaces differ only in the Wrappers they inject.

**Wrapper**:
A per-block-type injection point on the Block Renderer that lets a consuming surface decorate rendering without forking it — the viewer wraps videos for event capture, the admin wraps everything for selection and drag-and-drop. The mechanism by which one component set serves both playback and editing.
_Avoid_: HOC, decorator

**Step / Card**:
A **Step** is the navigable page unit of playback — what block history tracks and navigation moves between. A **Card** is the single content-holding child inside a Step. Users see "cards"; the model navigates Steps. Say which you mean.
_Avoid_: page, screen, slide (a Slide is an editor panel — see traps)

**Action Block**:
A block that can carry an Action (button, radio option, sign-up, video). Only Action Blocks participate in goal/target analysis.

### Campaign rendering (viewer-side)

**Campaign Renderer**:
The campaign counterpart of the Block Renderer: one component per section and Extra typename (Hero, Region Switcher, Video Carousel, Featured Media, Journey List, Analytics, Region Header, Region Share, Rich Text, Columns and Image sections; Typography and Button Extras) behind a single switch, with no Wrappers. It renders nothing for the other typenames: the Header and Footer are drawn by the **Campaign Page**'s chrome slots, and a Video, Column or Journey block by the section that holds it (Media Slot or Video Carousel, Columns, Journey List). The editor canvas paints with its own components; besides the pure helpers (theme, background bands, block tree, fonts) it shares the display components `CampaignAnalyticsPanel`, `CampaignCarouselArrows`, `CampaignJourneyCards`, `CampaignJourneyOpenButton`, `CampaignRegionCountries`, `CampaignRegionLines` and `CampaignRegionName`.
_Avoid_: block renderer (the journey one), wrapper (there are none here)

**Campaign Page**:
One of a Campaign's two pages as built from the public payload: its blocks treed, empty sections skipped, and the survivors rendered between the header and footer. It also stamps the document's language and text direction from the Page Language.

**Page Language resolution**:
How the viewer picks a Campaign's **Page Language**: the `lang` link parameter, then the visitor's saved choice, then their browser language, then the Campaign default. The pages are statically generated per language, so the link parameter picks the page itself, while the saved choice and browser language are applied in the browser, which sends a visitor with no `lang` parameter to their language's page. Every in-campaign link carries the choice whenever the Campaign has more than one language, so it survives a region switch.

**Campaign Address forms**:
Every form of a **Campaign Address** is built in `Campaign/libs/campaignAddress` (imported by its deep path, so the edge proxy can use it): the base and page paths in the root and domain forms, the absolute address under a passed-in root origin, the `?lang=` link and canonical rules, the `_lang/<tag>` page-language tag, and the viewer page paths behind the proxy rewrite.

**Section Band**:
The one component every campaign section renders through: it paints the section's background and colours, then orders the Extras placed above, the section body, then the Extras placed below. Typography and buttons inside inherit their colours and alignment from it.
_Avoid_: section wrapper, card (a card sits inside a band)

**Campaign Block grammar**:
The one set of rules about which campaign blocks go where (`Campaign/libs/campaignBlockGrammar`): which typenames are page sections, bands, Extras, chrome, Column Slots or Media Slot owners, which sections each page kind and a Column Slot offer, and which Extras a host accepts (`acceptsChild`, the API rule) versus shows (`shownExtras`, the editor and renderer rule; the header shows only its Buttons). Pure, so api-journeys imports it for its block validators.
_Avoid_: block rules, schema (the GraphQL one)

**Inert button**:
A campaign button whose action target is missing (a scroll target on another page or a section the page skips, a deleted region, no action at all): rendered static with the same look and never hidden.

**Analytics Panel**:
The body of the Analytics section, shared by the public page and the editor canvas: the Top country and visitors tiles and a ranked, numbered list of top countries whose rows animate when the ranking changes. The landing page has a tab per region plus an all-regions tab that follow the WAI-ARIA tabs pattern, a Region Page is fixed to its region, and the **World Map** is optional.

**World Map**:
The Analytics Panel's optional map: the selected tab's Region Countries are shaded by visitors and the view zooms in on them, up to 6× (`MAX_SCALE`), until they fill 80 % of it (`FILL_RATIO`), so countries outside them may leave the view; with no matching country it shows the whole atlas (letterboxed). Countries join the map by country code, never by name, so any the map lacks stay in the ranked list only.

**Campaign events**:
What a Campaign Public Page sends to Plausible besides its automatic page views: `campaignJourneyClick` (a journey card's Open, or the Share section's open-link, told apart by `source`), `campaignRegionClick` (a Region Switcher card; `targetRegion` is the region clicked), `campaignQrDownload` and `campaignShareLinkCopy`. Every view and event carries `campaign_id`, the Region Page's `region` slug (the region the visitor is on; none on the landing page) and the Page Language's `language` tag; share events add `shareLanguage`. A language prop is the BCP 47 tag, left out when the language has none, and `journey` is the last path segment of the journey's address, left out when there is none. Call sites hand over domain objects and `campaignEventProps` builds every event's props. Only the public page reports (`reportEvents`, set by Campaign Page), never the editor canvas, and a same-tab link waits up to a second for the event before it navigates.
_Avoid_: journey events, Event Mutations (the journey playback events; campaign names always carry the `campaign` prefix)

**Campaign Picture**:
Any image a campaign page shows, named after the renderer's `CampaignPicture` (the Image section's and a Media Slot's cropped picture) so it is not confused with the API's **Campaign Image**, which is only the stored picture block. Each renders as a plain `<img>`, never `NextImage`: the cover, logo, Image section and Media Slot picture through `campaignImageSource`, while a journey card uses `card.journeyImage.src` and a Watch carousel card its poster directly. The same components paint the public page and the editor canvas; the sources are author-supplied URLs (uploaded to Cloudflare, a Watch banner, a YouTube or Mux poster) that are already delivered at a sized variant, and `next/image` would only admit the hosts in the viewer's `remotePatterns` and fail the rest.

### Playback (viewer-side)

**Block History**:
The stack of visited Steps that _is_ the playback position: navigating forward pushes a Step, back pops one. The **Active Block** is the top of the stack. Lives only on the device.
_Avoid_: navigation history, route history (no router involved)

**Next Active Block**:
The forward-navigation act: push a named Step, or the Active Block's designated next Step, onto Block History.

**Action Handling**:
The single switch that executes a block's Action on the audience device — navigate to a Step, open a link (internal journey hosts get client routing), email, phone/SMS, or chat handoff. All click-side behavior funnels through it.

**Event Mutations**:
The Journey Analytics events this lib originates during playback — step view/next/previous, button click, question submissions, chat open, and the video lifecycle set — mirrored to Plausible via the plausible helpers' key encoding.

### Journey context & render modes

**Render Mode**:
The mode a journey is being shown in, carried by the Journey Provider as `renderMode`: `default` (audience playback), `admin` (inside the editor), `embed`, or `customize`. Component behavior forks on it. Distinct from the media context's **Variant** (a language rendition) and from block style variants.
_Avoid_: "variant" (the historical name); say "render mode"

**Website Mode**:
A journey-level boolean rendering the journey as a multi-page website rather than a linear funnel. Orthogonal to Render Mode.

**Journey Customization**:
The template feature where placeholder fields in text are resolved per-adopter (with AI-assisted translation of their descriptions). A `customize` render mode exists for editing them.

### Editor state (admin-side)

**Editor Provider**:
The admin's selection-and-focus state over the journey being edited: the selected Step and Block, the Active Content area (Canvas / Social / Goals), the Active Slide, the open details drawer, hovered step, and Analytics Mode's data.

**Slide**:
An editor panel position — Journey Flow, Content, or Drawer — that the editor UI slides between. Purely an editing-surface term; never a Step, Card, or presentation slide.

**Command**:
One undoable editing operation, holding its execute/undo/redo parameter sets. The Command Provider keeps the command stack and index; consecutive commands with the same id coalesce into one undo unit.
_Avoid_: mutation (a Command wraps its mutations), action (collides with block Actions)

**Selected Step Id (pre-existence selection)**:
Selecting a Step by id before it exists in the editor's steps array — used so a just-created Step is selected the moment the create lands. Not merely "the id of the selected Step".

### Gallery & search (resources-side)

**Template Gallery components**:
The rendering of the Journeys context's Template Gallery (gallery page, sections, cards, template view) shared by Resources and the admin. The vocabulary (Template, Template Gallery Page) is upstream; this lib owns only the components.

**Search Providers**:
The Algolia InstantSearch wiring (search provider, search bar state, video hit typing) shared by the gallery and resources surfaces.

### Terminology traps

**Three tenants in one lib**:
Editor state and Commands are admin-only; Block History, Action Handling, and Event Mutations are viewer-only; the Template Gallery and Algolia pieces are resources-only. Shipping together does not make them one vocabulary — say which surface a term belongs to.

**Multiselect naming**:
The multiple-choice question block's typename is `MultiselectBlock` and its component is `Multiselect` (renamed from `MultiselectQuestion`). Its single-choice sibling is still `RadioQuestionBlock`/`RadioQuestion` — the "Question" suffix is not reliable; go by typename.

**Content (overloaded)**:
`ActiveContent` is an editor area (Canvas/Social/Goals); "content" elsewhere means journey block content or gallery carousels. Qualify it.

**Production vs test import surfaces**:
`@core/journeys/ui/*` resolves to `src/components/*` and `src/libs/*` — production code only. Cross-cutting story/test scaffolding (`StoryCard`, `InstantSearchTestWrapper`, `journeyUiConfig`, `simpleComponentConfig`) lives in `src/test/`, reachable only via `@core/journeys/ui/test/*`. Never import from the `test` subpath in production code, and never add cross-cutting test helpers to `components/` or `libs/`. Colocated per-module fixtures (`data.ts`, `*.mock.ts` beside the module they fixture) stay where they are — they are the repo convention, not part of this rule. (The lib-root `test/` directory is different again — it holds this lib's own vitest harness and is not importable via the alias.)
