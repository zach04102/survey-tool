/*
 * A survey is plain data (no code), so it can be stored in the Sheet and edited in the builder.
 */

export type Answers = Record<string, string | string[]>;

export type CondOp = 'is' | 'isNot' | 'includes' | 'notIncludes' | 'startsWith' | 'answered' | 'empty';
export interface Cond { field: string; op: CondOp; value?: string }
/** Show something only when the conditions pass. No conditions = always. */
export interface Rule { match: 'all' | 'any'; conds: Cond[] }

/** Text that can change with the answers: the first variant whose rule passes, else the default. */
export interface Variants { default: string; variants: Array<{ when: Rule; text: string }> }

export type FieldType =
  | 'text' | 'email' | 'tel' | 'date' | 'textarea'
  | 'checkboxes' | 'radio' | 'tiles' | 'months' | 'rating'
  | 'note' | 'link';

export interface Option {
  /** Stored value. For checkboxes, multiple choice and months it's the same as the label. */
  value: string;
  label: string;
  /** Choice tiles only. */
  description?: string;
  icon?: string;
  /** A shorter name for admin screens (Responses page, hover cards), e.g. "Live session". */
  short?: string;
}

export interface Field {
  id: string;
  type: FieldType;
  /** Question text. For help text, the text itself. For link buttons, the button text. */
  label: string;
  /** Short name for the Sheet column, summary and emails. Defaults to the label. */
  short?: string;
  hint?: string;
  required?: boolean;
  requiredMessage?: string;
  maxLength?: number;
  /** Start with the recipient's name, email or organization. */
  prefill?: '' | 'name' | 'email' | 'organization';
  options?: Option[];
  /** Link buttons only. */
  url?: string;
  /** Rating only (always 1 to 5; the answer is "1" to "5"): words under the 1 and the 5. */
  minLabel?: string;
  maxLabel?: string;
  /** Rating only: a score at or below this is low. 1 to 4; 3 when left out. */
  lowAt?: number;
  showIf?: Rule;
}

export interface Section {
  id: string;
  title: string;
  numbered?: boolean;
  /** Label in the progress bar. Leave empty to keep the section out of it. */
  progressLabel?: string;
  showIf?: Rule;
  fields: Field[];
}

export interface EmailSettings {
  confirmation: {
    enabled: boolean;
    /** Field holding the respondent's email. */
    toField: string;
    subject: string;
    body: Variants;
    includeSummary: boolean;
    fromName: string;
    replyTo: string;
  };
  notification: {
    enabled: boolean;
    /** Comma-separated addresses. */
    to: string;
    subject: string;
  };
  /** Sent from Recipients > Send invites. {link}, {name}, {organization}, {deadline}, {title}, {sender}, {owner} and {booking_link} are filled in. */
  invite?: OutreachEmail;
  /** How invites and reminders look. Missing = plain text. */
  design?: { style: 'unitegps'; linkLabel?: string; bookingLabel?: string };
  /** Sent from Recipients > Send reminders, to people who were invited and haven't answered. */
  reminder?: OutreachEmail;
  /**
   * Emails the customer's owner when a submitted rating is low. Missing means on. `to` is who gets it when the
   * customer has no usable owner; after that it falls back to the "To your team" address.
   */
  lowScore?: { enabled: boolean; to: string };
  /** Goes to each CC on a recipient row when their invite is sent. No link. {cc_name}, {name}, {organization}, {deadline}, {title}, {sender}. */
  fyi?: OutreachEmail;
}

export interface OutreachEmail { subject: string; body: string }

export interface Survey {
  /** Stable id (letters, numbers, dashes). Set once when the survey is created. */
  id: string;
  /**
   * What the Responses page and Recipients hover card show for each answer: field ids, or { label, fields } to
   * join several into one line. Leave out to show every question. The Sheet always has everything.
   */
  responseView?: Array<string | { label: string; fields: string[] }>;
  title: string;
  /**
   * true = this survey follows the hold list: customers on hold are skipped by its sends and left out of its
   * links ("Skip customers on hold" in the builder; turn it on for check-ins). Missing or false = holds are
   * ignored. Never sent to the public survey page.
   */
  followHolds?: boolean;
  status: 'draft' | 'open' | 'closed';
  /** Wordmark at the top; the last character is drawn in the accent color. */
  brand: string;
  heading: string;
  /** Intro paragraph. **bold**, {organization}, {name}, {deadline} and {fieldId} are filled in. */
  intro: string;
  /** What a recipient's organization is called, e.g. "District". */
  orgLabel: string;
  /** YYYY-MM-DD, or empty. */
  deadline: string;
  countdown: boolean;
  countdownText: string;
  submitLabel: string;
  resubmitNotice: string;
  sections: Section[];
  done: {
    heading: string;
    text: Variants;
    showSummary: boolean;
    /** Field ids for the summary; empty = every answered field. */
    summaryFields: string[];
    link: { enabled: boolean; label: string; url: string; showIf?: Rule };
    footer: string;
  };
  /** Only sent to the admin side, never to respondents. */
  emails?: EmailSettings;
  messages: {
    closed: { heading: string; text: string };
    invalid: { heading: string; text: string };
  };
}

export interface Recipient {
  name: string; email: string; organization: string;
  /** The customer's owner, for {owner} and {booking_link}. Sent to the page only when the survey uses one of them; never their email. */
  owner?: string; bookingLink?: string;
}

/** What the script sends for one link (?api=load&d=<token>). */
export interface Boot {
  view: 'form' | 'closed' | 'invalid';
  token: string;
  survey: Survey | null;
  recipient: Recipient | null;
  existing: Answers | null;
}

export interface SubmitResult { ok: boolean; error?: string }
