# T14-x-tagging: tag the bot on X (P12-I3 spike)

**Owner:** Backend · **Date:** 2026-12-12 · **Verdict: GO, small and opt-in. The X API's pay-per-use prices make this cheap for one person; replies always wait for the person's Send.**

P12-I3 asks that a person can tag their bot on X and have it answer, with an API cost check first.

## X API prices (pay-per-use, read on docs.x.com on 2026-12-12)

| Action | Price |
|---|---|
| Read a post | $0.005 per post returned |
| Read a user | $0.010 per user returned |
| Your own mentions (`GET /2/users/{id}/mentions`), an "owned read" | $0.001 per post returned |
| Create a post | $0.015 per request |
| Create a post with a link | $0.200 per request |
| Create a post when "summoned" | $0.010 per request |

Pay-per-use plans are capped at 3 million post reads a month; more needs an Enterprise plan. X says prices can change.

## Cost for one person
Checking mentions every 5 minutes costs nothing when there are none and $0.001 per mention found. A person who gets 20 mentions a day and lets the bot answer 5 of them pays about $0.02 + $0.05 = **about $0.07 a day, about $2 a month**. Links in replies are the expensive part ($0.20 each), so the bot drafts replies without links unless the person adds one.

## How it would work
1. The person connects **their own** X developer app (their key, their bill) in Connections. Majarra does not run a shared X app: a shared key would make Majarra pay for everyone and post from one place.
2. A routine (P12-S6 events, or a 5-minute check) reads the person's mentions with the owned-read endpoint, only since the last one seen.
3. Each mention that tags the bot's chosen word (for example "@yourname majarra ...") becomes a new chat's first message, marked as **outside text**: the post's words are someone else's and taint the chat.
4. The bot drafts a reply. **The reply is a public post, so it always waits for the person's Send**, whatever the bot's access level, and Always allow is never offered for it.
5. The X key is kept in the vault like any secret and never reaches the renderer or the engine.

## Left open
- Whether "summoned" pricing applies to replies made through a person's own app was not confirmed.
- The integration test with a stubbed X API comes with the build, after P12-I1 (Slack) sets the shared shape for "a message from outside starts a chat".

## Sources
- X API pricing, https://docs.x.com/x-api/getting-started/pricing
