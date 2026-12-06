<div align="center">

# Message Queue for ChatGPT

**Write now. Send one message at a time.**

A tiny, free, open-source Chrome extension for queuing follow-up prompts in the ChatGPT web app.

**No API key · No dependencies · MIT licensed**

[Download ZIP](https://github.com/nhtofa/chatgpt-message-queue/archive/refs/heads/main.zip) · [Installation](#-install-in-chrome) · [How to use](#-how-to-use) · [Report an issue](https://github.com/nhtofa/chatgpt-message-queue/issues)

</div>

---

## ✨ Why use it?

Keep writing while ChatGPT is busy. Add follow-up messages to a small queue panel, press **Start**, and let it submit each prompt in order after observing the previous reply finish.

- **Queue multiple messages:** including multiline text.
- **Start from the home page:** queue your first prompt and follow-ups together.
- **Send sequentially:** first in, first out.
- **Stay in control:** start, pause, remove or clear.
- **Conversation-aware:** pauses when you navigate to a different chat.
- **Conservative:** never automatically retries an uncertain submission.
- **Lightweight:** no API keys, server, tracking or extra permissions.

## 🖥️ A simple interface

```text
┌──────────────────────────────────┐
│ Message queue              Close │
│ Write now. Send one at a time.   │
│ ┌──────────────────────────────┐ │
│ │ Type your next message...    │ │
│ └──────────────────────────────┘ │
│          + Add to queue          │
│                                  │
│ Waiting for ChatGPT to finish... │
│ 1. Explain the first step      × │
│ 2. Give me an example          × │
│ 3. Summarize the answer        × │
│                                  │
│       Start    Pause    Clear    │
└──────────────────────────────────┘
```

*Illustration of the in-page panel, opened from the Queue button.*

## 🚀 Install in Chrome

No command line or build tools needed.

| Step | What to do |
| :--: | :--------- |
| 1 | [Download the ZIP](https://github.com/nhtofa/chatgpt-message-queue/archive/refs/heads/main.zip). |
| 2 | Extract it to a folder you can keep. |
| 3 | Open `chrome://extensions/` in Chrome. |
| 4 | Turn on **Developer mode** (top right). |
| 5 | Click **Load unpacked** and select the folder containing `manifest.json`. |
| 6 | Open or refresh [ChatGPT](https://chatgpt.com/). Look for **Queue (0)** at the bottom right. |

This is a Manifest V3 unpacked extension, not a Chrome Web Store listing.

**Updating an existing installation?** Replace the files in the folder you originally loaded, click **Reload** on the extension card at `chrome://extensions/`, and refresh your ChatGPT tab. Finish or copy any pending prompts before refreshing.

## 📝 How to use

1. Open the ChatGPT home page or an existing conversation.
2. Click **Queue** and type your next prompt.
3. Press **Add to queue** (or **Ctrl + Enter** / **Cmd + Enter**).
4. Add as many follow-up prompts as needed.
5. Press **Start**. The queue sends the first prompt from an empty new chat. For follow-ups, it waits for the latest reply to finish and the composer to be empty.
6. Use **Pause**, **×** to remove a pending message, or **Clear**.

**Example:** Queue “Explain this simply,” then “Give three examples,” then “Summarize the answer.” They are submitted one at a time.

## 🔒 Privacy & safety

Runs only on `https://chatgpt.com/*` using the visible page and native Send button. No private APIs, cookies, tokens, external network requests, or telemetry. Prompts remain in the in-memory queue until submitted or removed. Sent prompts are subject to ChatGPT's normal data policies.

| Situation | Behavior |
| --- | --- |
| ChatGPT is generating | Waits. |
| Existing draft, detected attachment or open dialog | Waits and shows what is blocking it. |
| Another conversation opens | Pauses and retains the original queue. |
| Unconfirmed send | Pauses for manual review; never automatically retries. |
| Reply cannot be verified | Pauses for review. |
| Tab refresh, close or browser restart | Queue is lost. |

## ⚠️ Good to know

- Use text prompts and keep the ChatGPT tab open.
- Pause does not cancel a message already submitted.
- Background tabs can be throttled. This is not a background service.
- The extension infers reply completion from the web UI. ChatGPT may change its HTML, controls, language or tool-approval flows; these can delay sending or cause detection to fail. Review your prompts and avoid interacting with the native composer during automatic sending. Completion detection is not guaranteed.
- Does not bypass usage limits, subscription restrictions or safety controls.
- Independent community project; not affiliated with or endorsed by OpenAI.

## 🧪 Development

No dependencies or build process. With Node.js installed:

```bash
node --test
node --check content.js
```

The unit tests cover sending in order, reply detection, pausing, navigation, uncertain sends and blocked states. The Chrome integration tests use the DevTools Protocol and a local composer fixture. With Node.js 22 or newer and Chrome for Testing installed, run:

```bash
CHROME_BIN=/path/to/chrome node --test tests/chrome.integration.mjs
```

Set `CHROME_TEST_INJECT=1` to run the same content scripts in an isolated DevTools world if you use Chrome Headless Shell. The tests run entirely on the local fixture with synthetic prompts.

```text
manifest.json        Chrome configuration
queue.js             Queue state machine
content.js           In-page UI and DOM adapter
tests/               Unit tests and local Chrome fixture
LICENSE              MIT license
```

## ❤️ Contributing

Have an idea or found a bug? [Open an issue](https://github.com/nhtofa/chatgpt-message-queue/issues) or submit a pull request. Never include private messages, cookies or credentials in reports.

## 📄 License

Free to use, modify and distribute under the [MIT License](LICENSE).

<div align="center">

**A simpler way to keep the conversation moving.**

</div>
