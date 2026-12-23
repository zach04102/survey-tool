Here's a customer check-in: one score, why, and one thing to do better. Paste the block below into **New survey > Paste a survey from Claude**.

Before sending, add your team to the **Owners** tab in the Sheet (name, email, booking link) and pick an owner for each customer on the Recipients screen. The emails sign off with `{owner}` and link to `{booking_link}`, so a customer with no owner, or an owner with no booking link, is skipped until that's filled in.

`"followHolds": true` is the "Skip customers on hold" setting. It belongs on check-ins only: with it, a customer on hold gets no invite, reminder or FYI from this survey.

`"design"` sends the invite and reminder with the UniteGPS design: logo, five score buttons, a booking button and a sign-off. Take that line out for plain-text emails.

```json
{
  "title": "Customer check-in",
  "followHolds": true,
  "brand": "UniteGPS",
  "heading": "How are we doing?",
  "intro": "Hi {name}, this takes less than a minute. Your answers help us support **{organization}** better.",
  "orgLabel": "District",
  "submitLabel": "Send",
  "sections": [
    { "title": "Your check-in", "numbered": false, "fields": [
      { "id": "score", "type": "rating", "label": "How happy are you with UniteGPS?", "short": "Score", "required": true, "requiredMessage": "Please pick a score.", "minLabel": "Not happy", "maxLabel": "Very happy", "lowAt": 3 },
      { "id": "why", "type": "textarea", "label": "What's the main reason for your score?", "short": "Why", "maxLength": 1000, "showIf": { "match": "all", "conds": [ { "field": "score", "op": "answered" } ] } },
      { "id": "improve", "type": "textarea", "label": "What's one thing we could do better?", "short": "Do better", "maxLength": 1000 }
    ] }
  ],
  "done": {
    "heading": "Thank you",
    "text": { "default": "Thanks for letting us know how things are going at {organization}. If you'd like to talk, book a 15-minute call below.", "variants": [] },
    "showSummary": false,
    "link": { "enabled": true, "label": "Book a 15-minute call", "url": "{booking_link}" },
    "footer": "To change your answers, open the same link from your email."
  },
  "emails": {
    "confirmation": { "enabled": false },
    "notification": { "enabled": true, "to": "zach@unitegps.com", "subject": "Check-in: {organization} ({score})" },
    "lowScore": { "enabled": true, "to": "zach@unitegps.com" },
    "design": { "style": "unitegps", "bookingLabel": "Book a 15-minute call" },
    "invite": { "subject": "Checking in with {organization}", "body": "Hi {name},\n\nI'd like to check in and see how things are going at {organization}.\n\nCould you answer a few quick questions? It takes less than a minute:\n{link}\n\nYou can also book a 15-minute call with me:\n{booking_link}\n\nOr just reply to this email.\n\nThanks,\n{owner}" },
    "reminder": { "subject": "Checking in with {organization}", "body": "Hi {name},\n\nI wanted to follow up on my last email. Could you take a minute to tell us how things are going?\n{link}\n\nIf it's easier to talk, book a 15-minute call with me:\n{booking_link}\n\nThanks,\n{owner}" }
  }
}
```
