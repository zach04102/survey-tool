Here's a short pilot feedback survey for the driver app. I assumed a late-January deadline and that Troup and Union Hill are the recipients.

```json
{
  "title": "Driver app pilot feedback",
  "heading": "How is the new driver app working?",
  "intro": "Thanks for piloting the driver app at **{organization}**. This takes about 3 minutes. Please answer by {deadline}.",
  "orgLabel": "District",
  "deadline": "2027-01-29",
  "countdown": true,
  "countdownText": "left to answer",
  "submitLabel": "Send feedback",
  "sections": [
    {
      "title": "About you",
      "progressLabel": "You",
      "fields": [
        { "id": "name", "type": "text", "label": "Your name", "short": "Name", "required": true, "requiredMessage": "Please add your name.", "maxLength": 120, "prefill": "name" },
        { "id": "email", "type": "email", "label": "Email", "short": "Email", "required": true, "requiredMessage": "Please add your email.", "maxLength": 200, "prefill": "email" }
      ]
    },
    {
      "title": "The app",
      "progressLabel": "The app",
      "fields": [
        { "id": "drivers", "type": "radio", "label": "How many of your drivers are using it?", "short": "Drivers using", "options": ["All of them", "Most", "A few", "None yet"] },
        { "id": "rating", "type": "tiles", "label": "Overall, how is it going?", "short": "Rating", "required": true, "requiredMessage": "Please pick one.",
          "options": [
            { "value": "good", "label": "Going well", "description": "Drivers are using it and it does the job.", "icon": "check" },
            { "value": "mixed", "label": "Some bumps", "description": "It works, but a few things get in the way.", "icon": "question" },
            { "value": "bad", "label": "Not working for us", "description": "Drivers are struggling or avoiding it.", "icon": "bus" }
          ] },
        { "id": "issues", "type": "checkboxes", "label": "What gets in the way?", "short": "Issues",
          "showIf": { "match": "any", "conds": [ { "field": "rating", "op": "is", "value": "mixed" }, { "field": "rating", "op": "is", "value": "bad" } ] },
          "options": ["Logging in", "Navigation directions", "Stop Check / scanning", "Battery or tablet problems", "Cell signal", "Other"] },
        { "id": "details", "type": "textarea", "label": "Tell us more about what's not working", "short": "Details", "maxLength": 1500,
          "showIf": { "match": "all", "conds": [ { "field": "rating", "op": "is", "value": "bad" } ] } }
      ]
    },
    {
      "title": "Anything else?",
      "numbered": false,
      "fields": [
        { "id": "notes", "type": "textarea", "label": "Anything else we should know?", "short": "Notes", "maxLength": 2000 }
      ]
    }
  ],
  "done": {
    "heading": "Thanks!",
    "text": { "default": "We got your feedback for {organization}.",
      "variants": [ { "when": { "match": "all", "conds": [ { "field": "rating", "op": "is", "value": "bad" } ] },
        "text": "Sorry the app isn't working well for {organization}. We'll reach out this week to sort it out." } ] },
    "showSummary": true,
    "summaryFields": ["rating", "drivers", "issues"],
    "footer": "To change anything later, open the same link from your email."
  },
  "emails": {
    "confirmation": { "enabled": true, "toField": "email", "subject": "Thanks for your driver app feedback",
      "body": { "default": "Hi {name},\n\nThanks for the feedback on the driver app. We read every response and will follow up if we have questions.\n\nThanks,\nThe UniteGPS team", "variants": [] },
      "includeSummary": true, "fromName": "UniteGPS", "replyTo": "support@unitegps.com" },
    "notification": { "enabled": true, "to": "zach@unitegps.com", "subject": "Driver app feedback: {organization} ({rating})" }
  }
}
```

Paste it into New survey > "A survey I paste in".
