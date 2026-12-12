# T12-voice: speech to text on the PC (P12-B3)

**Owner:** Backend · **Date:** 2026-12-12 · **Verdict: BUILT on sherpa-onnx, with Whisper large-v3-turbo as the default model. The mic stays hidden until the model files' sizes and SHA-256 are pinned.**

P12-B3 asks for hold-to-talk in the ask bar and the composer, with speech turned into text **on the PC**. The text shows before anything is sent, and voice notes are handled like typed messages. Two hard rules come from PLAN.md and the task: audio never leaves the PC, and a transcript never sends itself.

## Second search (Dec 12, after the spike)

The owner asked for a wider search before building. I compared the engines that can run in an Electron desktop app without a Python install, and the models they can load, on five points: Arabic quality, download size, speed on an ordinary PC, licence, and upkeep.

### Engines

| Engine | Licence | How it would run in Majarra | Upkeep (Dec 12) | Verdict |
|---|---|---|---|---|
| sherpa-onnx (`sherpa-onnx-node`) | Apache-2.0 | Prebuilt Node addon per platform (Windows x64/arm64/ia32, macOS x64/arm64, Linux x64/arm64), loaded in main | 16.6k stars; npm 2.0.4 published Dec 9 2026 | **ADOPT**. Runs Whisper, Cohere Transcribe, SenseVoice, Moonshine and others behind one API, and needs no compiler on CI |
| whisper.cpp | MIT | Needs our own Node addon or a bundled binary per platform; the Node bindings on npm are small or stale (smart-whisper, nodejs-whisper spawns a process, whisper-node last released 2024) | 56.1k stars, active | **LATER**: the best path to GPU (Vulkan) on AMD cards; can slot in behind the same `Transcriber` interface |
| Vosk | Apache-2.0 | Node package exists but its last release is from 2022 | 15.3k stars | **REJECTED**: older Kaldi models, clearly less accurate on Arabic than Whisper-class models |
| Moonshine | MIT for English; its Arabic models are under a non-commercial licence | Through sherpa-onnx or its own runtime | active | **REJECTED** for Arabic: the licence does not allow a product |
| faster-whisper | MIT | Python and CUDA | active | **REJECTED**: Python install and NVIDIA-only GPU |
| transformers.js | Apache-2.0 | Model runs inside the renderer | active | **REJECTED**: puts the model in the sandboxed renderer and needs a fetch exception |
| Windows dictation / SAPI | part of Windows | WinRT online service, or no Arabic recognizer | n/a | **REJECTED**: online, or no Arabic |

### Models (all through sherpa-onnx)

Average word error rate over six Arabic test sets (lower is better), from the Arabic Whisper study (arXiv 2504.12254) and Cohere's own report:

| Model | Arabic WER (avg) | Download (int8) | Notes | Use in Majarra |
|---|---|---|---|---|
| Whisper large-v3 | 36.9 | about 1.7 GB | slowest | not offered: turbo is close and much faster |
| Whisper large-v3-turbo | 40.1 | about 1.0 GB | detects the language itself, so mixed Arabic and English works | **default** |
| Whisper medium | 45.6 | about 0.9 GB | | not offered |
| Whisper small | 55.1 | about 0.5 GB | fast on any PC | **light choice** |
| Cohere Transcribe (2B, Apache-2.0) | 30.7 (its Arabic fine-tune: 25.9, Cohere's figure) | about 2.7 GB | must be told the language; sherpa-onnx real-time factor 0.135 on 2 threads | **best Arabic choice** |
| Cohere Transcribe 2 Nano | about 22 on the Arabic leaderboard | not yet in sherpa-onnx | released Dec 7 2026 | **watch**: add once sherpa-onnx exports it |
| Qwen3-ASR 0.6B | not measured here | about 0.9 GB | not in the Node config yet | not offered |

## What was built
- **Engine:** sherpa-onnx in Electron's main process, behind a `Transcriber` interface (whisper.cpp with Vulkan can be added later without touching the UI).
- **Models:** Whisper turbo (default), Cohere Transcribe (best Arabic, asks for the language), Whisper small (light). None ships in the installer. The person turns voice on in Settings, picks a model, and is asked once before the download with its size shown.
- **Checks on download:** https only, Hugging Face hosts only, no more than three redirects, exact size and SHA-256 per file, written to a temporary folder and moved into place only when every file matches.
- **Pinning:** the sizes and hashes live in `VOICE_PINS` in `packages/core/src/voice/models.ts`. This build's network cannot reach huggingface.co (it answers 403), so they are still empty. Until someone runs `node scripts/voice/pin-models.mjs` where Hugging Face can be reached and checks the output in, every model shows "Not available yet" and the mic stays hidden. Nothing is ever downloaded without a pinned hash.
- **Packaging:** the engine's native package for each chip is copied into the app's resources (`scripts/stage-voice.mjs`), so the installer carries the engine (about 35 MB) but no model.

## Rules the code will enforce (the unit tests in P12-B3)
1. Audio is captured in the renderer with `getUserMedia` only while the button is held. Main grants microphone permission only to Majarra's own two windows, only when voice is on, and only for audio.
2. PCM goes to main over IPC and is never written to disk or the log. Main hands it to the local transcriber and drops it afterwards.
3. No network call is made while transcribing. A test stubs the network and fails on any request.
4. The transcript goes into the text box, never straight to `thread.send` or `askBar.ask`. The person still presses Enter.
5. The log records only the length in seconds and which model was used, never the text.

## Still to measure
- Arabic WER on our own short clips (Gulf and Levantine, consented, 5 to 15 s) once the models are pinned, and the real-time factor on `windows-latest`.

## Sources
- sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx (Apache-2.0); npm `sherpa-onnx-node` 2.0.4
- whisper.cpp: https://github.com/ggml-org/whisper.cpp (MIT)
- Vosk: https://github.com/alphacep/vosk-api (Apache-2.0)
- Moonshine: https://github.com/moonshine-ai/moonshine
- Arabic Whisper study: https://arxiv.org/abs/2504.12254
- Cohere Transcribe Arabic: https://huggingface.co/blog/CohereLabs/cohere-transcribe-arabic-07-2026-release
