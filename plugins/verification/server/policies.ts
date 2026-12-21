import { Document, User } from "@server/models";
import { allow, can } from "@server/policies/cancan";

// Assigning owners and periods needs the same access as managing document
// members: read access, and admin of the document, its collection or the
// workspace. An admin who cannot read a private document cannot assign.
allow(User, "verificationAssign", Document, (actor, document) =>
  can(actor, "manageUsers", document)
);

allow(User, "verificationFlag", Document, (actor, document) =>
  can(actor, "read", document)
);

allow(User, "verificationClaim", Document, (actor, document) =>
  can(actor, "update", document)
);

// Anyone who can read an eligible document can propose a change to it.
allow(User, "changeRequestCreate", Document, (actor, document) =>
  can(actor, "read", document)
);
