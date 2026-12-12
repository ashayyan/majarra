# T15-voice-calls: call your bot (P12-I4 spike)

**Owner:** Backend · **Date:** 2026-12-12 · **Verdict: GO in two steps. First a local "call" on the PC built from P12-B3's on-PC speech to text plus on-PC speech out. A cloud real-time voice model only as a separate, opt-in mode that says plainly the audio leaves the PC.**

P12-I4 asks for a voice call with your bot, on the PC or the phone, with Arabic.

## The two ways to do it

| | Local, on the PC | Cloud real-time voice model |
|---|---|---|
| What runs | Whisper through sherpa-onnx for speech to text (already picked in T12-voice), the bot's normal engine for the answer, a local text-to-speech voice for the reply | One speech-to-speech model over a WebSocket, for example OpenAI's GPT-Realtime-2 (with tool calls and a 128K context) |
| Audio leaves the PC | **No** | **Yes**, to the model provider |
| Arabic | Whisper handles Arabic; the Arabic word error rate is still being measured in T12-voice. Arabic speech out needs an Arabic local voice (Windows ships Arabic voices with the language pack; quality varies) | OpenAI's May 2026 post names no specific languages, so Arabic quality must be tested before promising it. Google's Gemini Live API is the other candidate; its language list was not read in this spike |
| Feel | Turn-taking: the person talks, pauses, hears the answer. Slower, about one to a few seconds per turn on a mid-range PC (to be measured) | Near-live, can be interrupted |
| Cost | Nothing beyond the engine's own tokens | GPT-Realtime-2: $32 per million audio input tokens and $64 per million audio output tokens (OpenAI, May 2026). Translation-only model: $0.034 a minute; streaming speech to text: $0.017 a minute |

## Rules for either way
1. A call is a chat. What the bot does during a call follows the same approvals: paying, typing a password, deleting outside the project and sending in the person's name still ask, **on screen**. A spoken "yes" never approves a payment or a password step.
2. Majarra's rule "voice audio never leaves the PC" stays the default. The cloud mode is a separate switch, off by default, whose label says the audio goes to the provider, and it uses the person's own key for that provider.
3. Audio is never written to disk or the log. Only the call's length and which mode ran are logged.
4. The phone part waits for the mobile companion (P12-P3); until then, a call is on the PC.

## Left open
- Arabic quality of the cloud real-time models, and local turn latency on a mid-range Windows PC, are not measured.
- Which local Arabic text-to-speech voice sounds good enough is not chosen.

## Sources
- OpenAI, "Advancing voice intelligence with new models in the API" (May 7, 2026), https://openai.com/index/advancing-voice-intelligence-with-new-models-in-the-api/
- Majarra spike T12-voice (local speech to text), docs/trials/T12-voice.md
