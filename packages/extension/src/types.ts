export type Ats = "greenhouse" | "lever" | "ashby" | "other";

export type FieldKey =
  | "firstName" | "lastName" | "fullName" | "preferredName"
  | "email" | "phone"
  | "linkedin" | "github" | "website"
  | "currentCompany" | "currentTitle" | "location" | "country"
  | "officeLocation" // which of the posting's offices you're applying to: picked from the NYC/DC variant
  | "resume" | "coverLetter"
  | "workAuth" | "sponsorship" | "relocate" | "commute" | "startDate" | "salary" | "howHeard"
  | "eeoGender" | "eeoRace" | "eeoHispanic" | "eeoVeteran" | "eeoDisability"
  | "school" | "degree" | "discipline" | "yearsExperience" | "earlyStage"
  | "question" // free text → drafted by the answer engine
  | "unknown"; // something we can't classify: user fills it

/** Desired pay: `range` for free-text fields ("180000 - 220000"), `single` for number-only ones. */
export type Comp = { range: string; single: number };

export type ControlKind = "text" | "textarea" | "select" | "radio" | "checkbox" | "file" | "combobox";

export interface ScannedField {
  id: string; // data-cjs-id we stamp on the element (radio groups: stamped on each radio)
  key: FieldKey;
  kind: ControlKind;
  label: string;
  required: boolean;
  maxLength?: number;
  options?: string[];
  filled: boolean;
}

export interface JobMeta {
  ats: Ats;
  url: string;
  company: string;
  title: string;
  location: string | null;
  jdText: string | null;
  comp?: string | null;
}

export type EeoAnswer = string | string[] | null;

/** Profile as served by GET /profile (variant already merged in). */
export interface FlatProfile {
  name: { first: string; last: string; preferred: string | null; middleInitial: string | null };
  email: string;
  phone: string;
  links: { linkedin: string | null; github: string | null; website: string | null };
  currentCompany: string | null;
  currentTitle: string | null;
  yearsExperience: number | null;
  earlyStageExperience: boolean | null;
  education: { school: string; degree: string; field: string; year: string } | null;
  workAuth: { authorizedUS: boolean | null; requiresSponsorship: boolean | null };
  compExpectation: { nyc: Comp | null; dc: Comp | null };
  /** Each answer is one string or a priority-ordered list of acceptable option texts. */
  eeo: { gender: EeoAnswer; race: EeoAnswer; hispanicLatino: EeoAnswer; veteran: EeoAnswer; disability: EeoAnswer };
  howDidYouHear: string | null;
  location: string;
  resumeFile: string;
  willingToRelocate: boolean | null;
  relocationNote: string | null;
  startDate: string | null;
}

export interface FillReport {
  filled: { id: string; key: FieldKey; label: string }[];
  skipped: { id: string; key: FieldKey; label: string; reason: string }[];
}

// ---- messages ----
export type ContentRequest =
  | { type: "scan" }
  | { type: "fill"; profile: FlatProfile; variant: "nyc" | "dc"; resume?: { name: string; mime: string; base64: string } }
  | { type: "setText"; id: string; text: string }
  | { type: "highlight"; id: string };

export type BackgroundRequest =
  | { type: "api"; method: "GET" | "POST"; path: string; body?: unknown }
  | { type: "resume"; variant: "nyc" | "dc" }
  | { type: "jobMeta"; url: string; fallback: Partial<JobMeta> }
  | { type: "submitted"; meta: JobMeta };

export interface ScanResult {
  url: string;
  fields: ScannedField[];
  pageMeta: Partial<JobMeta>;
}
