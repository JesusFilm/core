/* tslint:disable */
/* eslint-disable */
// @generated
// This file was automatically generated and should not be edited.

// ====================================================
// GraphQL subscription operation: AdminJourneyUpdateSubscription
// ====================================================

export interface AdminJourneyUpdateSubscription_adminJourneyUpdate {
  __typename: "AdminJourneyUpdate";
  revision: string;
  currentRevision: string;
  focusStepId: string | null;
  agentActive: boolean;
}

export interface AdminJourneyUpdateSubscription {
  adminJourneyUpdate: AdminJourneyUpdateSubscription_adminJourneyUpdate;
}

export interface AdminJourneyUpdateSubscriptionVariables {
  journeyId: string;
}
