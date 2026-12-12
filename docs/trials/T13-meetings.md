# T13-meetings: a bot that joins Meet, Zoom or Teams from a link (P12-J1 spike)

**Owner:** Backend · **Date:** 2026-12-12 · **Verdict: GO for Google Meet first through the Meet Media API; Zoom second behind Zoom's app review; Teams last (needs a Windows Server media host). No recording anywhere until the person confirms everyone was told.**

P12-J1 asks for a bot that joins a meeting from a link, says who it is, and records only where the person confirms everyone was told. J2 (answering in the meeting chat), J3 (summary and follow-through) and J4 (decisions across meetings) build on it.

## What each platform requires (read on 2026-12-12)

| | Google Meet | Zoom | Microsoft Teams |
|---|---|---|---|
| How a bot gets audio | Meet Media API: real-time audio, video and participant data over WebRTC | Meeting SDK bot (Linux SDK), joins as a participant | Graph communications (calling) API, "application-hosted media" with the Real-time Media Library |
| Who has to say yes | Someone in the call who may consent for the meeting. Workspace meetings: a member of the organization that owns the meeting. Gmail meetings: the person who started it must be present | The host, through a recording-permission popup that can't be dismissed until they choose; or the host authorizes the app once through Zoom OAuth | The tenant's admin consents to the Graph calling permissions for the app |
| Admin and app setup | The Workspace admin setting must be on, and the host allows the app in Calendar settings | Each SDK key passes Zoom's app review (about 2 to 3 weeks); unreviewed keys only join meetings in the developer's own account | A Teams bot with `supportsCalling`, Graph permissions with admin consent, a webhook for call events |
| How people are told | Host, co-hosts and same-organization participants see a dialog; anyone can stop it during the call | Once recording is allowed, Zoom's fixed disclaimer: a popup to everyone, a spoken "This meeting is being recorded", and a red Recording mark. It can't be changed or skipped, even for transcription only | Teams' own recording notice where the bot sets recording status; compliance recording is a separate admin policy |
| Blocked cases | Underage accounts present, or encrypted or watermarked meetings | Hosts on the web client can't finish the consent popup today | A participant added to a call without the bot's group-call permission drops the bot |
| Where it runs | Any host that speaks WebRTC | Linux SDK bot | Windows Server (or Windows Server guest in Azure), .NET media library |

## What this means for Majarra

1. **It runs in the cloud tier, not on the person's PC.** A meeting bot has to stay connected for the whole call, keep a public webhook (Teams) and hold platform keys that can't ship in a desktop installer. It waits for P12-C1 (one cloud computer per account).
2. **Majarra never records quietly.** The bot joins with a name that says what it is ("Majarra notes for <person>") and posts one line in the chat saying so (that line is a send under P12-J2's rules). The platform's own notice (Meet's dialog, Zoom's disclaimer, Teams' notice) still shows; Majarra never tries to hide or shorten it.
3. **Recording waits for the person's confirmation**, asked in the app before joining: "Did you tell everyone in this meeting that Majarra will take notes?" No yes, no audio kept: the bot can still join to post the agenda or answer in chat, without listening.
4. **Audio is not kept.** The bot turns audio into text as it goes and drops the audio; the transcript is treated as outside text (untrusted) and taints the chat, like any meeting content.
5. **Order:** Meet first (no per-key review, consent built in, runs anywhere), then Zoom once its app review passes, then Teams (needs a Windows Server media host and tenant admin consent, so it fits team accounts in P12-T0).
6. **Bought rather than built is an option.** Services such as Recall.ai already run bots for all three platforms and handle Zoom's review and consent flows. They are paid per hour of meeting and would see the audio, so they need the person's yes in the same way and a line in the privacy notice. Decide when P12-C1 is built.

## Left open
- Meet Media API availability for consumer accounts and its stream limits on large meetings were not measured.
- Teams' exact recording-status call and its notice were not read on Microsoft's recording pages in this spike.
- No code was written; J2 to J4 stay todo.

## Sources
- Google: Meet Media API overview, https://developers.google.com/meet/media-api/guides/overview
- Zoom bot requirements as summarized by Recall.ai, https://docs.recall.ai/docs/zoom-bot-requirements
- Microsoft: calls and online meetings bots, https://learn.microsoft.com/en-gb/microsoftteams/platform/bots/calls-and-meetings/calls-meetings-bots-overview
