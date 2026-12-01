# Journeys Admin

The creator-facing authoring surface (`apps/journeys-admin`): where a signed-in creator builds, manages, shares, and measures Journeys, and where Publishers curate the template library. It owns no content or measurement entities — **Journey**, **Block**, **Step**, **Card**, **Team**, **Template**, and the role vocabularies belong to [Journeys](../../apis/api-journeys/GLOSSARY.md), and **Visitor**/**Event** data belongs to [Journey Analytics](../../apis/api-journeys/GLOSSARY-analytics.md). What this context owns is the _authoring experience_: the Editor's spatial model, the journey-list lifecycle actions, the sharing/adoption flows, and the report surfaces, plus the **Campaign Editor** for a **Campaign**, the **Team Campaigns** tab that lists them, and the **Campaign Domain** section of a Campaign's Settings.

## Language

### The Editor

**Editor**:
The visual journey builder — the signature surface of this context. One Editor session edits one Journey; its state (which Slide, which Step/Block is selected, whether Analytics Mode is on) is UI state only and never persists.
_Avoid_: builder, studio, designer

**Slide**:
One of the three top-level panes the Editor pages between horizontally: **JourneyFlow**, **Content**, and the Settings **Drawer** (a standalone Slide only on mobile). A Slide is an Editor pane — never a Step or Card of the Journey itself.
_Avoid_: using "slide" for a Step or Card (that collision is exactly why this term needs care)

**JourneyFlow**:
The flow-diagram Slide: the whole Journey as a node graph — Steps as nodes, navigation as edges, plus Social Preview, Referrer, and link-out (chat/link/phone) nodes. Where Steps are arranged, chained, and (in Analytics Mode) measured.
_Avoid_: map, graph, diagram, canvas (Canvas is the other Slide)

**Canvas**:
The WYSIWYG rendering of the selected Step's Card where blocks are added, dragged, and edited inline. One of three contents of the Content Slide, alongside **Social Preview** and **Goals**.
_Avoid_: preview (that's the published-journey preview), WYSIWYG editor

**Canvas orientation**:
How the Canvas frames the selected Step's Card: Portrait (the default) or Landscape, a phone held sideways, showing the Card as a Visitor on that phone sees it. A view choice for the Editor session, never a Command, and never saved to the Journey.
_Avoid_: preview mode, rotate preview, device view

**Properties**:
The panel editing the selected block's settings as collapsible accordions, inside the Settings Drawer. Editor state calls the expanded accordion an "attribute", but the canonical name for the panel and its contents is Properties.
_Avoid_: attributes, inspector, block settings

**Drawer**:
The sliding side panel hosting detail editors (Properties, Journey Appearance, Add Block, media libraries). Say "Drawer" only for this panel; the mobile pane it occupies is a Slide, and "which drawer is open" is just the Drawer's content.
_Avoid_: sidebar, side panel

**Add Block**:
The palette in the Drawer for inserting a new block into the selected Card, one entry per block type.
_Avoid_: block picker, toolbox

**Card Templates**:
Pre-built Card layouts offered when a Step's Card is empty, as a faster start than composing blocks one by one. Unrelated to journey **Templates** — the inner directory of layout components is named `Layouts/` to avoid that collision.
_Avoid_: presets; never shorten to "templates"

**Journey Appearance**:
The journey-wide look-and-feel panel in the Drawer: chat buttons, display title, Host, logo, menu, and reactions. Journey-scoped, unlike Properties (block-scoped).
_Avoid_: theme (reserved for Journey Theme/theme mode upstream), journey settings

**Toolbar**:
The Editor's top action bar: preview, share, access, analytics, undo/redo, template actions, and the Journey's title/details.
_Avoid_: app bar, header

**Command**:
One undoable editing act. Every edit in the Editor is dispatched as a Command onto an undo/redo history; undo/redo operate on Commands, not raw mutations. In the Campaign Editor a Command's undo and redo return to the page, selection and Preview Language it was made in, run in order behind any step still in flight, and report a refusal inline the first time and in the error snackbar on replay.
_Avoid_: mutation (the transport, not the concept), action (an Action is a block behaviour upstream)

**Social Preview**:
The mock-up of how the Journey appears when shared on social media (message and post forms), edited alongside the Canvas.
_Avoid_: social (alone), share preview

**Analytics Mode**:
The Editor mode that locks the view to the JourneyFlow and overlays Visitor stats — per-Step visitors and drop-off, per-link clicks, chats started — over a chosen date range. The opposite of edit mode; the numbers come from Journey Analytics (Plausible).
_Avoid_: insights, stats view, analytics overlay (the overlay is what the mode shows)

**Referrer**:
A traffic-source node shown in the JourneyFlow during Analytics Mode: where Visitors arrived from, feeding into the first Step.
_Avoid_: source, channel

### The Campaign Editor

**Campaign Editor**:
The full-screen, desktop-only editor for a **Campaign** (the Journeys context's seasonal site), behind the `campaignBuilder` flag. A window narrower than 1316 px (the Left Rail, the open panel, the Inspector, the canvas padding and the Desktop frame at half scale) gets a "larger screen" message instead. Every edit saves as its own change with no Save step, and one undo history spans both Campaign Pages. The optimistic response needs the result's id known on the client: where the server resolves it (a pasted Watch link for a Video Carousel, a YouTube playlist import), there is no optimistic row and the edit shows when the server answers.
_Avoid_: campaign builder (the feature name, not the surface), site editor

**Campaign Canvas**:
The Campaign Editor's rendering of the open Campaign Page at a fixed Desktop or Phone width, scaled to fit between the open left panel and the Inspector (never below half scale). Desktop / Phone is a view choice, never a Command, and switching panels never changes the scale.
_Avoid_: preview (the public page is the preview), the Canvas (that is the journey Editor's)

**Left Rail**:
The narrow column of icon buttons beside the Campaign Canvas: back to the **Team Campaigns** tab, the panel toggles **Add**, **Pages**, **Navigator** and **Localize** in that order, a link to the **Campaign Report**, then at the bottom undo, redo, Desktop / Phone and the **Publish button**. One panel is always open (Add on first open), docked beside the rail rather than over the canvas. A toggle or shortcut opens its panel in place of the open one; a second click or shortcut on the open panel changes nothing, and Escape only steps the selection up, never the panel.
_Avoid_: toolbar, sidebar, top bar

**Inspector**:
The persistent right panel for the selection: a breadcrumb and an actions row (move, duplicate, delete), then a **Style** tab and a **Settings** tab. With nothing selected it holds the Campaign's own theme (Style) and settings (Settings), which have no Left Rail panel of their own. The theme panel, style panel and settings panel (`ThemePanel/`, `StylePanel/`, `Settings/`) are the Inspector's bodies, not panels of their own. A text or button Extra's header adds an "Inherits from {{host}}" link that selects the section it belongs to. A Column Slot, carousel card, journey card or region card has no Style of its own: its Style tab says "Styled by its section", with a Select link to that section.
_Avoid_: properties (the journey editor's Drawer), details panel, side panel

**Value Indicator**:
The dot beside a Style row: orange for a value inherited from the band or theme, blue for a value set on the block. Reset clears the block's own value, so it inherits again and the dot returns to orange.
_Avoid_: override badge

**Pages Panel**:
The Left Rail panel that decides what the Campaign Canvas shows: the Campaign's title, its pages (the landing page, then each region's Region Page) and the **Preview Language**. Choosing a page or a language is a view choice, never a Command.
_Avoid_: page selector, navigation

**Navigator**:
The Left Rail panel showing the open page as a tree of exactly what the Campaign Canvas shows, with selection and hover kept in step both ways. Rows reorder among their siblings only; nothing is ever re-parented.
_Avoid_: outline, layers, tree view (the component)

**Add Panel**:
The Left Rail panel listing what can be added, in the groups shown on screen: Sections, Extras and Region (`Add line`); a click adds the type in place relative to the selection. An insert point preset from the canvas (between two sections, or an empty Column Slot) overrides the selection for the next add.
_Avoid_: element library, palette (the colour one)

**Localize Panel**:
The Left Rail panel with two tabs, **Languages** and **Translations**. Changing the default language opens it on Translations with the promotion notice.

**Languages Panel**:
The Localize Panel's first tab: the Campaign's Page Languages with Remove on each, and the shared language autocomplete to add one, which also starts the Machine Translation run for that language with progress when the language is machine-translatable (`isMachineTranslatable`). Add and remove go straight to the API and are never Commands.
_Avoid_: language settings, locale picker

**Translations View**:
The Localize Panel's second tab: one non-default Campaign language at a time, every Translated Field grouped and filtered by state, each editable in place. Leaving a field writes a human translation at once and is not a Command.
_Avoid_: translation manager, review queue

**Preview Language**:
Which Campaign language the Campaign Canvas renders, set by the Pages Panel select or by a language's Preview button in the Languages Panel, falling back to marked default-language text where a translation is missing. Editing text in a non-default language writes a human translation as one Command; in the default language the same edit writes the field itself.
_Avoid_: canvas language, view language, locale

**Publish button**:
The Left Rail's status-dot button (grey draft, green published) whose popover offers Publish, Unpublish (confirmed) and Refresh and open page. Publish and Unpublish are explicit actions open to any member or manager of the Team, never Commands; Delete campaign and the **Campaign Domain** stay with managers.
_Avoid_: status chip

**Campaign Domain** (in Settings):
The domain section of a Campaign's Settings, under the slug: the domain field with Connect / Disconnect, then the domain's DNS status and records in its own layout, each record's Type, Name and Value stacked with the value copyable. The status rechecks every minute, as the team Custom Domain dialog's does; neither has a Check button. A domain already in use elsewhere, this team's included, is removed there and added again here. Managers only; a member sees the name read-only. Connecting to, or disconnecting from, a published Campaign is confirmed first, because the public address moves. The team Custom Domain dialog lists team domains only. Code keeps `campaignId` on the Custom Domain.
_Avoid_: Campaign Root (the retired name), custom domain (that is the team's)

**Canvas banner**:
The floating slot at the top of the canvas area that holds the First-run Hint and the orphan page bar. It takes no layout height.
_Avoid_: bar

**First-run Hint**:
The one dismissible hint shown in the Canvas banner the first time a Campaign opens, recorded per Campaign. It is not a tour or a wizard.
_Avoid_: tour, onboarding (that is the Homepage flow), tooltip

### App Shell

**App Shell**:
The frame most admin pages sit inside: the **Global Nav**, a top bar on mobile, the page's main area and an optional secondary column. The Editor and the Campaign Editor are full-screen and sit outside it; signed-out visitors to the Template Gallery get it without the Global Nav.
_Avoid_: PageWrapper (the code name), layout, chrome, frame

**Global Nav**:
The App Shell's navigation, the same on every page that shows it: links to the **Homepage** (Projects) and the Template Gallery (Templates), and the signed-in creator's avatar menu. A fixed left column on desktop; on mobile it slides in from the top bar.
_Avoid_: navigation drawer, drawer (that is the Editor's), sidebar, nav rail (the Campaign Editor has the Left Rail)

### Journey management

**Homepage**:
Where a signed-in creator lands: the selected Team's work in content tabs, **Team Projects** (its journeys), **Team Templates** and, when enabled, **Team Campaigns**. With **Shared With Me** chosen in place of a Team, it shows only the journeys others have shared with the creator, and no tabs.
_Avoid_: dashboard (that is the analytics surfaces), projects page, landing page

**Status Tabs**:
The three lifecycle views of the journey list: **Active** (working journeys, drafts and published alike — publish state is a property, not a tab), **Archived**, and **Trash**.
_Avoid_: draft tab / published tab (no such tabs exist)

**Team Campaigns**:
The homepage's third content tab, after Team Projects and Team Templates (`?type=campaigns`, "Campaigns" on mobile): the team's Campaign list and its Create button, with no Status Tabs and no journey sort. Shown only with the `campaignBuilder` flag and an active team, never in Shared With Me; the retired `/campaigns` page redirects to it.
_Avoid_: campaigns page, campaign dashboard

**Archive**:
Reversibly tuck a journey out of the Active list without deleting anything. Undone by **Unarchive**.
_Avoid_: hide, deactivate

**Trash**:
Reversibly discard a journey into the Trash tab. Undone by **Restore**. (The status enum says `trashed`; the tab says "Trash".)
_Avoid_: delete (ambiguous — see Delete Forever), remove

**Delete Forever**:
Permanently destroy a trashed journey. The only irreversible act in the lifecycle; only available from Trash.
_Avoid_: delete (unqualified), purge

**Copy to Another Team**:
Duplicate a journey into a different Team the user belongs to. One of three copy flavours alongside plain **Duplicate** (same team, owned upstream) and **Create Translated Copy** (duplicate into another language via machine translation).
_Avoid_: move (the original stays), transfer

**Quick Settings**:
A lightweight, tabbed post-creation setup surface for configuring a new journey's chat links and Goals without entering the full Editor.
_Avoid_: setup wizard, mini editor

### Templates & publishing

**Use This Template**:
The adoption flow: pick a Template from the gallery and duplicate it into one of your Teams as an editable Journey. Also reachable via a deep link that triggers the flow on arrival.
_Avoid_: install, import, clone

**Quick-Start Customization**:
The simplified, step-by-step guided editing flow offered after adopting a customizable Template — filling in chat links, language, and titles — as the mobile-friendly alternative to the full Editor.
_Avoid_: wizard, onboarding (that's the new-user flow)

**Publisher Pages**:
The internal surface (under `/publisher`) where users holding the platform-wide **Publisher** role manage the template library. Non-publishers are shown the **Publisher Invite** — an access-explanation screen, _not_ an actual invitation.
_Avoid_: admin pages; don't count Publisher Invite as a third invite type alongside team and journey invites

**Collection**:
The admin's name for a curated, publishable, drag-orderable grouping of templates in the public template gallery — the same entity Journeys calls a **Template Gallery Page**. **Featured Templates** is the highlighted default section. A template can belong to many Collections: one membership is its **home** (drawn as a normal card) and the rest are **links** (drawn greyed, "Linked from <home>"). Dropping a card on another Collection reveals **Move here** / **Link here** boxes; dropping on **All Templates** or choosing **Remove from collection** removes that one membership, and a home with links elsewhere hands the home to its oldest link. **All Templates** still means "in no Collection".
_Avoid_: confusing with **Journey Collection** (upstream: a team's own journeys wired to a Custom Domain — a different entity entirely)

### Sharing

**Share**:
The umbrella Toolbar flow for distributing a published journey: copy the link (or **Short Link** on the team's Custom Domain), edit the **Slug**, generate a **QR Code**, or grab the **Embed** snippet.
_Avoid_: publish (a lifecycle state), export

**Manage Editors**:
The access dialog for one journey: who has access (owner/editor, plus pending "Requested Access"), inviting editors by email or shareable link, and promoting/removing them. The roles themselves are the upstream **UserJourney** vocabulary.
_Avoid_: share (that's distribution to audiences), permissions dialog

### Reports & visitors

**Reports**:
The measurement area, split into two destinations: **Journeys Analytics** (aggregate performance, an embedded Power BI report) and **Visitors Analytics** (the per-Visitor grid). Per-journey variants of both exist.
_Avoid_: dashboard (ambiguous between the Power BI and Plausible surfaces)

**Power BI Report**:
The embedded business-intelligence dashboard behind Journeys Analytics, in four variants: multiple/single journey × full/summary detail.
_Avoid_: report (unqualified)

**Plausible Embed Frame**:
The other embedded analytics surface: a Plausible site's own dashboard in an iframe, through its shared link and authorized by its `plausibleToken`, restyled for the admin. Event-level stats, distinct backend from Power BI. Until the dashboard has drawn it says the report is loading, failed to load, or, loaded with no token because the site is not created yet, is being set up. The **Plausible Embed Dashboard** and the **Campaign Report** each show one.
_Avoid_: conflating with the Power BI Report

**Plausible Embed Dashboard**:
A single journey's Plausible Embed Frame, on that journey's reports page.
_Avoid_: using it for the generic frame or for the Campaign Report

**Campaign Report**:
A Campaign's site traffic at `/campaigns/<id>/reports`: the **Plausible Embed Frame** of the Campaign's own Plausible site, so Plausible's default reports (visitors, page views, bounce rate, pages, sources, countries, devices) plus the goals and properties the **Campaign Plausible site** (api-journeys glossary) defines, with nothing built on top. Opened from the Left Rail's Report button and each Team Campaigns card, behind `campaignBuilder`, for anyone with campaign Read; until the Campaign's site exists it says the report is being set up. Private, unlike the public Analytics section.
_Avoid_: analytics, campaign analytics (the public Analytics section and its **Campaign Stats** already use that word), campaign stats

**Visitor Timeline**:
The per-Visitor interaction history shown on a visitor card, built from upstream Events and labeled in admin terms: **Chat Started** (a ChatOpenEvent), **Submitted Text** (a text response), **Poll Answers** and **Multiselect Answers** (question submissions).
_Avoid_: event log, activity feed

**Visitor Status**:
The emoji-style marker (star, thumbs up/down, warning, …) a team member assigns to a Visitor to triage follow-up. Assigned here; stored upstream.
_Avoid_: rating, flag

**Template Breakdown Analytics**:
Aggregate stats for a template _family_ — every journey duplicated from a template — sorted by the tracked goal events (views, responses, decisions, prayer requests, gospel start/complete, RSVP).
_Avoid_: template stats (unqualified)

### Integrations

**Integration**:
A team-scoped connection to an external system, managed under the team's Integrations pages. Two kinds exist here: **Growth Spaces** (an accessId/accessSecret credential pair whose **Routes** are the destinations a TextResponseBlock can post responses to) and **Google** (an OAuth connection enabling **Google Sheets Sync** — pushing visitor event data into a spreadsheet).
_Avoid_: plugin, connector, app

### Onboarding & account

**Onboarding**:
The first-run experience: the starter-template panel on an empty Homepage, the create-your-first-team flow, and the terms-and-conditions gate. Distinct from Quick-Start Customization (template-scoped) and Quick Settings (journey-scoped).
_Avoid_: welcome flow, setup

**Email Preferences**:
The per-recipient page (keyed by email address) for notification opt-ins, including **Unsubscribe All**. Distinct from the per-journey **Email Notifications** toggle inside Manage Editors.
_Avoid_: notification settings (ambiguous between the two)
