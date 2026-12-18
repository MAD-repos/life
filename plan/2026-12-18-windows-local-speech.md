# Local transcription on Windows x64 [IMPLEMENTING]

Created: 2026-12-18

## What to do on the pilot PC

Windows pilot 0.12.2 cannot transcribe locally. On the welcome screen choose **Start**. On **Which languages are spoken around you?** choose **Skip for now** to continue setup and phone pairing without opting into cloud speech. If setup is closed, use **L** in the notification area and **Set up Life…**. See the [Windows installation guide](../docs/use/windows.md).

The PC message reflects a fixed limit in the Windows build. It says nothing about the speed of the CPU or GPU. Claude Pro or Max sign-in, Remote Control, Ask Life and the phone pairing code do not enable speech. There is no hidden local switch in this installer. **Use cloud transcription** sends whole recordings to Microsoft Azure via OpenRouter and is billed by use. Skipping leaves any existing settings unchanged.

For remote support, report only the Life version, the screen heading and the visible button labels. Keep setup URLs, QR codes, backup keys, logins, recordings and logs private. No administrator access, driver changes, manual model install or change to Windows permissions is needed to diagnose this screen.

## What needs to change

The goal is local Parakeet Ultra fp32 ONNX on the Windows CPU. Keep the existing speech service and voice server contract. Keep MLX on Apple silicon. The following paths are relative to the repository root.

| Where | Current behavior |
| --- | --- |
| [Windows computer facts](../apps/server/src/host/windows/computer-windows.ts) | Reports hardware for display but always returns `capable: false` and an empty local language list. |
| [Windows host](../apps/server/src/host/windows/host-platform-windows.ts) | `isCapableHere` returns false. The supervisor can run the voice server but does not start the local speech service. |
| [Setup choices](../apps/server/src/host/windows/setup/setup-steps.js) and [actions](../apps/server/src/host/windows/setup/setup.js) | Skip advances without choosing speech. The cloud action sends `mai` to `setup-languages`. |
| [Voice processes](../apps/server/src/host/processes/voice.ts) | Only a capable host supplies the local identity service URL and secret to the voice server. Flipping the flag alone would point it at a missing service. |
| [Windows packaging](../scripts/packaging/windows.ts) | The voice server ships separately from the Python speech engine. The pilot lacks a managed local speech installation. |
| [Speech service](../apps/voice-identity/app.py) and [model tests](../apps/voice-identity/test_app.py) | The CPU implementation already exists. The test below ran it independently of the installed app. |

Start development in a disposable Windows profile with the [speech service test instructions](../apps/voice-identity/AGENTS.md). Use the pinned models and the synthetic fixture only. Do not edit the installed app or point a development build at an existing Life profile. A new Windows build is required before local speech can be selected in setup.

## Milestones

- [ ] Compatibility · Install frozen speech dependencies and pinned models in disposable Windows storage, check DLL requirements and path length. Run the existing synthetic two-speaker fixture with network access disabled for inference. Measure throughput, memory and disk. Wake the service after idle. Do not mark an untested build capable.
- [ ] Package · Stage the pinned Windows uv executable, model service sources and lock with the host. Use a private managed Python 3.12 environment. Check sufficient disk before the user starts a model download. Keep a versioned readiness record only after download and self-check. Detect missing or broken assets and retry safely, including after interrupted installs and upgrades. A clean offline restart must not fetch anything.
- [ ] Run · Offer an explicit local setup action when the engine is bundled. Show progress, retry and skip without halting pairing. Supervise the identity service in the Windows job with the voice server. Bind only loopback, use Life’s existing secret and authenticated readiness. Keep the local-only choice through failures, restarts and unsupported languages. Honor an existing cloud choice and explicit off. Never infer consent from an OpenRouter key, a language or missing hardware. Keep unrelated Apple services off.
- [ ] Prove · Exercise a fresh install, retry, skip, local-only voice ingest with synthetic audio, unauthorized request denial, no cloud traffic, restart offline, stop and crash. Check no recordings are logged. Use a separate unsigned pilot only after these pass. Keep automatic update and public release off.

## Windows compatibility probe, 18 December

Windows Server 2025 x64, two virtual CPUs and 8 GiB of RAM. A disposable system profile installed the frozen Python 3.12 environment with uv 0.12.24 and downloaded the pinned models. Parakeet Ultra fp32 ran on CPU. The model self-check, authenticated local speech routes and English and French two-speaker fixture passed. The 10.6-second clip took 7.9 seconds on the first transcription after import and 5.1 seconds with the models warm. These timings exclude installation and Python startup.

The first launch created a SpeechBrain symlink to a cached file. The clean-cache run copied the pinned `voxlingua/label_encoder.txt` to `label_encoder.ckpt` instead. The transcript still passed with symlinks denied, Hugging Face and Transformers in offline mode and Python sockets limited to loopback. That copy was a probe workaround. The loader now resolves the pinned files directly, including `label_encoder.txt`, with no Hub fetch or link creation. Verify the integrated build as a standard user without Developer Mode. Repeat under actual network isolation before claiming fully offline operation.

The full model suite passed four tests and skipped one MLX-only test. One speaker embedding test failed twice. After a 16 kHz Ogg Opus round trip the first clip scored 0.949446 against the uncompressed reference, below the required 0.95. At 48 kHz it scored 0.956051. The two compressed copies scored 0.992585 against each other at 16 kHz. Investigate decoding and resampling with the same encoded input on both platforms. Keep the existing threshold. This result is independent of the two-speaker transcript.

## Follow-up from the standard Windows account

The [pilot report](https://github.com/eric-edouard/life/issues/3555) reproduced the symlink error and the 16 kHz speaker score. The standalone transcript worked with a local path override and copies. The upstream loader uses SpeechBrain’s no-link mode and no collection directory so an old cached label file cannot take precedence. Its test loads a fresh copy of the four required model files while blocking Hub access and symlink creation.

The same synthetic tone on macOS scored 0.941010 after a 16 kHz Opus round trip on both the original and updated loader. The uncompressed float WAV control scored 1.0 at 16 kHz and 0.999915 after resampling from 48 kHz. At 48 kHz Opus scored 0.955647. The failure follows the compressed 16 kHz path on both platforms. This does not isolate the encoder from the decoder. Keep the 0.95 threshold and the failing test while investigating.
