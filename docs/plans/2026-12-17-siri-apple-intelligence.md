# Siri and Apple Intelligence: what Life could do with them

Explanation and plan: what Apple opened in iOS 27 and macOS 27, what each part would give Life, and a first version.
Researched on 17 Dec 2026 against Apple's documentation and the iOS 27.3 SDK (Xcode 27.3, 27C47). Nothing here is
built or tested on a device. Claims without a link to Apple or a path in this repository are marked as inference.
[The inventory](2026-12-17-siri-inventory.md) lists everything else Siri could do for Life: cards, instructions, long work,
notifications.

```
"Siri, ask Life."
  "What do you want to ask?"
"When is the plumber coming?"
  "Thursday at 10. He confirmed this morning."      the same exchange is in Life's thread
```

## The answer

Apple did open Siri to other apps, and Life can use it. The large opening, where Siri's own model calls an app's custom
actions, is a Developer Preview: it works on the owner's development builds and reaches customers in the spring at the
earliest. Asking Life by voice does not need it. An ordinary App Shortcut can do that today, on any build.

Siri cannot be replaced by Life. Apple documents one assistant inside Siri, ChatGPT, and no way to add another.

Build voice asks first, read-only. Try the preview on the owner's phone next. Keep every send inside Life.

## What Apple ships

### Open today, on every build

| Piece | What it does | Limit |
| --- | --- | --- |
| App Shortcuts | A spoken phrase runs one of the app's intents. Also in Spotlight and on the Action button. | Each phrase [must hold the app's name](#sources) and can't hold free text: Siri has to ask for the question in a second turn. |
| App schemas | Siri understands an app's content and actions in [13 fixed domains](https://developer.apple.com/documentation/appintents/app-schema-domains), messages, calendar, reminders and mail among them. | Only what fits a schema. None fits a question to an assistant. |
| Onscreen content | [View annotations](https://developer.apple.com/documentation/appintents/providing-contextual-cues-to-apple-intelligence-and-siri) let someone say "this" about what is on screen. | Outside the preview, Siri AI understands only [content that fits a schema](https://developer.apple.com/documentation/appintents/siri-ai-developer-preview). |
| Spotlight | [Indexed entities](https://developer.apple.com/documentation/appintents/making-app-entities-available-in-spotlight) are found by words or meaning, and feed Siri. | The app copies its content into the system's index. |
| Interactive snippets | An intent returns a small view with [working buttons](https://developer.apple.com/documentation/appintents/displaying-static-and-interactive-snippets). | When Siri AI runs the intent, the system ["might not display"](https://developer.apple.com/documentation/appintents/displaying-static-and-interactive-snippets) its dialog or its snippet view. |
| Visual Intelligence | The app [returns matches](https://developer.apple.com/documentation/visualintelligence) for what the camera or a screenshot shows. | Search results only. |
| Long work | An intent has [30 seconds in the background](https://developer.apple.com/documentation/appintents/longrunningintent) on iOS. `LongRunningIntent` (27.0) extends it. | Progress must be reported, and the system shows it as a Live Activity. macOS has no limit. |

### The Siri AI Developer Preview

Apple [opened it on 3 Nov 2026](https://developer.apple.com/news/?id=gdk2umrf). iOS 27.3, which carries it, was
[released on 14 Dec](https://developer.apple.com/news/releases/).

- `@AppIntent(.tool)` makes any intent [a tool Siri's model can call](https://developer.apple.com/documentation/appintents/toolintent), filling in the parameters itself.
- Siri can call it when the request names the app, the app is in front, its Live Activity runs, or
  [one of its entities turned up in a search](https://developer.apple.com/documentation/appintents/toolintent).
- [App skills](https://developer.apple.com/documentation/appintents/orchestrating-complex-actions-with-app-skills) are
  `SKILL.md` files that tell Siri how to combine those tools. They guide the model and enforce nothing.
- [Card snippets](https://developer.apple.com/documentation/appintents/cardsnippet) draw an entity in the app's own
  design inside Siri's answer. They are drawn ahead of time, and can hold buttons that run the app's intents.
- [Siri Evaluations](https://developer.apple.com/documentation/sirievaluations) scripts requests and checks which tools
  Siri called.

It needs no special entitlement. It works [only on two kinds of build](https://developer.apple.com/documentation/appintents/siri-ai-developer-preview):
signed with a development profile, or given to internal TestFlight testers. On external TestFlight and the App Store the
system ignores it. Apple says App Store submissions open ["in the spring"](https://developer.apple.com/news/?id=gdk2umrf)
and that the API may still change.

Four rules shape any design:

1. Adding one tool intent makes the app's App Shortcuts
   [unavailable to Siri](https://developer.apple.com/documentation/appintents/bringing-custom-actions-and-content-to-siri).
   Life has four (`apps/ios/Life/Intents/PendantIntents.swift`), and each would need a tool in its place.
   Apple does not say whether this also happens on builds where the preview is ignored.
2. An app has [at most 40 tools](#sources), and should not write search tools. Siri searches the app's indexed
   entities itself.
3. A tool can't be combined with a schema from a domain [Siri already handles](https://developer.apple.com/documentation/appintents/toolintent).
4. `ToolIntent` does not exist on watchOS.

### Where Siri AI works

It needs an iPhone 15 Pro or later, with the device and Siri in the same supported language (English and French are
two). It is [not available on iPhone, iPad or Apple Watch in the EU](https://support.apple.com/en-us/148218), though it
is on the Mac there, and not in mainland China. Server-backed requests have
[daily limits](https://support.apple.com/en-us/127893). App Shortcuts with classic Siri have none of these conditions.

### Replacing Siri's assistant

- ChatGPT is the only assistant Apple documents inside Siri, under
  [Set Up Extensions](https://support.apple.com/en-ca/guide/iphone/iph00fd3c8c2/ios). I found no public way for another
  app to join: none in the App Intents documentation, the 27.3 SDK's App Intents interface or Xcode's extension
  templates. The press has reported a wider "Extensions" system since March. Apple has not announced it.
- An app can take the iPhone's side button [in Japan only](https://developer.apple.com/documentation/appintents/launching-your-voice-based-conversational-app-from-the-side-button-of-iphone).
  It needs an entitlement, an Apple Account set to Japan and being there.
- The Foundation Models framework accepts [other providers' models](https://www.apple.com/newsroom/2026/06/apple-aids-app-development-with-new-intelligence-frameworks-and-advanced-tools/)
  inside an app. It does not put an app's model inside Siri.
- Apple's MCP support is [for Xcode](https://developer.apple.com/documentation/xcode/giving-external-agents-access-to-xcode).
  I found none that would let Siri read Life's connector.

## What Apple would see

Today an answer goes from the Mac to the owner's phone and stops there. Through Siri, the question and the answer also
pass through Apple's software, so `SECURITY.md` ("What leaves the Mac") needs a new entry and the owner's yes.

- With Siri AI, a request may go to Private Cloud Compute, which Apple says
  [neither stores it nor shows it to Apple](https://www.apple.com/legal/privacy/data/en/ask-siri-dictation/). Apple
  describes it as drawing on information from the apps on the device. Inference: text an intent returns can go there.
- Without Siri AI, requests may still be sent to Apple. Apple keeps the kind of request and whether it worked, under a
  rotating identifier, for [up to two years](https://www.apple.com/legal/privacy/data/en/ask-siri-dictation/). It keeps
  audio only if the person opted in to improving Siri.
- Siri's app keeps its conversations and [syncs them through iCloud](https://www.apple.com/legal/privacy/data/en/ask-siri-dictation/),
  end-to-end encrypted. Something deleted in Life would stay there.
- Siri speaks aloud, and entities need [no authentication by default](https://developer.apple.com/documentation/appintents/bringing-custom-actions-and-content-to-siri).
  Every Life intent and entity must require it.

## The four ideas

Effort is relative: small is phone code over what exists, medium adds a change on the Mac, large adds a new surface to
keep correct.

### 1. Ask Life by voice, with the answer spoken and shown

Possible today with an App Shortcut. Siri asks what to ask, the owner speaks, and the intent calls `ask_life` like the
app's own field. Medium effort. With the preview it becomes one sentence, "Ask Life when the plumber is coming".

Time is the first difficulty. Asks took [13 s at the median and 44 s at the 90th percentile](2026-12-04-fast-ask-front.md)
in early December, and the intent has 30. So Siri should speak the answer when it arrives within about 20 seconds, and
otherwise say Life is still on it. The answer then comes as the notification a spoken ask already gets
(`thread.answered`). `ask_life` sends none today: that is the change on the Mac.

Authority is the second, and it matters more. `ask_life` treats its `words` as the owner's own and can act on them with
full power. A tool's parameters are written by Siri's model, which may also have read a web page or a message. A
shortcut can pipe any text into an intent. Neither is proof of the owner's words, so this door should answer questions
and change nothing. Asked to change something, Life says to open the app.

Life has a read-only turn for agents (`powerOf`) but not for Ask Life, and such a turn always starts a fresh session.
That costs startup time and the thread's earlier context. Measure it before choosing the 20 seconds.

There is a smaller companion with no new authority: a "Talk to Life" shortcut that opens the app already listening. It
uses the app's on-device dictation, keeps full power, works in every region and sends Apple nothing new beyond the
phrase that launched it. Started from the Action button, not even that. Small effort.

### 2. Siri reads or acts on matters, to-dos and cards

Reading what waits is easy today: "What's waiting on me in Life?" needs only `read_pending_owner_requests` and no model,
so it answers at once. Small effort. It should say the count and short titles, never a draft's text.

Finding one matter by name, or saying "this" on its page, needs custom entities and therefore the preview. A short list,
such as open matters or close people, [needs no index](2026-12-17-siri-inventory.md#finding-the-right-person-or-matter):
medium effort. Finding anything in Life does, and indexing copies private titles out of it, so that is large:

- a deletion in Life must also leave the phone's index, including when the phone was away at the time
- titles that came from a stranger's message would reach Siri's model as data it might follow
- the index must empty when the phone is unpaired

To-dos need little. When the to-do list is Apple Reminders, Siri already adds and ticks them there, and Life reads the
result. A second path in Life would compete with it.

Cards must stay in Life. A send is allowed only on the owner's answer to the exact draft shown. Siri may not display what
an intent returns, its model fills in the arguments, and a spoken "yes" does not prove which draft was seen. So no tool
picks a card's option, and Life does not adopt the `messages` schemas, whose purpose is to send. Siri may open a card.
Reversible acts, such as Later or Done, can be reconsidered after the preview has been measured.

### 3. The connector's read tools as intents

A one-to-one copy is the wrong shape. Apple caps tools at 40 and asks for no search tools. Siri picks one from its
short title and description, while Life's connector was written for agents that read long help and long results.

Three reads are worth a Siri tool once the preview is tried: ask Life, what is waiting, and a day's plan (`read_day`).
Ask Life already reaches the rest, and cites its sources. Medium effort. Leave out messages, payments, places, settings
and the directory: each would hand raw private records to Siri's model with no judgment in between.

The same three could later run in Life.app on the Mac, with no 30-second limit and no phone. Life.app has no App Intents
today, and Siri AI on the Mac also works in the EU.

### 4. Siri beside "Hey Life"

They suit different moments and should end in the same thread.

| | "Hey Life" on the pendant | Siri |
| --- | --- | --- |
| Starts from | speech already being recorded, phone in a pocket | the phone, AirPods or CarPlay |
| Knows | the conversation around the question | only the question |
| Checks who spoke | yes, the owner's voice | Siri's own setup, which Life can't see |
| Speed | one measured ask: about 39 s to register, [74 s to the answer](../voice/research/hey-life.md) | heard at once, then Life's usual answer time |
| Power | full | read-only, as proposed |
| Apple sees | nothing but a push with ids | the question and the answer |

Siri is the quick way to ask when the phone is at hand. It does not remove the need for the pendant's button experiment.

The pendant hears both sides of a Siri exchange. "Hey Siri, ask Life" does not match Life's wake, which needs "hey Life"
(`hear-wake-words.ts`), so nothing is asked twice. But Siri's spoken answer would be recorded as someone's speech, and
Life's own output must never re-enter memory. The phone already marks quiet ranges for dictation and playback. A Siri
answer needs one too, and an intent does not learn when Siri stops speaking. That is an open problem to test, not a detail.

## Ranked recommendation

1. Ask Life through an App Shortcut, read-only, answer spoken and in the thread, with "Talk to Life" and "What's waiting
   on me" beside it. It works on every build and asks least of Apple.
2. A private trial of the preview on the owner's phone: the three tools, and cards for a person, a matter and the day,
   found without an index. It shows whether Siri picks Life correctly and whether it repeats or rewrites the answer.
   Ship nothing from it before Apple's spring opening.
3. "This" on a page, and long work followed and steered by voice. Worth it only if the trial goes well. Finding anything
   in Life through Spotlight waits for the index's deletion rule.
4. The same tools on the Mac.
5. Not now: Visual Intelligence (no matching need), the side button (Japan only), replacing Siri's assistant (no public
   way), sends or card answers through Siri (breaks an invariant).

## First version

The first version adds three App Shortcuts to the iPhone app. "Ask Life" takes a dictated question, shows it in the
thread as asked through Siri, runs a read-only Ask Life turn, and speaks a short plain answer, or after about 20 seconds
says Life is still on it and sends the answer as a notification. "What's waiting on me in Life" speaks the count and
titles. "Talk to Life" opens the app listening, for anything that should change something. All three are on the Action
button too, the two that read need the phone unlocked, and none can send, answer a card or change memory. On the Mac it
adds the Siri origin, the read-only turn and the late-answer notification. `SECURITY.md` gains the entry on what Apple
sees and how to turn it off. There is no tool intent, no Spotlight index and no Messaging schema.

### Test on the phone first

- With Siri AI on, does Siri hand over the dictated question word for word, and speak the intent's own answer?
- How often does a read-only turn finish within 20 seconds, with Siri's own time included?
- What does the pendant record while Siri speaks, and can the phone bound it?
- Does "Life" survive as an app name in speech? It is a common word, and the wake already has to accept "live".

For the preview trial, use a cable install or internal TestFlight. `bun run install:phone --delivery ota` signs Ad Hoc,
which is not one of the two kinds of build Apple lists.

### The owner's decisions

1. May Life's spoken answers pass through Siri, and so through Apple? Recommended: yes, off until turned on, with
   the `SECURITY.md` entry in the same change.
2. Should a Siri ask be read-only? Recommended: yes. Changing that later is easy, and "Talk to Life" covers the rest.
3. May "Tell Life" [carry changes](2026-12-17-siri-inventory.md#telling-life-something) through Siri? Recommended: yes,
   after the first version, only for the exact words confirmed on an unlocked phone.

## Sources

Apple pages are linked where they are used, all read on 17 Dec 2026. Three facts come from the guidance Apple ships
inside Xcode 27.3 (`IDEIntelligenceChat.framework/Versions/A/Resources/`): the app name and closed-set rules for phrases
(`app-intents-specialist-ref-app-shortcut-phrases.md.packaged`), the 40-tool cap and the advice against search tools
(`siri-app-integration-ref-tool-intents.md.packaged`). API availability was read in the SDK's `AppIntents.swiftinterface`.
The [27.3 release notes](https://developer.apple.com/documentation/ios-ipados-release-notes/ios-ipados-27_3-release-notes)
repeat the preview's build limits.

WWDC26 sessions: [Build intelligent Siri experiences with App Schemas](https://developer.apple.com/videos/play/wwdc2026/240/),
[Make your app available to Siri](https://developer.apple.com/videos/play/wwdc2026/344/) and
[Discover new capabilities in the App Intents framework](https://developer.apple.com/videos/play/wwdc2026/345/).
