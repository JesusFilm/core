/* tslint:disable */
/* eslint-disable */
// @generated
// This file was automatically generated and should not be edited.

import { JourneyStatus, ThemeName, ThemeMode, ButtonVariant, ButtonColor, ButtonSize, ContactActionType, ButtonAlignment, BlockEventLabel, IconName, IconSize, IconColor, TextResponseType, TypographyAlign, TypographyColor, TypographyVariant, VideoBlockSource, VideoBlockObjectFit, UserJourneyRole, MessagePlatform, JourneyMenuButtonIcon } from "./globalTypes";

// ====================================================
// GraphQL mutation operation: PublishDraftJourney
// ====================================================

export interface PublishDraftJourney_journeyPublish_language_name {
  __typename: "LanguageName";
  value: string;
  primary: boolean;
}

export interface PublishDraftJourney_journeyPublish_language {
  __typename: "Language";
  id: string;
  bcp47: string | null;
  iso3: string | null;
  name: PublishDraftJourney_journeyPublish_language_name[];
}

export interface PublishDraftJourney_journeyPublish_blocks_GridContainerBlock {
  __typename: "GridContainerBlock" | "GridItemBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_NavigateToBlockAction {
  __typename: "NavigateToBlockAction";
  parentBlockId: string;
  gtmEventName: string | null;
  blockId: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_LinkAction {
  __typename: "LinkAction";
  parentBlockId: string;
  gtmEventName: string | null;
  url: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_EmailAction {
  __typename: "EmailAction";
  parentBlockId: string;
  gtmEventName: string | null;
  email: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_ChatAction {
  __typename: "ChatAction";
  parentBlockId: string;
  gtmEventName: string | null;
  chatUrl: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_PhoneAction {
  __typename: "PhoneAction";
  parentBlockId: string;
  gtmEventName: string | null;
  phone: string;
  countryCode: string;
  contactAction: ContactActionType;
  customizable: boolean | null;
  parentStepId: string | null;
}

export type PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action = PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_NavigateToBlockAction | PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_LinkAction | PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_EmailAction | PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_ChatAction | PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action_PhoneAction;

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock_settings {
  __typename: "ButtonBlockSettings";
  /**
   * Alignment of the button
   */
  alignment: ButtonAlignment | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_ButtonBlock {
  __typename: "ButtonBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  label: string;
  buttonVariant: ButtonVariant | null;
  buttonColor: ButtonColor | null;
  size: ButtonSize | null;
  startIconId: string | null;
  endIconId: string | null;
  submitEnabled: boolean | null;
  action: PublishDraftJourney_journeyPublish_blocks_ButtonBlock_action | null;
  settings: PublishDraftJourney_journeyPublish_blocks_ButtonBlock_settings | null;
  eventLabel: BlockEventLabel | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_CardBlock {
  __typename: "CardBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  /**
   * backgroundColor should be a HEX color value e.g #FFFFFF for white.
   */
  backgroundColor: string | null;
  /**
   * backdropBlur should be a number representing blur amount in pixels e.g 20.
   */
  backdropBlur: number | null;
  /**
   * coverBlockId is present if a child block should be used as a cover.
   * This child block should not be rendered normally, instead it should be used
   * as a background. Blocks are often of type ImageBlock or VideoBlock.
   */
  coverBlockId: string | null;
  /**
   * themeMode can override journey themeMode. If nothing is set then use
   * themeMode from journey
   */
  themeMode: ThemeMode | null;
  /**
   * themeName can override journey themeName. If nothing is set then use
   * themeName from journey
   */
  themeName: ThemeName | null;
  /**
   * fullscreen should control how the coverBlock is displayed. When fullscreen
   * is set to true the coverBlock Image should be displayed as a blur in the
   * background.
   */
  fullscreen: boolean;
  eventLabel: BlockEventLabel | null;
  /**
   * When true, this card displays the AI chat button.
   */
  showAssistant: boolean | null;
  /**
   * When true, the chat drawer auto-opens on first visit to this card.
   */
  expandChatByDefault: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_IconBlock {
  __typename: "IconBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  iconName: IconName | null;
  iconSize: IconSize | null;
  iconColor: IconColor | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_ImageBlock {
  __typename: "ImageBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  src: string | null;
  alt: string;
  width: number;
  height: number;
  /**
   * blurhash is a compact representation of a placeholder for an image.
   * Find a frontend implementation at https: // github.com/woltapp/blurhash
   */
  blurhash: string;
  scale: number | null;
  focalTop: number | null;
  focalLeft: number | null;
  customizable: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_MultiselectOptionBlock {
  __typename: "MultiselectOptionBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  label: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_MultiselectBlock {
  __typename: "MultiselectBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  min: number | null;
  max: number | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_NavigateToBlockAction {
  __typename: "NavigateToBlockAction";
  parentBlockId: string;
  gtmEventName: string | null;
  blockId: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_LinkAction {
  __typename: "LinkAction";
  parentBlockId: string;
  gtmEventName: string | null;
  url: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_EmailAction {
  __typename: "EmailAction";
  parentBlockId: string;
  gtmEventName: string | null;
  email: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_ChatAction {
  __typename: "ChatAction";
  parentBlockId: string;
  gtmEventName: string | null;
  chatUrl: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_PhoneAction {
  __typename: "PhoneAction";
  parentBlockId: string;
  gtmEventName: string | null;
  phone: string;
  countryCode: string;
  contactAction: ContactActionType;
  customizable: boolean | null;
  parentStepId: string | null;
}

export type PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action = PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_NavigateToBlockAction | PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_LinkAction | PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_EmailAction | PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_ChatAction | PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action_PhoneAction;

export interface PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock {
  __typename: "RadioOptionBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  label: string;
  action: PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock_action | null;
  /**
   * pollOptionImageBlockId is present if a child block should be used as a poll option image.
   *       This child block should not be rendered normally, instead it should be used
   *       as a poll option image. Blocks are often of type ImageBlock
   */
  pollOptionImageBlockId: string | null;
  eventLabel: BlockEventLabel | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_RadioQuestionBlock {
  __typename: "RadioQuestionBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  gridView: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_NavigateToBlockAction {
  __typename: "NavigateToBlockAction";
  parentBlockId: string;
  gtmEventName: string | null;
  blockId: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_LinkAction {
  __typename: "LinkAction";
  parentBlockId: string;
  gtmEventName: string | null;
  url: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_EmailAction {
  __typename: "EmailAction";
  parentBlockId: string;
  gtmEventName: string | null;
  email: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_ChatAction {
  __typename: "ChatAction";
  parentBlockId: string;
  gtmEventName: string | null;
  chatUrl: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_PhoneAction {
  __typename: "PhoneAction";
  parentBlockId: string;
  gtmEventName: string | null;
  phone: string;
  countryCode: string;
  contactAction: ContactActionType;
  customizable: boolean | null;
  parentStepId: string | null;
}

export type PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action = PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_NavigateToBlockAction | PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_LinkAction | PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_EmailAction | PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_ChatAction | PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action_PhoneAction;

export interface PublishDraftJourney_journeyPublish_blocks_SignUpBlock {
  __typename: "SignUpBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  submitLabel: string | null;
  submitIconId: string | null;
  action: PublishDraftJourney_journeyPublish_blocks_SignUpBlock_action | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_SpacerBlock {
  __typename: "SpacerBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  spacing: number | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_StepBlock {
  __typename: "StepBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  /**
   * locked will be set to true if the user should not be able to manually
   * advance to the next step.
   */
  locked: boolean;
  /**
   * nextBlockId contains the preferred block to navigate to, users will have to
   * manually set the next block they want to card to navigate to
   */
  nextBlockId: string | null;
  /**
   * Slug should be unique amongst all blocks
   * (server will throw BAD_USER_INPUT error if not)
   * If not required will use the current block id
   * If the generated slug is not unique the uuid will be placed
   * at the end of the slug guaranteeing uniqueness
   */
  slug: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_TextResponseBlock {
  __typename: "TextResponseBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  required: boolean | null;
  label: string;
  placeholder: string | null;
  hint: string | null;
  minRows: number | null;
  type: TextResponseType | null;
  routeId: string | null;
  integrationId: string | null;
  hideLabel: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_TypographyBlock_settings {
  __typename: "TypographyBlockSettings";
  /**
   * Color of the typography
   */
  color: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_TypographyBlock {
  __typename: "TypographyBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  align: TypographyAlign | null;
  color: TypographyColor | null;
  content: string;
  variant: TypographyVariant | null;
  settings: PublishDraftJourney_journeyPublish_blocks_TypographyBlock_settings | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_subtitleLanguage {
  __typename: "Language";
  id: string;
  bcp47: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_title {
  __typename: "VideoTitle";
  value: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_images {
  __typename: "CloudflareImage";
  mobileCinematicHigh: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_variant_language_name {
  __typename: "LanguageName";
  value: string;
  primary: boolean;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_variant_language {
  __typename: "Language";
  id: string;
  name: PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_variant_language_name[];
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_variant {
  __typename: "VideoVariant";
  id: string;
  hls: string | null;
  language: PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_variant_language;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video {
  __typename: "Video";
  id: string;
  title: PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_title[];
  images: PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_images[];
  variant: PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video_variant | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_MuxVideo {
  __typename: "MuxVideo";
  id: string;
  assetId: string | null;
  playbackId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_YouTube {
  __typename: "YouTube";
  id: string;
}

export type PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo = PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_Video | PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_MuxVideo | PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo_YouTube;

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_NavigateToBlockAction {
  __typename: "NavigateToBlockAction";
  parentBlockId: string;
  gtmEventName: string | null;
  blockId: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_LinkAction {
  __typename: "LinkAction";
  parentBlockId: string;
  gtmEventName: string | null;
  url: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_EmailAction {
  __typename: "EmailAction";
  parentBlockId: string;
  gtmEventName: string | null;
  email: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_ChatAction {
  __typename: "ChatAction";
  parentBlockId: string;
  gtmEventName: string | null;
  chatUrl: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_PhoneAction {
  __typename: "PhoneAction";
  parentBlockId: string;
  gtmEventName: string | null;
  phone: string;
  countryCode: string;
  contactAction: ContactActionType;
  customizable: boolean | null;
  parentStepId: string | null;
}

export type PublishDraftJourney_journeyPublish_blocks_VideoBlock_action = PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_NavigateToBlockAction | PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_LinkAction | PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_EmailAction | PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_ChatAction | PublishDraftJourney_journeyPublish_blocks_VideoBlock_action_PhoneAction;

export interface PublishDraftJourney_journeyPublish_blocks_VideoBlock {
  __typename: "VideoBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  muted: boolean | null;
  autoplay: boolean | null;
  startAt: number | null;
  endAt: number | null;
  posterBlockId: string | null;
  fullsize: boolean | null;
  videoId: string | null;
  videoVariantLanguageId: string | null;
  /**
   * internal source: videoId, videoVariantLanguageId, and video present
   * youTube source: videoId, title, description, and duration present
   */
  source: VideoBlockSource;
  title: string | null;
  description: string | null;
  image: string | null;
  duration: number | null;
  objectFit: VideoBlockObjectFit | null;
  showGeneratedSubtitles: boolean | null;
  subtitleLanguage: PublishDraftJourney_journeyPublish_blocks_VideoBlock_subtitleLanguage | null;
  mediaVideo: PublishDraftJourney_journeyPublish_blocks_VideoBlock_mediaVideo | null;
  action: PublishDraftJourney_journeyPublish_blocks_VideoBlock_action | null;
  eventLabel: BlockEventLabel | null;
  endEventLabel: BlockEventLabel | null;
  customizable: boolean | null;
  /**
   * Publisher notes for template adapters (e.g. trailer, intro).
   */
  notes: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_NavigateToBlockAction {
  __typename: "NavigateToBlockAction";
  parentBlockId: string;
  gtmEventName: string | null;
  blockId: string;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_LinkAction {
  __typename: "LinkAction";
  parentBlockId: string;
  gtmEventName: string | null;
  url: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_EmailAction {
  __typename: "EmailAction";
  parentBlockId: string;
  gtmEventName: string | null;
  email: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_ChatAction {
  __typename: "ChatAction";
  parentBlockId: string;
  gtmEventName: string | null;
  chatUrl: string;
  customizable: boolean | null;
  parentStepId: string | null;
}

export interface PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_PhoneAction {
  __typename: "PhoneAction";
  parentBlockId: string;
  gtmEventName: string | null;
  phone: string;
  countryCode: string;
  contactAction: ContactActionType;
  customizable: boolean | null;
  parentStepId: string | null;
}

export type PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction = PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_NavigateToBlockAction | PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_LinkAction | PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_EmailAction | PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_ChatAction | PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction_PhoneAction;

export interface PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock {
  __typename: "VideoTriggerBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  /**
   * triggerStart sets the time as to when a video navigates to the next block,
   * this is the number of seconds since the start of the video
   */
  triggerStart: number;
  triggerAction: PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock_triggerAction;
}

export type PublishDraftJourney_journeyPublish_blocks = PublishDraftJourney_journeyPublish_blocks_GridContainerBlock | PublishDraftJourney_journeyPublish_blocks_ButtonBlock | PublishDraftJourney_journeyPublish_blocks_CardBlock | PublishDraftJourney_journeyPublish_blocks_IconBlock | PublishDraftJourney_journeyPublish_blocks_ImageBlock | PublishDraftJourney_journeyPublish_blocks_MultiselectOptionBlock | PublishDraftJourney_journeyPublish_blocks_MultiselectBlock | PublishDraftJourney_journeyPublish_blocks_RadioOptionBlock | PublishDraftJourney_journeyPublish_blocks_RadioQuestionBlock | PublishDraftJourney_journeyPublish_blocks_SignUpBlock | PublishDraftJourney_journeyPublish_blocks_SpacerBlock | PublishDraftJourney_journeyPublish_blocks_StepBlock | PublishDraftJourney_journeyPublish_blocks_TextResponseBlock | PublishDraftJourney_journeyPublish_blocks_TypographyBlock | PublishDraftJourney_journeyPublish_blocks_VideoBlock | PublishDraftJourney_journeyPublish_blocks_VideoTriggerBlock;

export interface PublishDraftJourney_journeyPublish_primaryImageBlock {
  __typename: "ImageBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  src: string | null;
  alt: string;
  width: number;
  height: number;
  /**
   * blurhash is a compact representation of a placeholder for an image.
   * Find a frontend implementation at https: // github.com/woltapp/blurhash
   */
  blurhash: string;
  scale: number | null;
  focalTop: number | null;
  focalLeft: number | null;
  customizable: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_creatorImageBlock {
  __typename: "ImageBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  src: string | null;
  alt: string;
  width: number;
  height: number;
  /**
   * blurhash is a compact representation of a placeholder for an image.
   * Find a frontend implementation at https: // github.com/woltapp/blurhash
   */
  blurhash: string;
  scale: number | null;
  focalTop: number | null;
  focalLeft: number | null;
  customizable: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_userJourneys_user_AnonymousUser {
  __typename: "AnonymousUser";
  id: string;
}

export interface PublishDraftJourney_journeyPublish_userJourneys_user_AuthenticatedUser {
  __typename: "AuthenticatedUser";
  id: string;
  firstName: string;
  lastName: string | null;
  imageUrl: string | null;
}

export type PublishDraftJourney_journeyPublish_userJourneys_user = PublishDraftJourney_journeyPublish_userJourneys_user_AnonymousUser | PublishDraftJourney_journeyPublish_userJourneys_user_AuthenticatedUser;

export interface PublishDraftJourney_journeyPublish_userJourneys {
  __typename: "UserJourney";
  id: string;
  role: UserJourneyRole;
  openedAt: any | null;
  user: PublishDraftJourney_journeyPublish_userJourneys_user | null;
}

export interface PublishDraftJourney_journeyPublish_chatButtons {
  __typename: "ChatButton";
  id: string;
  link: string | null;
  platform: MessagePlatform | null;
  customizable: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_host {
  __typename: "Host";
  id: string;
  teamId: string;
  title: string;
  location: string | null;
  src1: string | null;
  src2: string | null;
}

export interface PublishDraftJourney_journeyPublish_team {
  __typename: "Team";
  id: string;
  title: string;
  publicTitle: string | null;
}

export interface PublishDraftJourney_journeyPublish_tags_name_language {
  __typename: "Language";
  id: string;
}

export interface PublishDraftJourney_journeyPublish_tags_name {
  __typename: "TagName";
  value: string;
  language: PublishDraftJourney_journeyPublish_tags_name_language;
  primary: boolean;
}

export interface PublishDraftJourney_journeyPublish_tags {
  __typename: "Tag";
  id: string;
  parentId: string | null;
  name: PublishDraftJourney_journeyPublish_tags_name[];
}

export interface PublishDraftJourney_journeyPublish_logoImageBlock {
  __typename: "ImageBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  src: string | null;
  alt: string;
  width: number;
  height: number;
  /**
   * blurhash is a compact representation of a placeholder for an image.
   * Find a frontend implementation at https: // github.com/woltapp/blurhash
   */
  blurhash: string;
  scale: number | null;
  focalTop: number | null;
  focalLeft: number | null;
  customizable: boolean | null;
}

export interface PublishDraftJourney_journeyPublish_menuStepBlock {
  __typename: "StepBlock";
  id: string;
  parentBlockId: string | null;
  parentOrder: number | null;
  /**
   * locked will be set to true if the user should not be able to manually
   * advance to the next step.
   */
  locked: boolean;
  /**
   * nextBlockId contains the preferred block to navigate to, users will have to
   * manually set the next block they want to card to navigate to
   */
  nextBlockId: string | null;
  /**
   * Slug should be unique amongst all blocks
   * (server will throw BAD_USER_INPUT error if not)
   * If not required will use the current block id
   * If the generated slug is not unique the uuid will be placed
   * at the end of the slug guaranteeing uniqueness
   */
  slug: string | null;
}

export interface PublishDraftJourney_journeyPublish_journeyTheme {
  __typename: "JourneyTheme";
  id: string;
  headerFont: string | null;
  bodyFont: string | null;
  labelFont: string | null;
}

export interface PublishDraftJourney_journeyPublish_journeyCustomizationFields {
  __typename: "JourneyCustomizationField";
  id: string;
  journeyId: string;
  key: string;
  value: string | null;
  defaultValue: string | null;
}

export interface PublishDraftJourney_journeyPublish {
  __typename: "Journey";
  id: string;
  slug: string;
  /**
   * private title for creators
   */
  title: string;
  description: string | null;
  status: JourneyStatus;
  language: PublishDraftJourney_journeyPublish_language;
  createdAt: any;
  updatedAt: any;
  featuredAt: any | null;
  publishedAt: any | null;
  themeName: ThemeName;
  themeMode: ThemeMode;
  strategySlug: string | null;
  /**
   * title for seo and sharing
   */
  seoTitle: string | null;
  seoDescription: string | null;
  template: boolean | null;
  blocks: PublishDraftJourney_journeyPublish_blocks[] | null;
  primaryImageBlock: PublishDraftJourney_journeyPublish_primaryImageBlock | null;
  creatorDescription: string | null;
  creatorImageBlock: PublishDraftJourney_journeyPublish_creatorImageBlock | null;
  userJourneys: PublishDraftJourney_journeyPublish_userJourneys[] | null;
  chatButtons: PublishDraftJourney_journeyPublish_chatButtons[];
  host: PublishDraftJourney_journeyPublish_host | null;
  team: PublishDraftJourney_journeyPublish_team | null;
  tags: PublishDraftJourney_journeyPublish_tags[];
  website: boolean | null;
  showShareButton: boolean | null;
  showLikeButton: boolean | null;
  showDislikeButton: boolean | null;
  /**
   * public title for viewers
   */
  displayTitle: string | null;
  logoImageBlock: PublishDraftJourney_journeyPublish_logoImageBlock | null;
  menuButtonIcon: JourneyMenuButtonIcon | null;
  menuStepBlock: PublishDraftJourney_journeyPublish_menuStepBlock | null;
  socialNodeX: number | null;
  socialNodeY: number | null;
  journeyTheme: PublishDraftJourney_journeyPublish_journeyTheme | null;
  journeyCustomizationDescription: string | null;
  journeyCustomizationFields: PublishDraftJourney_journeyPublish_journeyCustomizationFields[];
  fromTemplateId: string | null;
  customizable: boolean | null;
  showAssistant: boolean | null;
}

export interface PublishDraftJourney {
  journeyPublish: PublishDraftJourney_journeyPublish | null;
}

export interface PublishDraftJourneyVariables {
  id: string;
}
