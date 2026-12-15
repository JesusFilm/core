/* tslint:disable */
/* eslint-disable */
// @generated
// This file was automatically generated and should not be edited.

// ====================================================
// GraphQL query operation: AdminJourneyUpdate
// ====================================================

export interface AdminJourneyUpdate_adminJourneyUpdate {
  __typename: "AdminJourneyUpdate";
  revision: string;
  currentRevision: string;
  focusStepId: string | null;
  agentActive: boolean;
}

export interface AdminJourneyUpdate {
  adminJourneyUpdate: AdminJourneyUpdate_adminJourneyUpdate;
}

export interface AdminJourneyUpdateVariables {
  journeyId: string;
}
