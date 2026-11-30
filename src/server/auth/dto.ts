import "server-only";
import type { AccountUser } from "../../lib/auth/schema";

export const userDto = (user: AccountUser): AccountUser => ({
  id: user.id, email: user.email, displayName: user.displayName, organization: user.organization,
});
