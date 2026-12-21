import { IInteractivePhone } from "./interactive-phone";

/** Posts best effort: false when the phone throws, such as for content that cannot be cloned or a detached frame. */
export const postSafely = (phone: IInteractivePhone, message: string, content?: unknown): boolean => {
  try {
    phone.post(message, content);
    return true;
  } catch {
    return false;
  }
};
