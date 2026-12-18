import { Document, User } from "@server/models";
import { allow, can } from "@server/policies/cancan";
import { and, isTeamAdmin, or } from "@server/policies/utils";

allow(User, "verificationAssign", Document, (actor, document) =>
  or(
    //
    can(actor, "manageUsers", document),
    and(!document?.collection?.isPersonal, isTeamAdmin(actor, document))
  )
);

allow(User, "verificationFlag", Document, (actor, document) =>
  can(actor, "read", document)
);

allow(User, "verificationClaim", Document, (actor, document) =>
  can(actor, "update", document)
);
