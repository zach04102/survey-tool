---
name: survey-writer
description: Write a survey for the UniteGPS survey tool (zach04102.github.io/survey-tool) as a JSON block to paste into New survey > "A survey I paste in". Use when asked to draft, create or turn notes into a survey for the survey tool.
---

# Writing surveys for the UniteGPS survey tool

The survey tool sends each recipient (usually a school district contact) a private link. Answers land in a Google Sheet, one column per question. The person pastes what you write into the admin side: **New survey > Start from: A survey I paste in**. It opens as a **Draft** in the builder with a live preview, so they review it before anyone sees it. Nothing you write goes live on its own.

## What to give back

1. One or two sentences on what you built, plus any assumptions you made.
2. **One** fenced ```json block holding the whole survey. Valid JSON only: double quotes, no comments, no trailing commas.
3. A line telling them to paste it into New survey > "A survey I paste in".

Ask a question first only if you can't tell who the survey is for or what it's trying to learn. Otherwise make sensible choices and say what they were.

## Survey shape

Only `title` and `sections` are required. Leave out anything you don't need; the tool fills in defaults.

```json
{
  "title": "Driver app pilot feedback",
  "heading": "How is the new driver app working?",
  "intro": "Thanks for piloting the driver app at **{organization}**. This takes about 3 minutes.",
  "orgLabel": "District",
  "deadline": "2027-01-29",
  "countdown": true,
  "countdownText": "left to answer",
  "submitLabel": "Send",
  "sections": [ ... ],
  "done": { ... },
  "emails": { ... }
}
```

For a customer check-in only, also add `"followHolds": true` (see the table).

| Key | Meaning |
| --- | --- |
| `title` | Survey name (admin side, browser tab). |
| `heading`, `intro` | Top of the page. `intro` supports `**bold**` and placeholders (see below). |
| `orgLabel` | What a recipient's organization is called; also the Sheet column. Usually `"District"`. |
| `deadline` | `YYYY-MM-DD` or omit. `countdown: true` shows "N days left to answer" (`countdownText`). |
| `submitLabel` | Submit button text. |
| `brand` | Wordmark at the top. Default `"yellow."`. Leave it. |
| `followHolds` | `true` makes the survey skip customers on hold: they get no invite, reminder or FYI from it. Set it **only for customer check-ins**. Leave it out of every other survey (sign-ups, feedback, anything a held customer should still get); leaving it out means holds are ignored. |

## Sections

```json
{ "title": "About the app", "progressLabel": "The app", "showIf": RULE, "fields": [ ... ] }
```

- Group 2–6 questions per section. Sections get a numbered badge by default.
- `progressLabel`: one or two words. Give it to every section if there are 3 or more, so a progress bar shows. Leave it out for a final "Anything else?" section.
- `showIf` (optional): the whole section only appears when the rule passes, like "Timing" only after a path is picked.

## Questions (`fields`)

Every question needs `id`, `type` and `label`.

```json
{ "id": "rating", "type": "radio", "label": "How is the app working for your drivers?", "short": "Rating", "required": true,
  "requiredMessage": "Please pick one.", "options": ["Great", "Okay", "Not well"] }
```

| Key | Meaning |
| --- | --- |
| `id` | Unique, lowercase letters, numbers, underscores (`lastDay` style is also fine). Used in rules and placeholders. |
| `type` | One of the types below. |
| `label` | The question as the respondent reads it. Plain, short, one question at a time. |
| `short` | **Set this on every input question.** 1–3 words; becomes the Sheet column, the summary label and the email label. Must be unique. |
| `hint` | Small help text under the question. |
| `required` | `true` for answers you can't act without. Keep most questions optional. |
| `requiredMessage` | Shown when it's missing: "Please add your role." |
| `maxLength` | Character limit for text types. 120 for names/roles, 1000–2000 for paragraphs. |
| `prefill` | `"name"`, `"email"` or `"organization"`: start with the recipient's details. Use on name and email questions. |
| `options` | Choices (choice types only). See below. |
| `showIf` | Only show this question when the rule passes. |

Types:

| type | Use for | options |
| --- | --- | --- |
| `text` | Short answer (name, role) | – |
| `email` | Email address (validated) | – |
| `tel` | Phone number | – |
| `date` | A date (stored as YYYY-MM-DD) | – |
| `textarea` | Longer answer | – |
| `checkboxes` | Pick any | `["A", "B"]` |
| `radio` | Pick one, short choices | `["A", "B"]` |
| `tiles` | Pick one of 2–4 big choices that steer the rest of the survey | objects, below |
| `months` | Pick a month (the page adds the year) | `["February", "March"]` |
| `rating` | A score from 1 to 5 (five buttons in a row) | – (always 1 to 5; don't write options) |
| `note` | Help text, no answer. `label` is the text | – |
| `link` | A button to a page (booking page, help article). `label` is the button text, `url` the address | – |

`tiles` options carry a short `value` (used in rules), a `label` (title), a one-sentence `description` and an `icon`:

```json
"options": [
  { "value": "self", "label": "Switch us over on a set date", "description": "We move you after hours at the end of your chosen week.", "icon": "calendar" },
  { "value": "session", "label": "A live session with our team", "description": "We switch you over during a call.", "icon": "video" }
]
```

Icons: `calendar`, `video`, `phone`, `mail`, `bus`, `users`, `clock`, `check`, `map`, `tablet`, `star`, `question`.

For `checkboxes`, `radio` and `months`, an option's value is its text, so rules compare against the exact text.

### Rating (1 to 5)

Use `rating` for "how happy are you?" style questions. It is always 1 to 5, so it takes no `options`. Three optional settings:

| Key | Meaning |
| --- | --- |
| `minLabel`, `maxLabel` | Words shown under the 1 and the 5, like `"Not happy"` and `"Very happy"`. |
| `lowAt` | A score at or below this counts as low. A whole number from 1 to 4; 3 if you leave it out. |

The answer reads "4 out of 5" in the summary, emails and placeholders, and is saved in the Sheet as the number 4, so the team can average the column. The Responses page shows the average and how many scores are low. When it's required and you don't set `requiredMessage`, the message is "Please pick a score."

Follow a rating with an optional paragraph asking why, shown once the rating is answered:

```json
{ "id": "score", "type": "rating", "label": "How happy are you with UniteGPS?", "short": "Score", "required": true,
  "requiredMessage": "Please pick a score.", "minLabel": "Not happy", "maxLabel": "Very happy", "lowAt": 3 },
{ "id": "why", "type": "textarea", "label": "What's the main reason for your score?", "short": "Why", "maxLength": 1000,
  "showIf": { "match": "all", "conds": [ { "field": "score", "op": "answered" } ] } }
```

Rules on a rating use `is`, `isNot`, `answered` or `empty`, and the `value` is `"1"` to `"5"` (the number 4 works too). To ask something only of unhappy people, use `"match": "any"` with one `is` condition per low score.

## Rules (`showIf`)

```json
"showIf": { "match": "all", "conds": [ { "field": "rating", "op": "is", "value": "Not well" } ] }
```

- `match`: `"all"` or `"any"`.
- `op`: `is`, `isNot` (radio, tiles, months, rating, text); `includes`, `notIncludes` (checkboxes); `startsWith` (e.g. month starts with "June"); `answered`, `empty` (no `value`).
- `field` must be the `id` of a question that comes **earlier** in the survey. `value` must match an option exactly: the tile `value`, or the choice text.
- Hidden answers are cleared when saved, so follow-ups ("What's not working?") are safe.

## Placeholders

These work in `heading`, `intro`, the finish screen and emails:

- `{organization}`, `{name}`, `{email}`: from the recipient list.
- `{deadline}`: shown like "April 1".
- `{questionId}`: that answer, readable. Tiles show their label, months get the year ("March 2027"), a rating reads "4 out of 5".

- `{owner}`, `{booking_link}`: the teammate who owns this customer, and their booking page. The team sets each customer's owner on the Recipients screen. Both are blank for a customer with no owner. In an invite or reminder, a customer who can't fill them in is skipped, so only use them when the team says customers have owners.

An answer wins over the recipient value with the same name, so a `name` question beats the list's name.

## Finish screen (`done`)

```json
"done": {
  "heading": "Thanks!",
  "text": { "default": "We got your feedback for {organization}.",
            "variants": [ { "when": RULE, "text": "Sorry it's been rough. We'll reach out this week." } ] },
  "showSummary": true,
  "summaryFields": ["rating", "issues"],
  "link": { "enabled": true, "label": "Book a call", "url": "https://...", "showIf": RULE },
  "footer": "To change anything later, open the same link from your email."
}
```

A button's `url` (the finish-screen `link`, or a `link` question) can be `"{booking_link}"`. The button is hidden for a customer whose owner has no booking link.

`text` can be a plain string. With `variants`, the first one whose rule passes is shown, otherwise `default`. Leave `summaryFields` empty to list every answer.

## Emails

```json
"emails": {
  "confirmation": {
    "enabled": true, "toField": "email",
    "subject": "Thanks for your feedback, {organization}",
    "body": { "default": "Hi {name},\n\nThanks for ...\n\nThanks,\nThe UniteGPS team", "variants": [] },
    "includeSummary": true, "fromName": "UniteGPS", "replyTo": "support@unitegps.com"
  },
  "notification": { "enabled": true, "to": "zach@unitegps.com", "subject": "Feedback: {organization} ({rating})" },
  "lowScore": { "enabled": true, "to": "zach@unitegps.com" },
  "invite": { "subject": "A quick question for {organization}", "body": "Hi {name},\n\nCould you answer a few quick questions? It takes about 3 minutes:\n{link}\n\nThanks,\n{sender}" },
  "reminder": { "subject": "Reminder: a quick question for {organization}", "body": "Hi {name},\n\nJust a reminder to answer these few questions:\n{link}\n\nThanks,\n{sender}" }
}
```

- `confirmation` goes to the respondent; `toField` is the id of an email question. Bodies are plain text with `\n` line breaks.
- `notification` goes to the team and automatically lists every answer plus a link to the Sheet.
- `lowScore` only matters when the survey has a `rating`. When someone gives a low score, the customer's owner gets an email with every answer. `to` is who gets it when the customer has no owner (after that, the `notification` address). Leave it out and it is on.
- `invite` and `reminder` (both optional) are the emails the team sends from the Recipients screen. Each is `{ "subject", "body" }`, plain text. The body **must** contain `{link}`, which becomes that person's private link. They can also use `{name}`, `{organization}`, `{deadline}`, `{title}` (the survey title), `{sender}` (the From name picked when sending), and `{owner}` and `{booking_link}` (see Placeholders). The reminder only goes to people who were invited and haven't answered. Leave them out and the team writes them in the builder.
- `design` (optional) sends `invite` and `reminder` with the UniteGPS design (logo, buttons, sign-off) plus a plain-text copy: `"design": { "style": "unitegps", "bookingLabel": "Book a 15-minute call" }`. Use it for **UniteGPS check-ins only, never for yellow. surveys**; leave it out for plain text. You still write plain text in `body`. `{link}`, `{booking_link}` and the final `{owner}` must each be **on a line of their own**: they become the score buttons, the booking button and the sign-off. The score buttons come from the first `rating` with no `showIf` on it or its section; with no such rating, `{link}` becomes one button. Optional labels: `bookingLabel` ("Book a call" if left out) and `linkLabel` for that one button ("Open the survey" if left out). `"unitegps"` is the only style.
- UniteGPS email voice: short sentences, plain words, "Thanks," sign-off. No marketing tone.

## Good surveys for district contacts

- Respect their time: 3–10 questions, and say roughly how long it takes in the intro.
- Put name and email first, prefilled and required, unless the survey is about something else entirely and the recipient list already identifies them.
- Ask one thing per question. Prefer choices over open text; add one optional "Anything else?" paragraph at the end.
- Use show/hide rules for follow-ups instead of "If you answered X…" wording.
- Use their language: "district", "routes", "drivers", "transportation director". Product names: Crosswalk (current), yellow. (the new version, always lowercase with the period).
- `short` labels read well as Sheet column headers: "Rating", "Issues", "Best time".

## Before you reply, check

- Every `id` is unique; every input question has a unique `short`.
- Every rule points at an earlier question, and every rule `value` is one of that question's options.
- Choice questions have `options`; tiles have 2–4 options with `value`, `label`, `description`. A `rating` has no `options`, and its `lowAt` (if set) is 1, 2, 3 or 4.
- If you wrote `invite` or `reminder` emails, each body has `{link}`.
- `design` is there only if this is a UniteGPS check-in, and then `{link}`, `{booking_link}` and the final `{owner}` are each on their own line.
- Placeholders in text refer to real question ids or `organization`/`name`/`email`/`deadline`/`owner`/`booking_link`.
- `followHolds` is there only if this is a customer check-in, and then it is exactly `true`.
- The JSON parses: quotes, commas, brackets.
