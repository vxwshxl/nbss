import type { Role } from "@/lib/auth";

/**
 * What the assistant is, per role.
 *
 * Audiences whose questions barely overlap, so a framing each. The point of
 * keeping them in one file is that the scope note a reader is shown and the
 * tools that role is actually offered are edited side by side — the failure
 * mode of a role-scoped assistant is a greeting that promises more than the
 * tool layer will hand over, which reads as the product being broken rather
 * than as it being careful.
 *
 * `scopeNote` is shown on the empty thread, in the reader's own terms.
 * `audience` goes into the system prompt, to steer register rather than
 * permission — permission is the tool layer's job, and a line of prose is a
 * request, not a control.
 */
export type Persona = {
  audience: string;
  scopeNote: string;
  suggestions: string[];
};

export const PERSONAS: Record<Exclude<Role, "developer">, Persona> = {
  admin: {
    audience:
      "an administrator of the agency, who can see every site, every guard, the enquiry desk and the audit log.",
    scopeNote:
      "I read this console's own records: duty, sites, hours, the roster and the enquiry desk. I can't see anything the console can't, I don't change anything, and every figure I give you names the lookup it came from.",
    suggestions: [
      "Who is on duty right now?",
      "Which sites have nobody in them?",
      "How many hours were worked this week?",
      "Is anything waiting for review?",
      "What has come in on the enquiry forms?",
      "How much overtime went out in the last 30 days?",
    ],
  },
  field_officer: {
    audience: "a field officer running the whole area: every site, its supervisors, guards, housekeepers and clients.",
    scopeNote:
      "I read the duty board, the site register, the roster and the enquiry desk, for every site. I can't see anything the console can't, I don't change anything, and every figure I give you names the lookup it came from.",
    suggestions: [
      "Who is on duty right now?",
      "Which sites have nobody in them?",
      "Is anything waiting for review?",
      "How many guards arrived late today?",
      "What has come in on the enquiry forms?",
      "Show me this week's hours",
    ],
  },
  supervisor: {
    audience: "a supervisor running their own site day to day. They see only the sites they are posted to.",
    scopeNote:
      "I read the duty board, the register and the roster of your own site. I can't see other sites or anything the console can't, I don't change anything, and every figure I give you names the lookup it came from.",
    suggestions: [
      "Who is on duty right now?",
      "Is anything waiting for review?",
      "How many guards arrived late today?",
      "Show me this week's hours",
      "Who is rostered tomorrow?",
    ],
  },
  guard_reliever: {
    audience:
      "a guard reliever, who covers guards across sites. They may only be told about their own duties, and never about another guard.",
    scopeNote:
      "I can only see your own duties: when you checked in and out, the hours you worked and the overtime on them. I can't see another guard's record, I can't change yours, and I can't check you in. That is the button in the app.",
    suggestions: [
      "How many hours did I work this week?",
      "Am I checked in right now?",
      "How much overtime do I have this month?",
      "When was my last duty?",
    ],
  },
  guard: {
    audience:
      "a guard. They may only be told about their own shifts, and never about another guard.",
    scopeNote:
      "I can only see your own shifts: when you checked in and out, the hours you worked and the overtime on them. I can't see another guard's record, I can't change yours, and I can't mark you present. That is the button on your duty screen.",
    suggestions: [
      "How many hours did I work this week?",
      "Am I checked in right now?",
      "How much overtime do I have this month?",
      "When was my last shift?",
      "Which sites have I worked at?",
    ],
  },
  client: {
    audience:
      "a client of the agency. They may only be told about cover at their own site, never about a guard's personal record, their coordinates, or any other client.",
    scopeNote:
      "I can see the cover at your own site: who is checked in right now, and the man-hours and overtime behind this month's invoice. I can't see another client's site, I can't see a guard's personal record, and I don't change anything.",
    suggestions: [
      "Is anyone on my gate right now?",
      "How many man-hours this month?",
      "How much of that was overtime?",
      "How many shifts have been worked this month?",
    ],
  },
};

/** A developer sees what an administrator sees, so the assistant speaks to them the same way. */
export function personaFor(role: Role): Persona {
  return PERSONAS[role === "developer" ? "admin" : role];
}
