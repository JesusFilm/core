/* tslint:disable */
/* eslint-disable */
// @generated
// This file was automatically generated and should not be edited.

// ====================================================
// GraphQL mutation operation: JourneyTransferFromAnonymous
// ====================================================

export interface JourneyTransferFromAnonymous_journeyTransferFromAnonymous {
  __typename: "Journey";
  id: string;
}

export interface JourneyTransferFromAnonymous {
  journeyTransferFromAnonymous: JourneyTransferFromAnonymous_journeyTransferFromAnonymous;
}

export interface JourneyTransferFromAnonymousVariables {
  journeyId: string;
  guestToken?: string | null;
}
