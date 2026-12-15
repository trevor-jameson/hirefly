import type { Source } from "../types.js";
import { linkedinEmail } from "./linkedinEmail.js";

/** Registered sources. Add new ones here (email: `emailSource(spec)`; web/API: implement `Source`). */
export function allSources(): Source[] {
  return [linkedinEmail()];
}
