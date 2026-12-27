/* tslint:disable */
/* eslint-disable */
// @generated
// This file was automatically generated and should not be edited.

import { CampaignRegionLanguageUpdateInput, JourneyStatus } from "./globalTypes";

// ====================================================
// GraphQL mutation operation: CampaignRegionLanguageUpdate
// ====================================================

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_language_name {
  __typename: "LanguageName";
  value: string;
  primary: boolean;
}

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_language {
  __typename: "Language";
  id: string;
  bcp47: string | null;
  name: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_language_name[];
}

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_journey {
  __typename: "Journey";
  id: string;
  slug: string;
  status: JourneyStatus;
  /**
   * private title for creators
   */
  title: string;
  description: string | null;
}

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_qrCode_shortLink_domain {
  __typename: "ShortLinkDomain";
  hostname: string;
}

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_qrCode_shortLink {
  __typename: "ShortLink";
  id: string;
  /**
   * short link path not including the leading slash
   */
  pathname: string;
  domain: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_qrCode_shortLink_domain;
}

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_qrCode {
  __typename: "QrCode";
  id: string;
  shortLink: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_qrCode_shortLink;
}

export interface CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate {
  __typename: "CampaignRegionLanguage";
  id: string;
  regionId: string;
  /**
   * api-languages Language id.
   */
  languageId: string;
  journeyId: string | null;
  /**
   * Where the linked journey is served, as the viewer receives it: the journey team's route-all custom domain, else a collection domain holding it, else the root domain. Null for an Unlinked Language.
   */
  journeyUrl: string | null;
  /**
   * Snapshot of the linked journey's title; the journey's own language, not translated.
   */
  title: string | null;
  description: string | null;
  /**
   * True once an author changed the snapshot title or description by hand, so "Refresh from journey" asks before replacing them. Linking, unlinking and refreshing from the journey clear it.
   */
  snapshotEdited: boolean;
  qrCodeId: string | null;
  order: number;
  language: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_language;
  journey: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_journey | null;
  /**
   * The Campaign QR Code, present from the moment a journey is linked and kept across an unlink; its short link is the Share Link.
   */
  qrCode: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate_qrCode | null;
}

export interface CampaignRegionLanguageUpdate {
  /**
   * Link, swap, unlink or re-describe the journey a Share Language hands out. A pasted `url` (admin link or public URL on any domain) resolves to a live-published journey of any team with the routing filter skipped, and its title and description are snapshotted; `journeyId` links by id or, as `null`, unlinks. The Campaign QR Code follows in the same step: linking creates a `QrCode` row in the campaign’s team with its short link (drafts too, never lazily), swapping retargets the same short link so printed codes stay valid, unlinking keeps the row and its short link, which a later link retargets. Re-linking the journey already linked keeps the snapshot and only creates a missing Campaign QR Code. The journey’s visitors feed the public Campaign Stats, so linking it (by `url` or `journeyId`, an undo included) needs the right to see its stats: journey Update, as the Plausible stats queries check — a member or manager of its team, or its owner or editor. Linking creates no journey access row; unlinking needs no journey rights. `title` and `description` edit the snapshot and mark it edited (`snapshotEdited`, which an undo can set back outright); linking another journey or unlinking clears the mark.
   * 
   * Auth: campaign Update — any member or manager of the campaign’s team — plus journey Update on a journey being linked.
   * 
   * Errors:
   * - NOT_FOUND: id does not resolve.
   * - FORBIDDEN: caller is not in the team.
   * - FORBIDDEN (field: `url` / `journeyId`): "You can only link a journey whose stats you can see".
   * - BAD_USER_INPUT (field: `url` / `journeyId`): not a journey link, or "Journey not found or not published".
   * - BAD_USER_INPUT (field: `title` / `description`): over the length cap.
   * - CONFLICT (field: `url`): the URL resolved to a different Journey than expectedUrlJourneyId; refresh the preview and retry.
   * - BAD_USER_INPUT (field: the field): `null` on a field that cannot be null. An omitted field is left alone; a field documented as nullable takes `null`.
   */
  campaignRegionLanguageUpdate: CampaignRegionLanguageUpdate_campaignRegionLanguageUpdate;
}

export interface CampaignRegionLanguageUpdateVariables {
  id: string;
  input: CampaignRegionLanguageUpdateInput;
  expectedJourneyId?: string | null;
  expectedUrlJourneyId?: string | null;
}
