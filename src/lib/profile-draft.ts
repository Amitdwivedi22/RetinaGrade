export type ProfileValues = { displayName: string; email: string; organization: string };
export type ProfileField = keyof ProfileValues;
export type ProfileErrors = Partial<Record<ProfileField, string>>;
export const DEMO_PROFILE: Readonly<ProfileValues> = Object.freeze({ displayName: "Demo researcher", email: "researcher@example.com", organization: "Research workspace" });
export const PROFILE_UNAVAILABLE = "Profile saving is not connected. Your changes have not been saved.";
export type ProfileDraft = { values: ProfileValues; errors: ProfileErrors; feedback: string | null; resetOpen: boolean };
export type ProfileAction =
  | { type: "edit"; field: ProfileField; value: string }
  | { type: "blur"; field: ProfileField; emailHasTypeMismatch: boolean }
  | { type: "submit"; emailHasTypeMismatch: boolean }
  | { type: "request-reset" | "cancel-reset" | "confirm-reset" };

export function createProfileDraft(): ProfileDraft {
  return { values: { ...DEMO_PROFILE }, errors: {}, feedback: null, resetOpen: false };
}

export function profileIsDirty(values: ProfileValues): boolean {
  return (Object.keys(DEMO_PROFILE) as ProfileField[]).some((field) => values[field] !== DEMO_PROFILE[field]);
}

export function validateProfile(values: ProfileValues, emailHasTypeMismatch: boolean): ProfileErrors {
  const errors: ProfileErrors = {};
  if (!values.displayName.trim()) errors.displayName = "Enter a display name.";
  else if (values.displayName.length > 80) errors.displayName = "Use no more than 80 characters.";
  if (!values.email.trim()) errors.email = "Enter your email address.";
  else if (emailHasTypeMismatch) errors.email = "Enter a valid email address.";
  if (values.organization.length > 120) errors.organization = "Use no more than 120 characters.";
  return errors;
}

export function profileDraftReducer(state: ProfileDraft, action: ProfileAction): ProfileDraft {
  switch (action.type) {
    case "edit": return { ...state, values: { ...state.values, [action.field]: action.value }, errors: { ...state.errors, [action.field]: undefined }, feedback: null };
    case "blur": return { ...state, errors: { ...state.errors, [action.field]: validateProfile(state.values, action.emailHasTypeMismatch)[action.field] } };
    case "submit": {
      const errors = validateProfile(state.values, action.emailHasTypeMismatch);
      return { ...state, errors, feedback: Object.keys(errors).length ? null : PROFILE_UNAVAILABLE };
    }
    case "request-reset": return { ...state, resetOpen: profileIsDirty(state.values) };
    case "cancel-reset": return { ...state, resetOpen: false };
    case "confirm-reset": return state.resetOpen ? createProfileDraft() : state;
  }
}
