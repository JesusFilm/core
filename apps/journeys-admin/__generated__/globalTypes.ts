/* tslint:disable */
/* eslint-disable */
// @generated
// This file was automatically generated and should not be edited.

//==============================================================
// START Enums and Input Objects
//==============================================================

export enum App {
  JesusFilmOne = "JesusFilmOne",
  NextSteps = "NextSteps",
}

export enum BlockEventLabel {
  custom1 = "custom1",
  custom2 = "custom2",
  custom3 = "custom3",
  decisionForChrist = "decisionForChrist",
  gospelPresentationComplete = "gospelPresentationComplete",
  gospelPresentationStart = "gospelPresentationStart",
  inviteFriend = "inviteFriend",
  prayerRequest = "prayerRequest",
  rsvp = "rsvp",
  share = "share",
  specialVideoComplete = "specialVideoComplete",
  specialVideoStart = "specialVideoStart",
}

export enum ButtonAction {
  ChatAction = "ChatAction",
  EmailAction = "EmailAction",
  LinkAction = "LinkAction",
  NavigateToBlockAction = "NavigateToBlockAction",
  PhoneAction = "PhoneAction",
}

export enum ButtonAlignment {
  center = "center",
  justify = "justify",
  left = "left",
  right = "right",
}

export enum ButtonColor {
  error = "error",
  inherit = "inherit",
  primary = "primary",
  secondary = "secondary",
}

export enum ButtonSize {
  large = "large",
  medium = "medium",
  small = "small",
}

export enum ButtonVariant {
  contained = "contained",
  outlined = "outlined",
  text = "text",
}

/**
 * What a machine-translation run writes: `missing` fills only the texts the language has no entry for; `all` also replaces the machine’s earlier translations. A person’s are never replaced.
 */
export enum CampaignAiTranslateMode {
  all = "all",
  missing = "missing",
}

/**
 * What a Campaign Section sits on. Named kinds are theme-slot references; `custom` reads the section backgroundColor; `image` reads the owned cover block.
 */
export enum CampaignBackgroundKind {
  contrast = "contrast",
  custom = "custom",
  image = "image",
  none = "none",
  primary = "primary",
  surface = "surface",
}

/**
 * Overlay strength over an image Section Background: light 0.3, medium 0.55, heavy 0.75. Null means medium.
 */
export enum CampaignBackgroundOverlay {
  heavy = "heavy",
  light = "light",
  medium = "medium",
}

/**
 * Which side of the Section Body an Extra renders on.
 */
export enum CampaignChildPlacement {
  above = "above",
  below = "below",
}

/**
 * The width ratio of the two Column Slots of a Columns section.
 */
export enum CampaignColumnsRatio {
  equal = "equal",
  wideLeft = "wideLeft",
  wideRight = "wideRight",
}

/**
 * How a Featured Media section arranges its text and Media Slot: side by side, or stacked with the media full width under the text.
 */
export enum CampaignFeaturedMediaLayout {
  sideBySide = "sideBySide",
  stacked = "stacked",
}

/**
 * Which slot of its parent an owned CampaignImageBlock fills: the Section Background `cover` of any section or chrome block, the header `logo` (the Brand Mark), or the `media` slot of a hero or Featured Media section. An owned image has `parentOrder: null` and replaces the slot’s previous block.
 */
export enum CampaignImageSlot {
  cover = "cover",
  logo = "logo",
  media = "media",
}

/**
 * How a Journey List renders its items: a card grid or a list.
 */
export enum CampaignJourneyListDisplay {
  grid = "grid",
  list = "list",
}

/**
 * Which side of a Featured Media section the Media Slot renders on.
 */
export enum CampaignMediaSide {
  left = "left",
  right = "right",
}

/**
 * One of the two pages every Campaign has: the landing page, or the Region Page that every Campaign Region renders.
 */
export enum CampaignPageKind {
  landing = "landing",
  regionTemplate = "regionTemplate",
}

/**
 * Corner radius of the Campaign Theme: square 0, slight 6, rounded 14, veryRounded 24 px.
 */
export enum CampaignRadius {
  rounded = "rounded",
  slight = "slight",
  square = "square",
  veryRounded = "veryRounded",
}

/**
 * Lifecycle state of a Campaign. Status is the only public gate: a draft is never served, a published campaign is served as it is right now.
 */
export enum CampaignStatus {
  draft = "draft",
  published = "published",
}

/**
 * The fixed interface phrases every Campaign carries as Campaign Strings.
 */
export enum CampaignStringKey {
  allRegions = "allRegions",
  copied = "copied",
  copy = "copy",
  downloadQr = "downloadQr",
  noJourneys = "noJourneys",
  open = "open",
  openTemplate = "openTemplate",
  seeAllOnWatch = "seeAllOnWatch",
  step1 = "step1",
  step2 = "step2",
  step2help = "step2help",
  step3 = "step3",
  step4 = "step4",
  topCountry = "topCountry",
  totalVisitors = "totalVisitors",
  videos = "videos",
  watch = "watch",
  youtube = "youtube",
}

/**
 * How a Region Switcher lists the regions: cards, a list, or pills.
 */
export enum CampaignSwitcherVariant {
  cards = "cards",
  list = "list",
  pills = "pills",
}

/**
 * Every translatable text field of a Campaign, its regions, strings and blocks. The target names which fields apply: section text (`eyebrow`, `title`, `description`, `bullets`, `content`, `intro`), `CampaignTypographyBlock.content`, `CampaignButtonBlock.label`, `CampaignImageBlock.alt`, `CampaignVideoBlock` / `CampaignJourneyBlock` `title` and `description`, `CampaignRegion.name`, `CampaignString.value` and `Campaign.title`.
 */
export enum CampaignTextField {
  alt = "alt",
  bullets = "bullets",
  content = "content",
  description = "description",
  eyebrow = "eyebrow",
  intro = "intro",
  label = "label",
  name = "name",
  title = "title",
  value = "value",
}

/**
 * Who wrote a translation: a person or the machine-translation sweep.
 */
export enum CampaignTextSource {
  human = "human",
  machine = "machine",
}

/**
 * Which rows `campaignTranslations` returns: `all`; `needsReview` (written by the machine, which flagged the line as a guess a person should check); `missing` (no entry in the language); `edited` (written by a person).
 */
export enum CampaignTranslationFilter {
  all = "all",
  edited = "edited",
  missing = "missing",
  needsReview = "needsReview",
}

/**
 * The Translations view section a row belongs to: `interface` (Campaign Strings, header and footer text, the campaign title), `landing` (landing page sections), `region` (Region Page sections) or `regions` (each Campaign Region’s name and Region Lines).
 */
export enum CampaignTranslationGroup {
  interface = "interface",
  landing = "landing",
  region = "region",
  regions = "regions",
}

export enum CaptureEventTrigger {
  buttonClick = "buttonClick",
  radioQuestionSubmit = "radioQuestionSubmit",
  stepView = "stepView",
  videoComplete = "videoComplete",
  videoStart = "videoStart",
}

export enum ContactActionType {
  call = "call",
  text = "text",
}

export enum EventType {
  ButtonClickEvent = "ButtonClickEvent",
  ChatOpenEvent = "ChatOpenEvent",
  JourneyViewEvent = "JourneyViewEvent",
  MultiselectSubmissionEvent = "MultiselectSubmissionEvent",
  RadioQuestionSubmissionEvent = "RadioQuestionSubmissionEvent",
  SignUpSubmissionEvent = "SignUpSubmissionEvent",
  StepNextEvent = "StepNextEvent",
  StepPreviousEvent = "StepPreviousEvent",
  StepViewEvent = "StepViewEvent",
  TextResponseSubmissionEvent = "TextResponseSubmissionEvent",
  VideoCollapseEvent = "VideoCollapseEvent",
  VideoCompleteEvent = "VideoCompleteEvent",
  VideoExpandEvent = "VideoExpandEvent",
  VideoPauseEvent = "VideoPauseEvent",
  VideoPlayEvent = "VideoPlayEvent",
  VideoProgressEvent = "VideoProgressEvent",
  VideoStartEvent = "VideoStartEvent",
}

export enum GoogleSheetExportMode {
  create = "create",
  existing = "existing",
}

export enum IconColor {
  action = "action",
  disabled = "disabled",
  error = "error",
  inherit = "inherit",
  primary = "primary",
  secondary = "secondary",
}

export enum IconName {
  ArrowBackRounded = "ArrowBackRounded",
  ArrowForwardRounded = "ArrowForwardRounded",
  ArrowLeftContained2 = "ArrowLeftContained2",
  ArrowRightContained2 = "ArrowRightContained2",
  BeenhereRounded = "BeenhereRounded",
  ChatBubbleOutlineRounded = "ChatBubbleOutlineRounded",
  CheckCircleRounded = "CheckCircleRounded",
  ChevronLeftRounded = "ChevronLeftRounded",
  ChevronRightRounded = "ChevronRightRounded",
  ContactSupportRounded = "ContactSupportRounded",
  FormatQuoteRounded = "FormatQuoteRounded",
  Home4 = "Home4",
  Launch = "Launch",
  LinkAngled = "LinkAngled",
  LiveTvRounded = "LiveTvRounded",
  LockOpenRounded = "LockOpenRounded",
  MailOutline = "MailOutline",
  MenuBookRounded = "MenuBookRounded",
  MessageChat1 = "MessageChat1",
  Note2 = "Note2",
  Phone = "Phone",
  PlayArrowRounded = "PlayArrowRounded",
  RadioButtonUncheckedRounded = "RadioButtonUncheckedRounded",
  SendRounded = "SendRounded",
  SubscriptionsRounded = "SubscriptionsRounded",
  TranslateRounded = "TranslateRounded",
  UserProfile2 = "UserProfile2",
  UsersProfiles3 = "UsersProfiles3",
  Volume5 = "Volume5",
}

export enum IconSize {
  inherit = "inherit",
  lg = "lg",
  md = "md",
  sm = "sm",
  xl = "xl",
}

export enum IdType {
  databaseId = "databaseId",
  slug = "slug",
}

export enum IntegrationType {
  google = "google",
  growthSpaces = "growthSpaces",
}

export enum JourneyMenuButtonIcon {
  chevronDown = "chevronDown",
  ellipsis = "ellipsis",
  equals = "equals",
  grid1 = "grid1",
  home3 = "home3",
  home4 = "home4",
  menu1 = "menu1",
  more = "more",
}

export enum JourneyStatus {
  archived = "archived",
  deleted = "deleted",
  draft = "draft",
  published = "published",
  trashed = "trashed",
}

export enum JourneyVisitorSort {
  activity = "activity",
  date = "date",
  duration = "duration",
}

export enum JourneysReportType {
  multipleFull = "multipleFull",
  multipleSummary = "multipleSummary",
  singleFull = "singleFull",
  singleSummary = "singleSummary",
}

export enum MessagePlatform {
  checkBroken = "checkBroken",
  checkContained = "checkContained",
  custom = "custom",
  discord = "discord",
  facebook = "facebook",
  globe2 = "globe2",
  globe3 = "globe3",
  helpCircleContained = "helpCircleContained",
  helpSquareContained = "helpSquareContained",
  home3 = "home3",
  home4 = "home4",
  instagram = "instagram",
  kakaoTalk = "kakaoTalk",
  line = "line",
  linkExternal = "linkExternal",
  mail1 = "mail1",
  menu1 = "menu1",
  messageChat2 = "messageChat2",
  messageCircle = "messageCircle",
  messageNotifyCircle = "messageNotifyCircle",
  messageNotifySquare = "messageNotifySquare",
  messageSquare = "messageSquare",
  messageText1 = "messageText1",
  messageText2 = "messageText2",
  send1 = "send1",
  send2 = "send2",
  settings = "settings",
  shieldCheck = "shieldCheck",
  signal = "signal",
  skype = "skype",
  snapchat = "snapchat",
  telegram = "telegram",
  tikTok = "tikTok",
  viber = "viber",
  vk = "vk",
  weChat = "weChat",
  whatsApp = "whatsApp",
}

export enum PlausibleEvent {
  buttonClick = "buttonClick",
  chatButtonClick = "chatButtonClick",
  chatsClicked = "chatsClicked",
  christDecisionCapture = "christDecisionCapture",
  custom1Capture = "custom1Capture",
  custom2Capture = "custom2Capture",
  custom3Capture = "custom3Capture",
  footerChatButtonClick = "footerChatButtonClick",
  footerThumbsDownButtonClick = "footerThumbsDownButtonClick",
  footerThumbsUpButtonClick = "footerThumbsUpButtonClick",
  gospelCompleteCapture = "gospelCompleteCapture",
  gospelStartCapture = "gospelStartCapture",
  journeyResponses = "journeyResponses",
  journeyVisitors = "journeyVisitors",
  linksClicked = "linksClicked",
  multiSelectSubmit = "multiSelectSubmit",
  navigateNextStep = "navigateNextStep",
  navigatePreviousStep = "navigatePreviousStep",
  pageview = "pageview",
  prayerRequestCapture = "prayerRequestCapture",
  radioQuestionSubmit = "radioQuestionSubmit",
  rsvpCapture = "rsvpCapture",
  shareButtonClick = "shareButtonClick",
  signUpSubmit = "signUpSubmit",
  specialVideoCompleteCapture = "specialVideoCompleteCapture",
  specialVideoStartCapture = "specialVideoStartCapture",
  textResponseSubmit = "textResponseSubmit",
  videoCollapse = "videoCollapse",
  videoComplete = "videoComplete",
  videoExpand = "videoExpand",
  videoPause = "videoPause",
  videoPlay = "videoPlay",
  videoProgress25 = "videoProgress25",
  videoProgress50 = "videoProgress50",
  videoProgress75 = "videoProgress75",
  videoStart = "videoStart",
  videoTrigger = "videoTrigger",
}

export enum Role {
  publisher = "publisher",
}

export enum SegmindModel {
  kandinsky2__2_txt2img = "kandinsky2__2_txt2img",
  sd1__5_paragon = "sd1__5_paragon",
  sdxl1__0_txt2img = "sdxl1__0_txt2img",
  tinysd1__5_txt2img = "tinysd1__5_txt2img",
}

export enum Service {
  apiJourneys = "apiJourneys",
  apiLanguages = "apiLanguages",
  apiMedia = "apiMedia",
  apiTags = "apiTags",
  apiUsers = "apiUsers",
  apiVideos = "apiVideos",
  youtube = "youtube",
}

/**
 * Active selector for the media attached to a TemplateGalleryPage: which payload renders. Both payload slots may stay populated regardless of this value, so switching never discards a payload.
 */
export enum TemplateGalleryPageMediaType {
  link = "link",
  mux = "mux",
  none = "none",
}

/**
 * Lifecycle state of a TemplateGalleryPage. Anonymous traffic via `templateGalleryPageBySlug` only sees `published` rows; drafts are hidden.
 */
export enum TemplateGalleryPageStatus {
  draft = "draft",
  published = "published",
}

export enum TextResponseType {
  email = "email",
  freeForm = "freeForm",
  name = "name",
  phone = "phone",
}

export enum ThemeMode {
  dark = "dark",
  light = "light",
}

export enum ThemeName {
  base = "base",
}

export enum TypographyAlign {
  center = "center",
  left = "left",
  right = "right",
}

export enum TypographyColor {
  error = "error",
  primary = "primary",
  secondary = "secondary",
}

export enum TypographyVariant {
  body1 = "body1",
  body2 = "body2",
  caption = "caption",
  h1 = "h1",
  h2 = "h2",
  h3 = "h3",
  h4 = "h4",
  h5 = "h5",
  h6 = "h6",
  overline = "overline",
  subtitle1 = "subtitle1",
  subtitle2 = "subtitle2",
}

export enum USER_DELETE_LOG_LEVEL {
  ERROR = "ERROR",
  INFO = "INFO",
  WARN = "WARN",
}

export enum UserDeleteIdType {
  databaseId = "databaseId",
  email = "email",
  jwt = "jwt",
}

export enum UserJourneyRole {
  editor = "editor",
  inviteRequested = "inviteRequested",
  owner = "owner",
}

export enum UserTeamRole {
  manager = "manager",
  member = "member",
}

export enum VideoBlockObjectFit {
  fill = "fill",
  fit = "fit",
  zoomed = "zoomed",
}

export enum VideoBlockSource {
  cloudflare = "cloudflare",
  internal = "internal",
  mux = "mux",
  youTube = "youTube",
}

export enum VideoLabel {
  behindTheScenes = "behindTheScenes",
  collection = "collection",
  episode = "episode",
  featureFilm = "featureFilm",
  segment = "segment",
  series = "series",
  shortFilm = "shortFilm",
  trailer = "trailer",
}

export enum VisitorStatus {
  checkMarkSymbol = "checkMarkSymbol",
  partyPopper = "partyPopper",
  prohibited = "prohibited",
  redExclamationMark = "redExclamationMark",
  redQuestionMark = "redQuestionMark",
  robotFace = "robotFace",
  star = "star",
  thumbsDown = "thumbsDown",
  thumbsUp = "thumbsUp",
  warning = "warning",
}

export interface BlockDuplicateIdMap {
  oldId: string;
  newId: string;
}

export interface BlockUpdateActionInput {
  gtmEventName?: string | null;
  email?: string | null;
  url?: string | null;
  phone?: string | null;
  countryCode?: string | null;
  target?: string | null;
  chatUrl?: string | null;
  blockId?: string | null;
}

export interface ButtonBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  eventLabel?: BlockEventLabel | null;
  label: string;
  variant?: ButtonVariant | null;
  color?: ButtonColor | null;
  size?: ButtonSize | null;
  submitEnabled?: boolean | null;
  settings?: ButtonBlockSettingsInput | null;
}

export interface ButtonBlockSettingsInput {
  alignment?: ButtonAlignment | null;
  color?: string | null;
}

export interface ButtonBlockUpdateInput {
  parentBlockId?: string | null;
  eventLabel?: BlockEventLabel | null;
  label?: string | null;
  variant?: ButtonVariant | null;
  color?: ButtonColor | null;
  size?: ButtonSize | null;
  startIconId?: string | null;
  endIconId?: string | null;
  submitEnabled?: boolean | null;
  settings?: ButtonBlockSettingsInput | null;
}

export interface ButtonClickEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  label?: string | null;
  value?: string | null;
  action?: ButtonAction | null;
  actionValue?: string | null;
}

export interface CampaignAnalyticsBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  eyebrow?: string | null;
  title?: string | null;
  showMap?: boolean | null;
}

export interface CampaignAnalyticsBlockUpdateInput {
  eyebrow?: string | null;
  title?: string | null;
  showMap?: boolean | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

/**
 * A client-chosen id for one block of the copy, so the editor can show the duplicate before the response arrives.
 */
export interface CampaignBlockDuplicateIdMapInput {
  oldId: string;
  newId: string;
}

export interface CampaignButtonBlockCreateInput {
  id?: string | null;
  campaignId: string;
  parentBlockId: string;
  label?: string | null;
  variant?: ButtonVariant | null;
  size?: ButtonSize | null;
  align?: TypographyAlign | null;
  color?: string | null;
  labelColor?: string | null;
  placement?: CampaignChildPlacement | null;
}

export interface CampaignButtonBlockUpdateInput {
  label?: string | null;
  variant?: ButtonVariant | null;
  size?: ButtonSize | null;
  align?: TypographyAlign | null;
  color?: string | null;
  labelColor?: string | null;
  placement?: CampaignChildPlacement | null;
}

export interface CampaignColumnsBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  ratio?: CampaignColumnsRatio | null;
  slotIds?: string[] | null;
}

export interface CampaignColumnsBlockUpdateInput {
  ratio?: CampaignColumnsRatio | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

/**
 * Input for creating a Campaign. Nothing else is taken: the slug, language row, theme, pages, chrome, strings and starter sections are all seeded (the Campaign Seed).
 */
export interface CampaignCreateInput {
  teamId: string;
  title: string;
  defaultLanguageId: string;
}

export interface CampaignFeaturedMediaBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  bullets?: string | null;
  mediaSide?: CampaignMediaSide | null;
}

export interface CampaignFeaturedMediaBlockUpdateInput {
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  bullets?: string | null;
  mediaSide?: CampaignMediaSide | null;
  layout?: CampaignFeaturedMediaLayout | null;
  mediaBlockId?: string | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

/**
 * The footer’s Section Background and colour overrides: the shared section fields and nothing else.
 */
export interface CampaignFooterBlockUpdateInput {
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

/**
 * The header’s Section Background and colour overrides (the shared section fields) and its logo slot.
 */
export interface CampaignHeaderBlockUpdateInput {
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
  logoBlockId?: string | null;
}

export interface CampaignHeroBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  align?: TypographyAlign | null;
}

export interface CampaignHeroBlockUpdateInput {
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  align?: TypographyAlign | null;
  minHeight?: number | null;
  mediaBlockId?: string | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

/**
 * One of two roles: an Image section (`pageId`, optional `parentOrder`), or an owned image (`parentBlockId` and `slot`) that replaces the parent’s current cover, logo or media and gets `parentOrder: null`. Exactly one of `pageId` and `parentBlockId`.
 */
export interface CampaignImageBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId?: string | null;
  parentOrder?: number | null;
  parentBlockId?: string | null;
  slot?: CampaignImageSlot | null;
  src?: string | null;
  alt?: string | null;
  focalLeft?: number | null;
  focalTop?: number | null;
  scale?: number | null;
}

export interface CampaignImageBlockUpdateInput {
  src?: string | null;
  alt?: string | null;
  focalLeft?: number | null;
  focalTop?: number | null;
  scale?: number | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CampaignJourneyBlockCreateInput {
  id?: string | null;
  parentBlockId: string;
  url: string;
}

export interface CampaignJourneyBlockUpdateInput {
  title?: string | null;
  description?: string | null;
  snapshotEdited?: boolean | null;
}

export interface CampaignJourneyListBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  display?: CampaignJourneyListDisplay | null;
}

export interface CampaignJourneyListBlockUpdateInput {
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  display?: CampaignJourneyListDisplay | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CampaignLinkActionInput {
  url: string;
  target?: string | null;
}

export interface CampaignNavigateToRegionActionInput {
  regionId: string;
}

export interface CampaignRegionHeaderBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  intro?: string | null;
}

export interface CampaignRegionHeaderBlockUpdateInput {
  intro?: string | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CampaignRegionLanguageUpdateInput {
  url?: string | null;
  journeyId?: string | null;
  title?: string | null;
  description?: string | null;
  snapshotEdited?: boolean | null;
}

export interface CampaignRegionShareBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  title?: string | null;
  intro?: string | null;
}

export interface CampaignRegionShareBlockUpdateInput {
  title?: string | null;
  intro?: string | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CampaignRegionSwitcherBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  title?: string | null;
  variant?: CampaignSwitcherVariant | null;
  showCountryNames?: boolean | null;
}

export interface CampaignRegionSwitcherBlockUpdateInput {
  title?: string | null;
  variant?: CampaignSwitcherVariant | null;
  showCountryNames?: boolean | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CampaignRegionUpdateInput {
  name?: string | null;
  slug?: string | null;
  listed?: boolean | null;
}

export interface CampaignRichTextBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  title?: string | null;
  content?: string | null;
}

export interface CampaignRichTextBlockUpdateInput {
  title?: string | null;
  content?: string | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CampaignScrollToBlockActionInput {
  blockId: string;
}

/**
 * The Campaign Theme columns. Every field is optional: an omitted field leaves the stored value alone. The eight colour columns and the three enum columns are non-null, so null is rejected for them; a font set to null returns to the base theme default. Each change (and each Theme Preset application, which sends the mode and the eight colours together) is one Command in the editor.
 */
export interface CampaignThemeUpdateInput {
  themeMode?: ThemeMode | null;
  headerFont?: string | null;
  bodyFont?: string | null;
  labelFont?: string | null;
  primaryColor?: string | null;
  accentColor?: string | null;
  backgroundColor?: string | null;
  surfaceColor?: string | null;
  textColor?: string | null;
  mutedColor?: string | null;
  contrastBackgroundColor?: string | null;
  contrastTextColor?: string | null;
  radius?: CampaignRadius | null;
  buttonRadius?: CampaignRadius | null;
}

/**
 * One translation write: the target row, which of its Translated Fields, the campaign language (never the default) and the wording. An empty value clears the entry.
 */
export interface CampaignTranslationSetInput {
  target: CampaignTranslationTargetInput;
  field: CampaignTextField;
  languageId: string;
  value: string;
}

/**
 * The row a translation belongs to: exactly one of a live Campaign Block, a Campaign Region, a Campaign String or the Campaign itself (its title).
 */
export interface CampaignTranslationTargetInput {
  blockId?: string | null;
  regionId?: string | null;
  stringId?: string | null;
  campaignId?: string | null;
}

export interface CampaignTypographyBlockCreateInput {
  id?: string | null;
  campaignId: string;
  parentBlockId?: string | null;
  regionId?: string | null;
  content?: string | null;
  variant?: TypographyVariant | null;
  align?: TypographyAlign | null;
  color?: string | null;
  placement?: CampaignChildPlacement | null;
}

export interface CampaignTypographyBlockUpdateInput {
  content?: string | null;
  variant?: TypographyVariant | null;
  align?: TypographyAlign | null;
  color?: string | null;
  placement?: CampaignChildPlacement | null;
}

/**
 * Campaign settings and the Palette. Every field is optional: an omitted field leaves the stored value alone. None is a Command in the editor.
 */
export interface CampaignUpdateInput {
  title?: string | null;
  slug?: string | null;
  defaultLanguageId?: string | null;
  palette?: string[] | null;
}

/**
 * A Campaign Video for the Media Slot of a hero or Featured Media section (`parentBlockId`), replacing the block the slot held with `parentOrder: null`, or the next explicit item of a Video Carousel. A Watch video is a pasted `url` (`source: internal`); a YouTube or Mux video is its `videoId`.
 */
export interface CampaignVideoBlockCreateInput {
  id?: string | null;
  campaignId: string;
  parentBlockId: string;
  source: VideoBlockSource;
  videoId?: string | null;
  url?: string | null;
  title?: string | null;
  description?: string | null;
}

/**
 * The author’s default-language overrides. Null (or empty) falls back to the source text: read live for a Watch video, re-read from YouTube or Mux otherwise.
 */
export interface CampaignVideoBlockUpdateInput {
  title?: string | null;
  description?: string | null;
}

export interface CampaignVideoCarouselBlockCreateInput {
  id?: string | null;
  campaignId: string;
  pageId: string;
  parentBlockId?: string | null;
  parentOrder?: number | null;
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
}

export interface CampaignVideoCarouselBlockUpdateInput {
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  url?: string | null;
  videoId?: string | null;
  videoVariantLanguageId?: string | null;
  backgroundKind?: CampaignBackgroundKind | null;
  backgroundColor?: string | null;
  coverBlockId?: string | null;
  backgroundOverlay?: CampaignBackgroundOverlay | null;
  headingColor?: string | null;
  textColor?: string | null;
  buttonColor?: string | null;
  buttonTextColor?: string | null;
  accentColor?: string | null;
}

export interface CardBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  eventLabel?: BlockEventLabel | null;
  backgroundColor?: string | null;
  backdropBlur?: number | null;
  fullscreen?: boolean | null;
  themeMode?: ThemeMode | null;
  themeName?: ThemeName | null;
}

export interface CardBlockUpdateInput {
  parentBlockId?: string | null;
  eventLabel?: BlockEventLabel | null;
  coverBlockId?: string | null;
  backgroundColor?: string | null;
  backdropBlur?: number | null;
  fullscreen?: boolean | null;
  themeMode?: ThemeMode | null;
  themeName?: ThemeName | null;
  showAssistant?: boolean | null;
  expandChatByDefault?: boolean | null;
}

export interface ChatActionInput {
  gtmEventName?: string | null;
  chatUrl: string;
  target?: string | null;
  customizable?: boolean | null;
  parentStepId?: string | null;
}

export interface ChatButtonCreateInput {
  link?: string | null;
  platform?: MessagePlatform | null;
}

export interface ChatButtonUpdateInput {
  link?: string | null;
  platform?: MessagePlatform | null;
  customizable?: boolean | null;
}

export interface ChatOpenEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  value?: MessagePlatform | null;
}

export interface ChristDecisionCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface CreateVerificationRequestInput {
  redirect?: string | null;
  app?: App | null;
}

export interface Custom1CaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface Custom2CaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface Custom3CaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface CustomDomainCreateInput {
  id?: string | null;
  teamId: string;
  name: string;
  journeyCollectionId?: string | null;
  routeAllTeamJourneys?: boolean | null;
  campaignId?: string | null;
}

export interface CustomDomainUpdateInput {
  journeyCollectionId?: string | null;
  routeAllTeamJourneys?: boolean | null;
}

export interface DateTimeFilter {
  gte?: any | null;
  lte?: any | null;
}

export interface EmailActionInput {
  gtmEventName?: string | null;
  email: string;
  customizable?: boolean | null;
  parentStepId?: string | null;
}

export interface GenerateSubtitlesInput {
  languageCode: string;
  languageName: string;
}

export interface GoogleSheetsSyncsFilter {
  journeyId?: string | null;
  integrationId?: string | null;
}

export interface GospelCompleteCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface GospelStartCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface HostCreateInput {
  title: string;
  location?: string | null;
  src1?: string | null;
  src2?: string | null;
}

export interface HostUpdateInput {
  title?: string | null;
  location?: string | null;
  src1?: string | null;
  src2?: string | null;
}

export interface IconBlockCreateInput {
  id?: string | null;
  parentBlockId: string;
  journeyId: string;
  name?: IconName | null;
  color?: IconColor | null;
  size?: IconSize | null;
}

export interface ImageBlockCreateInput {
  id?: string | null;
  parentBlockId?: string | null;
  journeyId: string;
  src?: string | null;
  alt: string;
  blurhash?: string | null;
  width?: number | null;
  height?: number | null;
  isCover?: boolean | null;
  scale?: number | null;
  focalTop?: number | null;
  focalLeft?: number | null;
  customizable?: boolean | null;
}

export interface ImageBlockUpdateInput {
  parentBlockId?: string | null;
  src?: string | null;
  alt?: string | null;
  blurhash?: string | null;
  width?: number | null;
  height?: number | null;
  isCover?: boolean | null;
  scale?: number | null;
  focalTop?: number | null;
  focalLeft?: number | null;
  customizable?: boolean | null;
}

export interface IntegrationGoogleCreateInput {
  teamId: string;
  code: string;
  redirectUri: string;
}

export interface IntegrationGrowthSpacesCreateInput {
  accessId: string;
  accessSecret: string;
  teamId: string;
}

export interface IntegrationGrowthSpacesUpdateInput {
  accessId: string;
  accessSecret: string;
}

export interface JourneyCollectionCreateInput {
  id?: string | null;
  teamId: string;
  title?: string | null;
  journeyIds?: string[] | null;
}

export interface JourneyCollectionUpdateInput {
  title?: string | null;
  journeyIds?: string[] | null;
}

export interface JourneyCustomizationDescriptionTranslateInput {
  journeyId: string;
  sourceLanguageName: string;
  targetLanguageName: string;
}

export interface JourneyCustomizationFieldInput {
  id: string;
  key: string;
  value?: string | null;
}

export interface JourneyEventsExportLogInput {
  journeyId: string;
  eventsFilter: EventType[];
  dateRangeStart?: any | null;
  dateRangeEnd?: any | null;
}

export interface JourneyEventsFilter {
  typenames?: string[] | null;
  periodRangeStart?: any | null;
  periodRangeEnd?: any | null;
  includeUnconnectedCards?: boolean | null;
}

export interface JourneyNotificationUpdateInput {
  journeyId: string;
  visitorInteractionEmail: boolean;
}

export interface JourneyProfileUpdateInput {
  aiSetupBannerDismissed?: boolean | null;
  lastActiveTeamId?: string | null;
  journeyFlowBackButtonClicked?: boolean | null;
  plausibleJourneyFlowViewed?: boolean | null;
  plausibleDashboardViewed?: boolean | null;
}

export interface JourneyTemplateInput {
  template?: boolean | null;
}

export interface JourneyThemeCreateInput {
  journeyId: string;
  bodyFont?: string | null;
  headerFont?: string | null;
  labelFont?: string | null;
}

export interface JourneyThemeUpdateInput {
  bodyFont?: string | null;
  headerFont?: string | null;
  labelFont?: string | null;
}

export interface JourneyUpdateInput {
  custom1Label?: string | null;
  custom2Label?: string | null;
  custom3Label?: string | null;
  title?: string | null;
  languageId?: string | null;
  themeMode?: ThemeMode | null;
  themeName?: ThemeName | null;
  description?: string | null;
  creatorDescription?: string | null;
  creatorImageBlockId?: string | null;
  primaryImageBlockId?: string | null;
  slug?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  hostId?: string | null;
  strategySlug?: string | null;
  tagIds?: string[] | null;
  website?: boolean | null;
  showShareButton?: boolean | null;
  showLikeButton?: boolean | null;
  showDislikeButton?: boolean | null;
  displayTitle?: string | null;
  showHosts?: boolean | null;
  showChatButtons?: boolean | null;
  showReactionButtons?: boolean | null;
  showLogo?: boolean | null;
  showMenu?: boolean | null;
  showDisplayTitle?: boolean | null;
  showAssistant?: boolean | null;
  menuButtonIcon?: JourneyMenuButtonIcon | null;
  menuStepBlockId?: string | null;
  logoImageBlockId?: string | null;
  socialNodeX?: number | null;
  socialNodeY?: number | null;
}

export interface JourneyViewEventCreateInput {
  id?: string | null;
  journeyId: string;
  label?: string | null;
  value?: string | null;
}

export interface JourneyVisitorFilter {
  journeyId: string;
  hasChatStarted?: boolean | null;
  hasPollAnswers?: boolean | null;
  hasMultiselectSubmission?: boolean | null;
  hasTextResponse?: boolean | null;
  hasIcon?: boolean | null;
  hideInactive?: boolean | null;
  countryCode?: string | null;
}

export interface JourneyVisitorGoogleSheetDestinationInput {
  mode: GoogleSheetExportMode;
  spreadsheetTitle?: string | null;
  folderId?: string | null;
  spreadsheetId?: string | null;
  sheetName?: string | null;
}

export interface JourneysEmailPreferenceUpdateInput {
  email: string;
  preference: string;
  value: boolean;
}

export interface JourneysFilter {
  featured?: boolean | null;
  template?: boolean | null;
  ids?: string[] | null;
  tagIds?: string[] | null;
  languageIds?: string[] | null;
  limit?: number | null;
  orderByRecent?: boolean | null;
  fromTemplateId?: string | null;
  teamId?: string | null;
}

export interface JourneysQueryOptions {
  hostname?: string | null;
  embedded?: boolean | null;
  journeyCollection?: boolean | null;
  skipRoutingFilter?: boolean | null;
  status?: JourneyStatus[] | null;
}

export interface LanguagesFilter {
  ids?: string[] | null;
  bcp47?: string[] | null;
  iso3?: string[] | null;
  updatedAt?: DateTimeFilter | null;
}

export interface LinkActionInput {
  gtmEventName?: string | null;
  url: string;
  target?: string | null;
  customizable?: boolean | null;
  parentStepId?: string | null;
}

export interface MeInput {
  redirect?: string | null;
  app?: App | null;
}

export interface MultiselectBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
}

export interface MultiselectBlockUpdateInput {
  parentBlockId?: string | null;
  min?: number | null;
  max?: number | null;
}

export interface MultiselectOptionBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  label: string;
}

export interface MultiselectOptionBlockUpdateInput {
  parentBlockId?: string | null;
  label?: string | null;
}

export interface MultiselectSubmissionEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  label?: string | null;
  values: string[];
}

export interface PhoneActionInput {
  gtmEventName?: string | null;
  phone: string;
  countryCode: string;
  contactAction?: ContactActionType | null;
  customizable?: boolean | null;
  parentStepId?: string | null;
}

export interface PlausibleStatsAggregateFilter {
  period?: string | null;
  date?: string | null;
  filters?: string | null;
  interval?: string | null;
}

export interface PlausibleStatsBreakdownFilter {
  property: string;
  period?: string | null;
  date?: string | null;
  limit?: number | null;
  page?: number | null;
  filters?: string | null;
}

export interface PrayerRequestCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface QrCodeCreateInput {
  teamId: string;
  journeyId: string;
}

export interface QrCodesFilter {
  journeyId?: string | null;
  teamId?: string | null;
}

export interface RadioOptionBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  eventLabel?: BlockEventLabel | null;
  label: string;
}

export interface RadioOptionBlockUpdateInput {
  parentBlockId?: string | null;
  eventLabel?: BlockEventLabel | null;
  label?: string | null;
  pollOptionImageBlockId?: string | null;
}

export interface RadioQuestionBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
}

export interface RadioQuestionSubmissionEventCreateInput {
  id?: string | null;
  blockId: string;
  radioOptionBlockId: string;
  stepId?: string | null;
  label?: string | null;
  value?: string | null;
}

export interface RsvpCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface SignUpBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  submitLabel: string;
}

export interface SignUpBlockUpdateInput {
  parentBlockId?: string | null;
  submitIconId?: string | null;
  submitLabel?: string | null;
}

export interface SignUpSubmissionEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  name: string;
  email: string;
}

export interface SpacerBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  spacing?: number | null;
}

export interface SpecialVideoCompleteCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface SpecialVideoStartCaptureEventCreateInput {
  id: string;
  blockId: string;
  stepId: string;
  trigger: CaptureEventTrigger;
}

export interface StepBlockCreateInput {
  id?: string | null;
  journeyId: string;
  nextBlockId?: string | null;
  locked?: boolean | null;
  x?: number | null;
  y?: number | null;
}

export interface StepBlockPositionUpdateInput {
  id: string;
  x?: number | null;
  y?: number | null;
}

export interface StepBlockUpdateInput {
  nextBlockId?: string | null;
  locked?: boolean | null;
  x?: number | null;
  y?: number | null;
  slug?: string | null;
}

export interface StepNextEventCreateInput {
  id?: string | null;
  blockId: string;
  nextStepId: string;
  label?: string | null;
  value?: string | null;
}

export interface StepPreviousEventCreateInput {
  id?: string | null;
  blockId: string;
  previousStepId: string;
  label?: string | null;
  value?: string | null;
}

export interface StepViewEventCreateInput {
  id?: string | null;
  blockId: string;
  value?: string | null;
}

export interface TeamCreateInput {
  title: string;
  publicTitle?: string | null;
}

export interface TeamUpdateInput {
  title?: string | null;
  publicTitle?: string | null;
}

/**
 * Input for creating a new TemplateGalleryPage in `draft` status. The slug is server-generated from `title`.
 */
export interface TemplateGalleryPageCreateInput {
  teamId: string;
  title: string;
  description?: string | null;
  creatorName: string;
  creatorImageSrc?: string | null;
  creatorImageAlt?: string | null;
  mediaUrl?: string | null;
  journeyIds?: string[] | null;
  media?: TemplateGalleryPageMediaInput | null;
}

/**
 * Input for attaching media to a TemplateGalleryPage. `type` (`link`/`mux`/`none`) selects what renders; both payload slots may stay populated at once. For `url` and `muxVideoId`: omit to leave the stored value, pass `null` to clear that slot, or pass a value to set/replace it.
 */
export interface TemplateGalleryPageMediaInput {
  type: TemplateGalleryPageMediaType;
  url?: string | null;
  muxVideoId?: string | null;
}

/**
 * Input for editing a TemplateGalleryPage. Field omitted = leave the existing value alone. Field set to `null` = clear (only meaningful for nullable fields).
 */
export interface TemplateGalleryPageUpdateInput {
  title?: string | null;
  description?: string | null;
  slug?: string | null;
  creatorName?: string | null;
  creatorImageSrc?: string | null;
  creatorImageAlt?: string | null;
  mediaUrl?: string | null;
  journeyIds?: string[] | null;
  media?: TemplateGalleryPageMediaInput | null;
}

export interface TextResponseBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  label: string;
}

export interface TextResponseBlockUpdateInput {
  parentBlockId?: string | null;
  label?: string | null;
  placeholder?: string | null;
  required?: boolean | null;
  hint?: string | null;
  hideLabel?: boolean | null;
  minRows?: number | null;
  routeId?: string | null;
  type?: TextResponseType | null;
  integrationId?: string | null;
}

export interface TextResponseSubmissionEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  label?: string | null;
  value: string;
}

export interface TypographyBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  content: string;
  variant?: TypographyVariant | null;
  color?: TypographyColor | null;
  align?: TypographyAlign | null;
  settings?: TypographyBlockSettingsInput | null;
}

export interface TypographyBlockSettingsInput {
  color?: string | null;
}

export interface TypographyBlockUpdateInput {
  parentBlockId?: string | null;
  content?: string | null;
  variant?: TypographyVariant | null;
  color?: TypographyColor | null;
  align?: TypographyAlign | null;
  settings?: TypographyBlockSettingsInput | null;
}

export interface UserInviteCreateInput {
  email: string;
}

export interface UserTeamFilterInput {
  role?: UserTeamRole[] | null;
}

export interface UserTeamInviteCreateInput {
  email: string;
}

export interface UserTeamUpdateInput {
  role?: UserTeamRole | null;
}

export interface VideoBlockCreateInput {
  id?: string | null;
  journeyId: string;
  parentBlockId: string;
  eventLabel?: BlockEventLabel | null;
  endEventLabel?: BlockEventLabel | null;
  videoId?: string | null;
  videoVariantLanguageId?: string | null;
  source?: VideoBlockSource | null;
  isCover?: boolean | null;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  duration?: number | null;
  objectFit?: VideoBlockObjectFit | null;
  startAt?: number | null;
  endAt?: number | null;
  muted?: boolean | null;
  autoplay?: boolean | null;
  fullsize?: boolean | null;
  posterBlockId?: string | null;
  subtitleLanguageId?: string | null;
  showGeneratedSubtitles?: boolean | null;
  customizable?: boolean | null;
  notes?: string | null;
}

export interface VideoBlockUpdateInput {
  parentBlockId?: string | null;
  eventLabel?: BlockEventLabel | null;
  endEventLabel?: BlockEventLabel | null;
  videoId?: string | null;
  videoVariantLanguageId?: string | null;
  posterBlockId?: string | null;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  duration?: number | null;
  objectFit?: VideoBlockObjectFit | null;
  startAt?: number | null;
  endAt?: number | null;
  muted?: boolean | null;
  autoplay?: boolean | null;
  fullsize?: boolean | null;
  subtitleLanguageId?: string | null;
  source?: VideoBlockSource | null;
  showGeneratedSubtitles?: boolean | null;
  customizable?: boolean | null;
  notes?: string | null;
}

export interface VideoCollapseEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
}

export interface VideoCompleteEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
}

export interface VideoExpandEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
}

export interface VideoPauseEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
}

export interface VideoPlayEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
}

export interface VideoProgressEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
  progress: number;
}

export interface VideoStartEventCreateInput {
  id?: string | null;
  blockId: string;
  stepId?: string | null;
  position?: number | null;
  label?: string | null;
  value?: VideoBlockSource | null;
}

export interface VisitorUpdateInput {
  email?: string | null;
  name?: string | null;
  messagePlatform?: MessagePlatform | null;
  messagePlatformId?: string | null;
  notes?: string | null;
  status?: VisitorStatus | null;
  countryCode?: string | null;
  referrer?: string | null;
  phone?: string | null;
}

//==============================================================
// END Enums and Input Objects
//==============================================================
