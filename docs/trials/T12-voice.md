# T12-voice: speech to text on the PC (P12-B3 spike)

**Owner:** Backend · **Date:** 2026-12-12 · **Verdict: GO for local Whisper, with the Arabic word error rate (WER) still to be measured on Windows**

P12-B3 asks for hold-to-talk in the ask bar and the composer, with speech turned into text **on the PC**. The text shows before anything is sent, and voice notes are handled like typed messages. Two hard rules come from PLAN.md and the task: audio never leaves the PC, and a transcript never sends itself.

## Options

| Option | Licence | Runs offline | Arabic | Fit with Majarra |
|---|---|---|---|---|
| Windows dictation (`Windows.Media.SpeechRecognition`, WinRT) | part of Windows | **No** for free dictation: it uses Microsoft's online speech service and needs the "Online speech recognition" privacy switch | Yes, with the language installed | Breaks "audio never leaves the PC". **Rejected** |
| Windows SAPI desktop recognizer (`System.Speech`) | part of Windows | Yes | No Arabic recognizer ships with Windows | Fails the Arabic need. **Rejected** |
| whisper.cpp (ggml Whisper) | MIT (code); OpenAI Whisper weights MIT | Yes | Yes, multilingual model | Strong, but needs a native binary built and shipped per platform |
| sherpa-onnx (Node addon `sherpa-onnx-node`, Whisper ONNX models) | Apache-2.0 (code); Whisper weights MIT | Yes | Yes, same Whisper models | Prebuilt Node addon for Windows x64, loads in Electron's main process, no separate binary to manage. **Recommended** |
| Vosk (Kaldi) | Apache-2.0 | Yes | An Arabic model exists | Lighter, but Whisper is generally more accurate on Arabic. Kept as the fallback |
| transformers.js Whisper in the renderer | Apache-2.0 | Yes, after the model download | Yes | Would run the model inside the sandboxed renderer and needs a fetch exception for the model. **Rejected** for the security model |

## Recommendation
- Use the **Whisper** family through **sherpa-onnx** in main, behind a `Transcriber` interface so whisper.cpp or Vosk can replace it without touching the UI.
- The model is **not** bundled with the installer. The person turns on voice in Settings, and the app asks once before downloading the model (size shown, about 75 MB for `tiny` up to about 470 MB for `small`). The model file is checked against a pinned SHA-256 before use. Without a model, the mic button stays hidden.
- Default model: `small` for Arabic quality. `base` is offered for slower PCs. The person can change it in Settings.

## Rules the code will enforce (the unit tests in P12-B3)
1. Audio is captured in the renderer with `getUserMedia` only while the button is held. Main grants microphone permission only to Majarra's own two windows, only when voice is on, and only for audio.
2. PCM goes to main over IPC and is never written to disk or the log. Main hands it to the local transcriber and drops it afterwards.
3. No network call is made while transcribing. A test stubs the network and fails on any request.
4. The transcript goes into the text box, never straight to `thread.send` or `askBar.ask`. The person still presses Enter.
5. The log records only the length in seconds and which model was used, never the text.

## Still to measure (left open)
I could not measure Arabic WER from the Linux sandbox. On the next Windows CI run:
- Run a fixed set of 20 short Arabic clips (Gulf and Levantine, 5 to 15 s, consented recordings checked into `e2e/fixtures/voice/`) through `base` and `small`.
- Report the WER for each model, plus the real-time factor on `windows-latest`.
- Go criterion: `small` stays under 0.35 WER on the set and runs faster than real time on CI's CPU. If it fails, try Vosk's Arabic model, then `medium`.

## Sources
- whisper.cpp: https://github.com/ggerganov/whisper.cpp (MIT)
- sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx (Apache-2.0); npm `sherpa-onnx-node`
- Vosk: https://github.com/alphacep/vosk-api (Apache-2.0)
- Whisper on Arabic, benchmark background: https://arxiv.org/pdf/2306.02902
