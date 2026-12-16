import type { Source } from "../types.js";
import { jobanni } from "./jobanni.js";
import { linkedinEmail } from "./linkedinEmail.js";

/** Registered sources. Add new ones here (email: `emailSource(spec)`; push: `inboxSource(id, parse)`; web/API: implement `Source`). */
export function allSources(): Source[] {
  return [linkedinEmail(), jobanni()];
}
