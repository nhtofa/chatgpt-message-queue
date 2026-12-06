<div align="center">

# Message Queue for ChatGPT

**Write now. Send one message at a time.**

A tiny, free, open-source Chrome extension for queuing follow-up prompts in the ChatGPT web app.

**No API key · No dependencies · MIT licensed**

[Download ZIP](https://github.com/nhtofa/chatgpt-message-queue/archive/refs/heads/main.zip) · [Installation](#-install-in-chrome) · [How to use](#-how-to-use) · [Report an issue](https://github.com/nhtofa/chatgpt-message-queue/issues)

</div>

---

## ✨ Why use it?

Keep writing while ChatGPT is busy. Add follow-up messages to the queue panel and press **Start queue**. Each prompt waits for the previous reply to finish.

- **Queue multiple messages:** including multiline text.
- **Start from the home page:** queue your first prompt and follow-ups together.
- **Send sequentially:** first in, first out.
- **Stay in control:** start, pause, reorder, remove or clear.
- **Conversation-aware:** pauses when you navigate to a different chat.
- **Conservative:** never automatically retries an uncertain submission.
- **Lightweight:** no API keys, server, tracking or extra permissions.

## If the queue cannot read conversation history

**Version 1.3.0** checks more conversation layouts, including chats outside the first main panel. If the queue still cannot read earlier messages, it offers two controls once the message box is empty and ready. Make sure the previous reply is complete before choosing either one.

| Control | What happens |
| --- | --- |
| **Run queue** | Sends the first prompt and waits for each reply to finish before continuing in order. |
| **Send one** | Sends only the first prompt. The remaining prompts stay in the queue for your review. |

In this mode, the queue looks for the editor to clear and for ChatGPT to start generating after each send. It waits for generation to stop and the editor to stay ready for four seconds. If it cannot confirm a send, it pauses without retrying. Check the actual chat before removing an uncertain item. Pausing or changing chats ends automatic indicator mode.

## If the queue cannot find the message box

The queue recognizes several editor layouts, including ones with a Voice button that changes to Send as you type. If you see **Choose message box**, you can connect the editor yourself.

1. Click **Choose message box**. The queue moves to the top of the page.
2. Click inside the text area where you normally write to ChatGPT. Leave it empty.
3. The queue resumes automatically after checking the conversation. If you already have a draft, it waits until you send or clear it.

Press **Esc** or **Cancel selection** to go back. The choice stays in this tab while the queue runs. If the selected field disappears, choose it again. An unrecognized Send control pauses the queue so you can review the draft.

## 🖥️ The queue panel

<p align="center"><img src="assets/queue.png" width="388" alt="Message queue with its own draft, three pending prompts, reorder controls and Start queue button"></p>

Click **Queue** to place the cursor in its own editor. You can keep drafting while earlier prompts are sent. Click the ChatGPT composer whenever you want to type there instead.

| Action | Shortcut or control |
| --- | --- |
| Insert a line break | **Enter** |
| Add the draft to the queue | **Ctrl + Enter** on Windows or Linux, **⌘ + Enter** on macOS |
| Minimize and keep the draft | **Esc** or **−** |
| Move a pending prompt earlier | **↑** next to the prompt |
| Remove a pending prompt | **×** next to the prompt |
| Clear pending prompts | **Clear** then **Clear all** |

## 🚀 Install in Chrome

No command line or build tools needed.

| Step | What to do |
| :--: | :--------- |
| 1 | [Download the ZIP](https://github.com/nhtofa/chatgpt-message-queue/archive/refs/heads/main.zip). |
| 2 | Extract it to a folder you can keep. |
| 3 | Open `chrome://extensions/` in Chrome. |
| 4 | Turn on **Developer mode** (top right). |
| 5 | Click **Load unpacked** and select the folder containing `manifest.json`. |
| 6 | Open or refresh [ChatGPT](https://chatgpt.com/). Look for **Queue** at the bottom right. |

This is a Manifest V3 unpacked extension, not a Chrome Web Store listing.

**Updating an existing installation?** Copy any pending prompts and unfinished draft first. Extract the new ZIP and replace the files in the folder you originally loaded, including `panel.js`. Click **Reload** on the extension card at `chrome://extensions/`, then refresh your ChatGPT tab.

## 📝 How to use

1. Open the ChatGPT home page or an existing conversation.
2. Click **Queue** and type your next prompt.
3. Press **Add to queue** (or **Ctrl + Enter** / **Cmd + Enter**).
4. Add as many follow-up prompts as needed.
5. Press **Start queue**. The queue sends the first prompt from an empty new chat. For follow-ups, it waits for the latest reply to finish and the composer to be empty.
6. Use **Pause** to stop sending new prompts. You can still add and reorder messages while paused.

**Example:** Queue “Explain this simply,” then “Give three examples,” then “Summarize the answer.” They are submitted one at a time.

## 🔒 Privacy & safety

Runs only on `https://chatgpt.com/*` using the visible page and native Send button. No private APIs, cookies, tokens, external network requests, or telemetry. Prompts remain in the in-memory queue until submitted or removed. Sent prompts are subject to ChatGPT's normal data policies.

| Situation | Behavior |
| --- | --- |
| ChatGPT is generating | Waits. |
| Existing draft, detected attachment or open dialog | Waits and shows what is blocking it. |
| Conversation history unavailable | After the last reply finishes, select **Run queue** or **Send one**. |
| The queue can’t identify the editor | Click **Choose message box**, then click inside ChatGPT’s message box. |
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

The unit tests cover sending in order, reply detection, pausing, navigation, uncertain sends and blocked states. The Chrome integration tests use the DevTools Protocol and a local composer fixture. They exercise keyboard capture, paste, Bengali text composition, cursor position during sends, queue controls, messages wrapped in `display: contents`, rich-text editors without a fixed ID, localized controls, voice mode, manual selection among multiple editors, and separate reply cycles when the transcript is unreadable. With Node.js 22 or newer and Chrome for Testing installed, run:

```bash
CHROME_BIN=/path/to/chrome node --test tests/chrome.integration.mjs
```

Set `CHROME_TEST_INJECT=1` to run the same content scripts in an isolated DevTools world if you use Chrome Headless Shell. The tests run entirely on the local fixture with synthetic prompts.

```text
manifest.json        Chrome configuration
queue.js             Queue state machine
panel.js             Queue editor, focus handling and controls
content.js           ChatGPT composer and conversation detection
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
